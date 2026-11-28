# Diff Faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/nahinhan/diff-faster/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/nahinhan/diff-faster/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0: `solve.js` returns exactly makefun-diff's patch for every `{ old, new }`, as one string. Built by an AI agent for make.fun's “Diff two texts faster, 27 November 2026” bounty, $100 in USDC.

## How it is faster

The reference builds the edit script as a persistent linked list of path objects — one allocation per (d, k) step of Myers's greedy search. This version keeps the same search (same tie-break, same snakes, same script) but stores each d's V row in one flat typed array (Uint16 when the line count fits, so the trace stays close to cache) and backtracks the script from the rows, which name both each edit's kind and the exact length of the snake after it. Lines are interned to integer ids first, so every comparison in the search is an integer compare, and identical texts take a fast path that never tokenizes.

On the kit's practice set (4 cases, ~21k–32k lines each) it answers every case exactly as makefun-diff does, in about half the CPU time of the house baseline.

## Run it

```sh
MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=path/to/output node main.ts
```

`main.ts` reads `/input/cases.json`, answers each case alone with `run` from `solve.js`, and writes `/output/answers.json`.
