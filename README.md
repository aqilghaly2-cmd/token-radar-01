# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/aqilghaly2-cmd/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/aqilghaly2-cmd/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a sealed snapshot of every protocol DefiLlama tracks, finds the ones that still record no token (and are not a wrapped or staked product of one that trades), and ranks them by what their launch could be worth. Every protocol is priced at the median market-cap-to-TVL multiple of its own category, shrunk toward the global median when the category is thin, then adjusted for seven-day growth and for how long it has run tokenless. No value travels alone: each row also carries a value range — the same arithmetic at its peer group's first and third quartile multiples — and the names of the traded peers nearest in TVL behind its multiple, so any price can be audited back to the protocols it came from. The board covers the whole watchlist plus every other rankable pre-token protocol in the snapshot (198 rows), each with a confidence score and a farm plan with steps, estimated cost and time. The deliverable is a self-contained bundle: board.json, a static dashboard that renders with no network (board, per-protocol detail view, filters), screenshots, and a dossier.json fingerprint produced by the vendored make.fun board library.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory holding snapshot.json>
```

Node 22 or later; no dependencies to install. The program is deterministic: the same snapshot in produces byte-identical output.

---

<sub>Entered on [make.fun](https://make.fun/?ref=cvy84ed3&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
