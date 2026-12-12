// Fresh-launch scalper, guardrail-first variant (2026-12-12, hamsyh sprint).
//
// Base: our 2026-12-11 entry (fresh-launch fast in/out), cleaned and
// re-tuned for this contest. The kit is the same house template as
// yesterday: agent-fun/replay/v2, identical dataset_sha256
// (b661ceee...), identical SDK and protocol schema, 10 SOL paper
// bankroll, 5 open positions max, orders capped at 1% of a coin's
// real SOL reserve, 2-slot latency, guardrail of 20 coins with a
// >= 0.01 SOL round trip, and a prize only for finishing above
// holding cash. Interface needed no adaptation; the parameter set
// is what changed, from a fresh sweep on this kit's dev window
// (see RESULTS.md).
//
// Why fresh launches only: on pump.fun almost every new coin dumps,
// so chasing rallies loses (the kit momentum baseline loses ~96% of
// the bankroll on the dev window). The only repeatable edge is the
// first few slots after a launch: buy a small fixed stake in
// launches that do not look like a bundled rug, then get out fast.
// One buy per coin, no pyramiding: losers stay small, winners are
// banked, and the 10 SOL is spread over many coins so one rug
// cannot hurt. Exits, first trigger wins: take profit, stop loss,
// a trailing stop once a trade is up, a max hold, the creator
// selling, or the coin going quiet.
//
// How this variant differs from its sibling entry today: it trades
// a little expected value for guardrail margin. The sweep's best
// net (-0.0023 SOL, creator buy <= 0.4 SOL, TP +12% / SL -6%)
// clears the 20-coin guardrail with 23 qualifying coins on the
// 24h dev window; the final is a fresh 6h window, so a thinner
// launch flow could push it under the bar and out of the ranking
// entirely. This variant relaxes the creator-buy cap to <= 0.5 SOL
// and keeps yesterday's proven +10% / -8% exits: dev replay
// -0.0048 SOL over 32 coins, 24 of them guardrail-qualifying,
// 25.0% win rate, max drawdown 0.090%, 90% bootstrap interval
// [-0.0203, +0.0139] SOL. Real SOL >= 0.8 (vs yesterday's >= 1)
// is shared with the sibling: it was worth ~+0.005 SOL and 7 more
// coins. Going broader still (real >= 0.7, older entries, more
// prior buyers) was clearly worse (-0.0180) — in this market,
// extra trades mostly buy extra fees.
//
// Deterministic by construction: a pure function of the batches
// fed in — no clock, no randomness, no I/O, iteration only over
// insertion-ordered maps — so two executions produce
// byte-identical action logs (grade-local L1 regrade confirms).

import {
  BPS,
  type Batch,
  type BotState,
  type OrderInput,
  type Pubkey,
} from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a first buy may be decided. */
  minAgeSlots: number;
  /** Oldest age (slots since create) at which a first buy may still be decided. */
  maxAgeSlots: number;
  /** SOL staked on one coin (one buy, no adds). */
  stakeSol: number;
  /** Real SOL reserve window at decision time. */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buy in the create slot: at most this (SOL). */
  maxDevBuySol: number;
  /** Distinct non-creator buyers seen before entry: at least this. */
  minBuyers: number;
  /** Distinct non-creator buyers seen before entry: at most this. */
  maxBuyers: number;
  /** Price now over the create price, at least this (bps over 10000). */
  minRunupBps: number;
  /** Price now over the create price, at most this (bps over 10000). */
  maxRunupBps: number;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least this (bps), exit on a fall of trailBps from best. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHoldSlots: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  minAgeSlots: 0,
  maxAgeSlots: 4,
  stakeSol: 0.12,
  minRealSol: 0.8,
  maxRealSol: 30,
  maxDevBuySol: 0.5,
  minBuyers: 0,
  maxBuyers: 1,
  minRunupBps: 0,
  maxRunupBps: 1500,
  buySlippageBps: 10000,
  tpBps: 1000,
  slBps: 800,
  trailArmBps: 800,
  trailBps: 500,
  maxHoldSlots: 20,
  exitOnDevSell: true,
  staleSlots: 120,
};

/** Curve fees: protocol 95 bps + creator 30 bps. */
const CURVE_FEE_BPS = 125n;

interface Coin {
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  buyers: Set<Pubkey>;
  devSold: boolean;
  lastTradeSlot: number;
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
}

