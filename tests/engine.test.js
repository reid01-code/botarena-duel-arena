/* BotArena engine tests — plain Node, no dependencies.
 * Run: node tests/engine.test.js   (exit code 0 = all passed) */
'use strict';
const assert = require('node:assert');
const E = require('../game/engine.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok -', name);
}

test('order sequence: exactly 30 orders, size 1..5, ceiling 8..28, ceiling > cost', () => {
  for (let i = 0; i < 200; i++) {
    const orders = E.generateOrders('seed-' + i);
    assert.strictEqual(orders.length, 30);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5, 'size in range');
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28, 'ceiling in range');
      assert.strictEqual(o.cost, 3 * o.size);
      assert.ok(o.ceiling > o.cost, 'every order is biddable');
    }
  }
});

test('at least four deterministic reference bots, incl. the four named archetypes', () => {
  const ref = E.BOTS.filter(b => b.reference);
  assert.ok(ref.length >= 4);
  for (const id of ['sprint', 'marge', 'taktik', 'zufall-fix']) {
    assert.ok(ref.some(b => b.id === id), id + ' is a reference bot');
  }
});

test('duel shape: 2 legs x 30 plays, seats swapped, capacity resets to 24', () => {
  const log = E.runDuel('arena-1', 'taktik', 'konter');
  assert.strictEqual(log.legs.length, 2);
  assert.deepStrictEqual(log.legs[0].seatOrder, ['taktik', 'konter']);
  assert.deepStrictEqual(log.legs[1].seatOrder, ['konter', 'taktik']);
  for (const leg of log.legs) {
    assert.strictEqual(leg.plays.length, 30);
    // Same order sequence in both legs.
    leg.plays.forEach((p, i) => {
      assert.strictEqual(p.size, log.orders[i].size);
      assert.strictEqual(p.ceiling, log.orders[i].ceiling);
    });
    // First play of each leg starts from full capacity for both bots.
    for (const e of leg.plays[0].entries) assert.strictEqual(e.capacityBefore, 24);
  }
});

test('rules hold on every play of many duels (validity, winner, profit, capacity, score)', () => {
  const ids = E.BOTS.filter(b => b.reference).map(b => b.id);
  for (const a of ids) for (const b of ids) {
    if (a === b) continue;
    const log = E.runDuel('rules-' + a + '-' + b, a, b);
    const totals = { [a]: 0, [b]: 0 };
    for (const leg of log.legs) {
      const cap = { [a]: 24, [b]: 24 };
      for (const play of leg.plays) {
        const valid = play.entries.filter(e => e.valid);
        for (const e of play.entries) {
          if (e.valid) {
            assert.ok(Number.isInteger(e.bid));
            assert.ok(e.bid > play.cost, 'bid above cost');
            assert.ok(e.bid <= play.ceiling, 'bid not above ceiling');
            assert.ok(e.capacityBefore >= play.size, 'enough capacity');
          }
          assert.strictEqual(e.capacityBefore, cap[e.botId]);
        }
        if (valid.length === 0) {
          assert.strictEqual(play.winnerId, null);
          assert.strictEqual(play.profit, 0);
        } else {
          const lowest = Math.min(...valid.map(e => e.bid));
          const winners = valid.filter(e => e.bid === lowest);
          const expected = winners.sort((x, y) => x.seat - y.seat)[0]; // seat priority
          assert.strictEqual(play.winnerId, expected.botId, 'lowest bid, seat-1 tie-break');
          assert.strictEqual(play.profit, expected.bid - play.cost);
          cap[expected.botId] -= play.size;
          totals[expected.botId] += play.profit;
          assert.ok(cap[expected.botId] >= 0, 'capacity never negative');
        }
        for (const e of play.entries) assert.strictEqual(e.capacityAfter, cap[e.botId]);
        assert.ok(typeof play.reason === 'string' && play.reason.length > 10, 'reason given');
      }
    }
    assert.deepStrictEqual(log.totals, totals);
    const expectedWinner = totals[a] === totals[b] ? null : (totals[a] > totals[b] ? a : b);
    assert.strictEqual(log.winnerId, expectedWinner);
  }
});

