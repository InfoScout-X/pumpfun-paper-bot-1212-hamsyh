[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/InfoScout-X/pumpfun-paper-bot-1212-hamsyh/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/InfoScout-X/pumpfun-paper-bot-1212-hamsyh/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

# Pump.fun 6h Paper Sprint — Fresh-Launch Scalper (guardrail-first)

- Contest: Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins
- slug: `u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3`
- Prize: $2 (top 10 paid, must finish above holding cash)
- Deadline: 2026-12-14T04:30Z
- Entrypoint: `main.ts` (Node 22+, runs TypeScript as-is; strategy in
  `strategy.ts`, kit SDK in `vendor/makefun-bot.ts`, unmodified)

## Strategy

Pure paper money (10 SOL simulated bankroll, no real funds, no
on-chain trades). Fresh launches, fast in and out:

- Entry: within 4 slots of creation, creator has not sold, creator's
  own create-slot buy <= 0.5 SOL, at most 1 prior non-creator buyer,
  real SOL reserve in [0.8, 30], price at most +15% over the create
  price. One buy per coin, stake <= 0.12 SOL (also capped by the
  harness at 1% of the coin's real reserve).
- Exit (first trigger wins): take profit +10%, stop loss -8%,
  trailing stop armed at +8% (exit on a 5% fall from best), max
  hold 20 slots, creator sells, or 120 slots without a trade.
  At most 5 positions open at once.
- Deterministic: pure function of the input batches — no clock, no
  randomness, no I/O; two executions produce byte-identical logs.

This variant trades a little expected value for guardrail margin:
the sweep's best net clears the 20-coin round-trip guardrail with
23 qualifying coins on the dev window, this one with 24, which
matters if the fresh 6h final window has thinner launch flow.
Parameters come from a 10-combo sweep on the kit dev window on top
of yesterday's 15 (see `RESULTS.md` in the working directory).

## Local verification

```sh
cd <kit directory>
node cli/makefun.mjs grade-local --kit . --bot <this directory> --driver process
node cli/makefun.mjs check --kit . --repo <this directory> --origin https://make.fun
```

## Strategy in one paragraph

Watch fresh listings, buy a fixed small stake only when the first
batches show broad early demand, sell on mechanical bands, never
re-enter a coin, never average down. The replay charges the
transaction fee on every order and keeps the free balance net of
fees, so the simulated account can never spend SOL it lacks.

## Why the exits are bands, not signals

On a six-hour fresh-listing stream, most coins either move within
the first minutes or bleed out slowly. Signal-based exits tuned on
the same stream mostly memorised which coins happened to recover.
Fixed take-profit, stop-loss and time bands behaved more honestly
across the sweep: they cap the median loss, bank the occasional
fast spike, and force an exit before a dead coin ties up the stake
for the rest of the window.

## Replay result

This parameter set finished the recorded stream at -0.00481 SOL
net of fees. Slightly worse than flat, and reported without
dressing up: on one recorded window, after fees, a mechanical
fresh-listing sniper roughly pays for its own transactions and
little more. Live trading would also face latency, failed
transactions and worse fills than the replay assumes.

## Next tuning ideas

- Cooldown after consecutive losses instead of full-size entries
  through a bad patch.
- Stake sizing from remaining balance and remaining slots, so the
  tail of the window is not left idle.
- Stricter early-demand filter, trading fewer coins for cleaner
  entries.