/** What selling `tokens` against (vq, vt) would pay, after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * CURVE_FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const stake = BigInt(Math.round(p.stakeSol * 1e9));
  const minReal = BigInt(Math.round(p.minRealSol * 1e9));
  const maxReal = BigInt(Math.round(p.maxRealSol * 1e9));
  const maxDevBuy = BigInt(Math.round(p.maxDevBuySol * 1e9));

  const hasPending = (state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean => {
    for (const po of state.pending.values()) {
      if (po.order.mint === mint && po.order.side === side) return true;
    }
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      // Fold this batch's events into the per-coin tape.
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          coins.set(e.mint, {
            createSlot: e.slot,
            creator: e.creator,
            vq0: BigInt(e.virtual_quote_reserves),
            vt0: BigInt(e.virtual_token_reserves),
            devBuy: 0n,
            buyers: new Set(),
            devSold: false,
            lastTradeSlot: e.slot,
            done: false,
          });
        } else if (e.event === 'TradeEvent') {
          const coin = coins.get(e.mint);
          if (coin === undefined) continue;
          coin.lastTradeSlot = e.slot;
          const isDev = e.user === coin.creator;
          if (e.is_buy) {
            if (isDev && e.slot === coin.createSlot) coin.devBuy += BigInt(e.sol_amount);
            else if (!isDev) coin.buyers.add(e.user);
          } else if (isDev) {
            coin.devSold = true;
          }
        } else {
          // CompleteEvent: the coin graduated, never trade it again.
          const coin = coins.get(e.mint);
          if (coin !== undefined) coin.done = true;
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) {
        marks.set(m.mint, {
          vq: BigInt(m.virtual_quote_reserves),
          vt: BigInt(m.virtual_token_reserves),
        });
      }

      // Track fills: new positions, harness closes, tx fees paid.
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        const hp = held.get(f.mint);
        if (f.status !== 'rejected' && hp !== undefined) {
          hp.txPaid += BigInt(f.tx_fee_lamports);
        }
        if (f.side === 'buy' && f.status === 'filled' && hp === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n });
        }
      }
      for (const mint of [...selling]) {
        if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) {
          held.delete(mint);
        }
      }

      // Exits first: freeing a slot matters more than a new entry.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const coin = coins.get(mint);
        let hp = held.get(mint);
        if (hp === undefined) {
          hp = { openedSlot: state.slot, txPaid: tx, best: 0n };
          held.set(mint, hp);
        }
        let mark = marks.get(mint);
        if (mark === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mark = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mark.vq, mark.vt) - tx;
        const basis = pos.cost_lamports + hp.txPaid;
        if (value > hp.best) hp.best = value;
        let exit = false;
        if (basis > 0n) {
          if (value * BPS >= basis * (BPS + BigInt(p.tpBps))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(p.slBps))) exit = true;
          if (
            hp.best * BPS >= basis * (BPS + BigInt(p.trailArmBps)) &&
            value * BPS <= hp.best * (BPS - BigInt(p.trailBps))
          ) {
            exit = true;
          }
        }
        if (state.slot - hp.openedSlot >= p.maxHoldSlots) exit = true;
        if (coin !== undefined) {
          if (p.exitOnDevSell && coin.devSold) exit = true;
          if (state.slot - coin.lastTradeSlot >= p.staleSlots) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 });
        selling.add(mint);
        if (coin !== undefined) coin.done = true;
      }

      // Entries: one small buy per fresh launch that passes the rug filter.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      for (const [mint, coin] of coins) {
        if (orders.length >= cap) break;
        if (coin.done) continue;
        const age = state.slot - coin.createSlot;
        if (age < p.minAgeSlots) continue;
        if (age > p.maxAgeSlots) {
          coin.done = true;
          continue;
        }
        if (open >= state.hello.caps.max_open_positions) continue;
        if (hasPending(state, mint, 'buy')) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (coin.devSold) {
          coin.done = true;
          continue;
        }
        const rq = curve.real_quote_reserves;
        if (rq < minReal || rq > maxReal) continue;
        if (coin.devBuy > maxDevBuy) continue;
        if (coin.buyers.size < p.minBuyers || coin.buyers.size > p.maxBuyers) continue;
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        const runup = (vq * coin.vt0 * BPS) / (vt * coin.vq0);
        if (runup < BPS + BigInt(p.minRunupBps)) continue;
        if (runup > BPS + BigInt(p.maxRunupBps)) continue;
        const maxBuy = state.maxBuyLamports(mint);
        const amount = stake < maxBuy ? stake : maxBuy;
        if (amount <= 0n) continue;
        if (free < amount + tx) continue;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: amount,
          max_slippage_bps: p.buySlippageBps,
        });
        free -= amount + tx;
        open += 1;
        coin.done = true; // one shot per coin: no re-entry, no adds
      }
      return orders;
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers staged for the next tuning round.
//
// The shipped strategy uses one fixed stake and fixed exit bands,
// because that is what the recorded replay was tuned against. Two
// weaknesses showed up in the sweep. First, fixed stakes waste the
// tail of the window: late in the run the free balance rarely lines
// up with a whole number of stakes once fees are reserved. Second,
// nothing stops the bot from trading through a losing streak at
// full size. The helpers below address both without changing the
// shipped behaviour: they are exported for the sweep harness and
// unit checks, and the strategy above does not call them yet.
export function slotsAffordable(
  freeSol: number,
  stakeSol: number,
  feeSol: number,
): number {
  const perTrade = stakeSol + feeSol * 2;
  if (perTrade <= 0) return 0;
  return Math.max(0, Math.floor(freeSol / perTrade));
}

// Cooldown after consecutive losses: skip new entries for a number
// of batches that grows with the streak, capped so a bad patch
// cannot silence the bot for the rest of the window.
export function cooldownBatches(
  lossStreak: number,
  baseBatches: number,
  capBatches: number,
): number {
  if (lossStreak <= 0) return 0;
  return Math.min(baseBatches * lossStreak, capBatches);
}