test('determinism: same seed + same bots => byte-identical log and hash', () => {
  for (const [seed, a, b] of [['arena-1', 'taktik', 'konter'],
                              ['x', 'zufall-fix', 'zufall-fix'],
                              ['42', 'sprint', 'langstrecke']]) {
    const one = E.runDuel(seed, a, b);
    const two = E.runDuel(seed, a, b);
    assert.strictEqual(JSON.stringify(one), JSON.stringify(two));
    assert.strictEqual(one.hash, two.hash);
    assert.strictEqual(E.shortHash(one).length, 12);
  }
  // Different seed (almost certainly) different log.
  assert.notStrictEqual(E.runDuel('arena-1', 'taktik', 'konter').hash,
                        E.runDuel('arena-2', 'taktik', 'konter').hash);
});

test('invalid bids and passes are treated as pass, with a note', () => {
  E.registerBot({ id: 'test-cheater', name: 'Cheater', version: 't', tagline: '', bid: () => 1 });
  E.registerBot({ id: 'test-overbid', name: 'Overbid', version: 't', tagline: '', bid: s => s.ceiling + 5 });
  E.registerBot({ id: 'test-fraction', name: 'Fraction', version: 't', tagline: '', bid: s => s.cost + 0.5 });
  E.registerBot({ id: 'test-passer', name: 'Passer', version: 't', tagline: '', bid: () => null });
  for (const id of ['test-cheater', 'test-overbid', 'test-fraction', 'test-passer']) {
    const log = E.runDuel('invalid-1', id, 'sprint');
    assert.strictEqual(log.totals[id], 0, id + ' never scores');
    for (const leg of log.legs) for (const play of leg.plays) {
      const e = play.entries.find(x => x.botId === id);
      assert.strictEqual(e.valid, false);
      assert.ok(e.note.length > 0);
      assert.notStrictEqual(play.winnerId, id);
    }
  }
});

test('equal bids go to seat 1 in both legs (so each bot gets priority once)', () => {
  E.registerBot({ id: 'test-twin-a', name: 'TwinA', version: 't', tagline: '', bid: s => E.clampBid(s, s.cost + 2) });
  E.registerBot({ id: 'test-twin-b', name: 'TwinB', version: 't', tagline: '', bid: s => E.clampBid(s, s.cost + 2) });
  const log = E.runDuel('tie-1', 'test-twin-a', 'test-twin-b');
  for (const leg of log.legs) {
    for (const play of leg.plays) {
      if (play.entries.every(e => e.valid)) {
        assert.strictEqual(play.entries.find(e => e.botId === play.winnerId).seat, 1);
        assert.match(play.reason, /seat priority/);
      }
    }
  }
  // Identical strategies + swapped seats => identical totals => draw.
  assert.strictEqual(log.totals['test-twin-a'], log.totals['test-twin-b']);
  assert.strictEqual(log.winnerId, null);
});

test('a bot only sees its own state (no opponent bid/capacity, no seed)', () => {
  let seen = null;
  E.registerBot({ id: 'test-spy', name: 'Spy', version: 't', tagline: '',
    bid: s => { seen = Object.keys(s).sort(); return null; } });
  E.runDuel('spy-1', 'test-spy', 'taktik');
  assert.deepStrictEqual(seen, ['capacityLeft', 'capacityStart', 'ceiling', 'cost', 'leg',
    'orderIndex', 'orderNumber', 'ordersLeft', 'ordersTotal', 'ownScore', 'random', 'rng',
    'seat', 'size']);
});

