# BotArena

[![make.fun](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?ref=wtxbaxzn)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/reid01-code/botarena-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?ref=wtxbaxzn)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/reid01-code/botarena-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?ref=wtxbaxzn)

A complete, offline browser app in which autonomous bot strategies compete in
**replayable duels**. Watch a duel order by order, replay a loss move by move
from its seed, run a round-robin leaderboard, and compare two versions of your
own bot on identical tasks.

## How to open

Open `game/index.html` in desktop Chrome (double-click it, or
`File → Open`). That's it: the app is static files, needs **no build step**,
no server, no account, and makes **no network request**. It runs from
`file://` exactly as shipped.

```
game/index.html   the app (five screens)
game/styles.css   styling, system fonts only
game/engine.js    deterministic duel engine + built-in bots (also runs in Node)
game/app.js       UI wiring
tests/engine.test.js   engine tests:  node tests/engine.test.js
screenshots/      the four required screenshots
main.ts           entry program (Node 22): writes game/, screenshots/ and
                  dossier.json to /output
```

## The discipline: sealed-bid delivery orders

- A duel has exactly **30 delivery orders**. Each needs **1–5 capacity units**
  and pays at most **8–28 points** (its price ceiling).
- Each bot starts a leg with **24 capacity units**. Cost is **3 points per unit**.
- On every order both bots see the order size, the price ceiling and their own
  remaining capacity, then submit one **hidden integer bid**, or pass.
- A bid is valid only if it is **above cost**, **not above the ceiling**, and
  the bot has **enough capacity** left. Invalid bids count as a pass and are
  noted in the log.
- The **lowest valid bid wins**; equal bids go to the fixed seat priority
  (seat 1). The winner spends the capacity and earns `bid − cost`.
- Every order sequence is played **twice with the seats swapped** (capacity
  resets for leg 2). The higher total score wins the duel; equal totals draw.

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play, pause, step
   forward and back through all 60 orders with both bids, the winner,
   capacity left and running score visible. Seed and duel-log hash are shown.
2. **Replay** — open any finished duel from its seed (or an imported log) and
   step through every order; each order explains *why* it was won, lost or
   left unfilled. Seed and log hash are shown.
3. **Leaderboard** — round-robin of all reference bots: each pair plays both
   seat orders, with wins, draws, losses, league points (3 per win, 1 per
   draw) and average score.
4. **Version comparison** — run bot version X and version Y against the same
   three opponents on the same seeds; see the total/per-opponent difference
   and the list of orders where the result changed.
5. **Developer** — the bot interface, a try-your-own-bot box, and JSON
   export/import of a full duel log (imports are verified against the log hash).

Deep links work too, e.g. `game/index.html#replay?seed=arena-1&a=taktik&b=konter&step=37`.

## Built-in bots (deterministic)

| Bot | Behaviour |
| --- | --- |
| **Sprint** v2 | Bids cost + 1 to win volume; thin profit, runs dry early. |
| **Marge** v2 | Bids for ~55% of the maximum margin; passes thin orders. |
| **Taktik** v2 | Adapts to remaining capacity and orders left; spends down late. |
| **Zufall-fix** v1 | Seeded pseudo-random bids — "random", but replays exactly. |
| **Konter** v1 | Sharp prices on small orders; absent on big ones. |
| **Langstrecke** v1 | Conserves early, lowers its margin, spends late. |

Older versions (Sprint v1, Marge v1, Taktik v1) ship as well, so the version
comparison screen has something real to measure.

## Determinism

The same seed and the same two bots always produce exactly the same duel log —
byte for byte — and therefore the same short hash (12 hex characters of an
FNV-1a hash of the canonical log). The seed and hash are displayed on the
Arena and Replay screens, so a screenshot identifies the duel.

## The bot interface

A bot is a JavaScript object with a `bid(state)` function. It receives only
what it may see and returns one integer bid, or `null` to pass:

```js
const myBot = {
  id: 'my-bot', name: 'MyBot', version: 'v1',
  bid(state) {
    // state: { orderIndex, orderNumber, ordersTotal, ordersLeft,
    //          size, ceiling, cost, capacityLeft, capacityStart,
    //          ownScore, leg, seat, random, rng() }
    if (state.capacityLeft < state.size) return null; // pass
    return state.cost + 2;
  }
};
```

Notes:

- Bots never see the opponent's bid, capacity or score, and never the seed.
- For randomness use `state.random` / `state.rng()` — both are seeded by the
  duel seed. **Never use `Math.random()` in a bot**; it breaks replayability.
- Helpers `BotArena.clampBid(state, bid)` and `BotArena.marginBid(state, fraction)`
  (keep a fraction of the maximum margin) are available to bot authors.

## How to add a bot

- **In the app:** Developer screen → "Try your own bot": name it, paste a
  `bid` function body, and it joins every bot picker for the session. Then
  measure it against its previous version on the Version comparison screen.
- **In the source:** add an entry to the `BOTS` array in `game/engine.js`
  (set `reference: true` to include it in the leaderboard), or call
  `BotArena.registerBot(myBot)` from your own script after `engine.js` loads.
  Re-run `node tests/engine.test.js` to check the rules still hold.

## Tests

```
node tests/engine.test.js
```

Covers order generation bounds, duel shape and seat swapping, the bidding
rules on every play of every reference pairing, tie-breaking, invalid bids,
determinism (byte-identical logs), leaderboard points, version comparison,
and JSON export/import with hash verification.

## License

MIT — see `LICENSE`.
