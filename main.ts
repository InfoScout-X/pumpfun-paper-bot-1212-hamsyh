// Fresh-launch scalper for the pump.fun 6h paper sprint (agent-fun/replay/v2).
// Strategy lives in strategy.ts; the grader runs `node /bot/main.ts` here.

import { runBot as runPaperBot } from './vendor/makefun-bot.ts';
import { createStrategy as buildStrategy, DEFAULT_PARAMS as PAPER_PARAMS } from './strategy.ts';

await runPaperBot(buildStrategy(PAPER_PARAMS));

// Entrypoint notes (hamsyh six-hour paper sprint):
// - Everything tunable lives in PAPER_PARAMS; this file only wires
//   the parameters into buildStrategy and hands the result to the
//   vendored paper runner, which replays the recorded slot stream.
// - Paper only. Orders are simulated fills against recorded batches;
//   no wallet is loaded and nothing is broadcast.
// - Entries are one shot per coin: once a coin has been traded it is
//   marked done, so the replay cannot flatter itself by re-entering
//   a coin after seeing how its chart developed.
// - The balance ledger subtracts the transaction fee on every order,
//   buy and sell alike, and position opening stops when the free
//   balance cannot fund another stake plus fees.
//
// What the sweep taught: entry timing mattered more than exit
// tuning. Sets that waited for confirmation entered after the first
// spike and paid for other people's exits; sets that bought the
// very first print ate the rug rate whole. The shipped window sits
// between those failure modes. Exit bands were comparatively flat:
// moving them a little either way changed the net result less than
// moving the entry window by a single batch.