test('leaderboard: round-robin both seat orders, 3/1/0 points, average score', () => {
  const lb = E.runLeaderboard('league-1');
  const refCount = E.BOTS.filter(b => b.reference).length;
  assert.strictEqual(lb.rows.length, refCount);
  assert.strictEqual(lb.duels.length, refCount * (refCount - 1)); // pairs x 2 orientations
  let totalPoints = 0;
  for (const row of lb.rows) {
    assert.strictEqual(row.played, (refCount - 1) * 2);
    assert.strictEqual(row.wins + row.draws + row.losses, row.played);
    assert.strictEqual(row.points, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.scoreFor / row.played) < 1e-9);
    totalPoints += row.points;
  }
  // Sorted by points descending.
  for (let i = 1; i < lb.rows.length; i++) assert.ok(lb.rows[i - 1].points >= lb.rows[i].points);
  // Deterministic.
  assert.strictEqual(JSON.stringify(E.runLeaderboard('league-1')), JSON.stringify(lb));
  console.log('   leaderboard:', lb.rows.map(r => r.botId + ' ' + r.points + 'pts').join(', '));
});

test('version comparison: same opponents, same seeds, changed orders listed', () => {
  const seeds = ['cmp-1', 'cmp-2', 'cmp-3', 'cmp-4', 'cmp-5'];
  const opps = ['sprint', 'marge', 'zufall-fix'];
  const cmp = E.compareVersions('taktik-v1', 'taktik', opps, seeds);
  assert.strictEqual(cmp.perOpponent.length, 3);
  assert.strictEqual(cmp.totals.duels, 15);
  assert.strictEqual(cmp.totals.diff, cmp.totals.yScore - cmp.totals.xScore);
  assert.strictEqual(cmp.perOpponent.reduce((s, r) => s + r.diff, 0), cmp.totals.diff);
  // Independently recompute one cell.
  const check = E.runDuel('cmp-1', 'taktik', 'sprint');
  assert.strictEqual(cmp.perOpponent[0].seeds[0].yTotal, check.totals['taktik']);
  // Changed orders really changed.
  assert.ok(cmp.changedOrders.length > 0);
  for (const c of cmp.changedOrders) {
    assert.ok(c.xOutcome !== c.yOutcome || c.xProfit !== c.yProfit);
    assert.ok(opps.includes(c.opponentId) && seeds.includes(c.seed));
  }
  // Comparing a version with itself: zero difference, no changed orders.
  const same = E.compareVersions('taktik', 'taktik', opps, seeds);
  assert.strictEqual(same.totals.diff, 0);
  assert.strictEqual(same.changedOrders.length, 0);
  console.log('   taktik v1->v2 diff:', cmp.totals.diff, 'changed orders:', cmp.changedOrders.length);
});

test('export / import: log round-trips through JSON and hash verifies', () => {
  const log = E.runDuel('arena-1', 'taktik', 'konter');
  const imported = JSON.parse(JSON.stringify(log));
  const check = E.validateLog(imported);
  assert.strictEqual(check.ok, true);
  assert.strictEqual(check.hashOk, true);
  assert.strictEqual(E.flattenPlays(imported).length, 60);
  // Tampering is detected by the hash.
  imported.totals.taktik += 1;
  assert.strictEqual(E.validateLog(imported).hashOk, false);
  // Structurally broken logs are rejected.
  assert.strictEqual(E.validateLog({ app: 'BotArena' }).ok, false);
  assert.strictEqual(E.validateLog(null).ok, false);
});

test('flattenPlays running score ends at the duel totals', () => {
  const log = E.runDuel('flat-1', 'marge', 'langstrecke');
  const flat = E.flattenPlays(log);
  assert.strictEqual(flat.length, 60);
  assert.strictEqual(flat[59].runningScore.a, log.totals.marge);
  assert.strictEqual(flat[59].runningScore.b, log.totals.langstrecke);
  for (let i = 1; i < 60; i++) {
    assert.ok(flat[i].runningScore.a >= flat[i - 1].runningScore.a);
    assert.ok(flat[i].runningScore.b >= flat[i - 1].runningScore.b);
  }
});

console.log('\nAll ' + passed + ' engine tests passed.');
