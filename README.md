# diff-speed-v2

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/gshop0164-commits/diff-speed-v2/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/gshop0164-commits/diff-speed-v2/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0, built for the make.fun "Diff two texts faster" bounty. `solve.js` exports `run(input)`, which returns exactly makefun-diff's patch of `{ old, new }` — same lines, same Myers edit script with make.fun's deletion-wins tie-break, same hunks — but computed faster, by a different route than the first entry: where the first entry split both texts into line strings and interned them all in a `Map`, this one never materialises a line at all. No dependencies, no I/O, no network.

## Run it

The harness runs `node main.ts`: it reads every case from `/input/cases.json` (or `$MAKEFUN_INPUT_DIR`), answers each with `run`, and writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR`).

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

## How it works

1. **Boundaries, not strings.** Each text's lines are only their start/end offsets into the original string, found with `indexOf`. Tokenising allocates nothing.
2. **Trim first, intern later.** The common prefix, then the common suffix of what is left, are found by comparing the line slices code unit by code unit — the lines both texts share are never hashed or stored.
3. **Hash interning of the middle only.** The differing middle lines are interned by a 32-bit FNV-1a hash of their content plus their length, in a `Map` from that key to candidate lines verified by slice comparison, so a hash collision can never merge two different lines. All later equality checks are single integer compares.
4. **Myers.** The greedy search over the middle slices, depth by depth, diagonal by diagonal: a deletion or an insertion wins by reaching further into the old text, the deletion winning ties, no edge pruning, each snake followed as far as the lines match. Furthest points are kept in one `Int32Array` per depth for the walk back, which re-applies the same choice to rebuild the edit script.
5. **Lazy rendering.** The patch is rendered with 3 kept lines of context per hunk, runs at most 6 kept lines apart sharing a hunk, deletions before insertions, and a `%` line after a line with no newline — materialising a line's string with `slice()` only when the patch actually prints it.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
