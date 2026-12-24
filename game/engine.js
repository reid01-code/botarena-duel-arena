/*
 * BotArena engine — deterministic sealed-bid delivery duels.
 * Pure logic, no DOM, no network. Runs in the browser (window.BotArena)
 * and in Node (module.exports) so the exact code that ships is unit-tested.
 *
 * Rules (first discipline):
 *  - A duel is exactly 30 delivery orders, played twice: leg 2 replays the
 *    same order sequence with the seats swapped. Capacity resets per leg.
 *  - Each order needs 1..5 capacity units; its price ceiling is 8..28.
 *  - Each bot starts a leg with 24 capacity units. Cost is 3 per unit.
 *  - A bid is valid only if it is an integer above cost, not above the
 *    ceiling, and the bot still has enough capacity. Otherwise pass.
 *  - Lowest valid bid wins; equal bids go to the fixed seat priority
 *    (seat 1). The winner spends the capacity and earns bid - cost.
 *  - Higher total score over both legs wins the duel; equal is a draw.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BotArena = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var LOG_VERSION = 1;

  /* ---------- deterministic RNG (xmur3 seed hash + mulberry32) ---------- */
  function xmur3(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rngFromString(str) {
    return mulberry32(xmur3(String(str))());
  }

  /* ---------- order sequence ---------- */
  function generateOrders(seed) {
    var rng = rngFromString('botarena|orders|' + String(seed));
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      var size = 1 + Math.floor(rng() * 5); // 1..5
      var cost = COST_PER_UNIT * size;
      // Ceiling 8..28, priced per capacity unit (about 3.3..5.7 points per
      // unit plus a small bonus) so big orders pay more than small ones and
      // margins vary from thin to rich. Always above cost: every order is
      // biddable, but not every order is worth winning.
      var unitPrice = 3.3 + rng() * 2.4;
      var ceiling = Math.round(size * unitPrice + rng() * 3);
      if (ceiling < 8) ceiling = 8;
      if (ceiling > 28) ceiling = 28;
      if (ceiling <= cost) ceiling = cost + 1;
      orders.push({ index: i, size: size, ceiling: ceiling, cost: cost });
    }
    return orders;
  }

  /* ---------- bid helpers for bot authors ---------- */
  function clampBid(state, bid) {
    if (state.capacityLeft < state.size) return null;
    if (state.ceiling <= state.cost) return null;
    var b = Math.round(bid);
    if (b < state.cost + 1) b = state.cost + 1;
    if (b > state.ceiling) b = state.ceiling;
    return b;
  }
  // Bid that keeps `fraction` of the maximum available margin.
  function marginBid(state, fraction) {
    var maxMargin = state.ceiling - state.cost;
    if (maxMargin < 1) return null;
    return clampBid(state, state.cost + Math.max(1, Math.round(maxMargin * fraction)));
  }

  /* ---------- built-in bots ----------
   * A bot is { id, name, tagline, description, bid(state) }.
   * state: { orderIndex, orderNumber, ordersTotal, ordersLeft (incl. current),
   *          size, ceiling, cost, capacityLeft, capacityStart, ownScore,
   *          leg (1|2), seat (1|2), random (0..1), rng() }
   * bid returns an integer bid, or null / 'pass' to pass.
   * Bots only ever see their own state — never the opponent's bid/capacity.
   */
  var BOTS = [
    {
      id: 'sprint', name: 'Sprint', version: 'v2', reference: true,
      tagline: 'Bids low to win volume',
      description: 'Always bids cost + 1. Wins almost every order it can still carry, banks a thin profit each time, and usually runs out of capacity before the leg ends.',
      bid: function (s) { return clampBid(s, s.cost + 1); }
    },
    {
      id: 'marge', name: 'Marge', version: 'v2', reference: true,
      tagline: 'Bids for margin',
      description: 'Asks for about 55% of the maximum margin and passes on thin orders (max margin under 3), saving capacity for orders that pay properly.',
      bid: function (s) {
        if (s.ceiling - s.cost < 3) return null;
        return marginBid(s, 0.55);
      }
    },
    {
      id: 'taktik', name: 'Taktik', version: 'v2', reference: true,
      tagline: 'Adapts to capacity and orders left',
      description: 'Compares remaining capacity with orders left: bids keenly when capacity is plentiful or the order pays well per unit, holds back when capacity is scarce, and spends down hard in the last orders so nothing is wasted.',
      bid: function (s) {
        if (s.capacityLeft < s.size || s.ceiling <= s.cost) return null;
        var maxMargin = s.ceiling - s.cost;
        var marginPerUnit = maxMargin / s.size;
        var late = s.ordersLeft <= 5;
        if (!late && marginPerUnit < 0.9) return null; // not worth the capacity
        // Capacity budget per remaining order; >1 means we can afford volume.
        var budget = s.capacityLeft / Math.max(1, s.ordersLeft);
        var fraction;
        if (late) fraction = s.capacityLeft > s.ordersLeft * 2 ? 0.08 : 0.22;
        else if (budget >= 1.6) fraction = 0.18;
        else if (budget >= 1.0) fraction = 0.32;
        else if (budget >= 0.6) fraction = 0.48;
        else fraction = 0.62;
        if (marginPerUnit >= 2.6) fraction -= 0.12; // rich order: secure it
        if (s.size >= 4 && budget < 0.8 && !late) fraction += 0.12; // big + scarce: charge
        return marginBid(s, Math.max(0.05, Math.min(0.85, fraction)));
      }
    },
    {
      id: 'zufall-fix', name: 'Zufall-fix', version: 'v1', reference: true,
      tagline: 'Seeded pseudo-random',
      description: 'Draws every bid from a pseudo-random stream seeded by the duel seed, so its "random" play replays exactly. Sometimes passes, usually bids somewhere in the lower half of the range.',
      bid: function (s) {
        if (s.capacityLeft < s.size || s.ceiling <= s.cost) return null;
        var r = s.rng();
        if (r < 0.15 && s.ordersLeft > 4) return null;
        var span = s.ceiling - s.cost; // bids cost+1 .. ceiling
        var offset = 1 + Math.floor(Math.pow(s.rng(), 1.4) * span);
        return clampBid(s, s.cost + Math.min(span, offset));
      }
    },
    {
      id: 'konter', name: 'Konter', version: 'v1', reference: true,
      tagline: 'Small orders, sharp prices',
      description: 'Specialises in 1–2 unit orders at a keen price and only takes big orders when they pay unusually well per unit. Hard to beat on the small stuff, absent on the rest.',
      bid: function (s) {
        if (s.capacityLeft < s.size || s.ceiling <= s.cost) return null;
        var marginPerUnit = (s.ceiling - s.cost) / s.size;
        if (s.size >= 4 && marginPerUnit < 2.2 && s.ordersLeft > 4) return null;
        if (s.size === 3 && marginPerUnit < 1.2 && s.ordersLeft > 4) return null;
        return marginBid(s, s.size <= 2 ? 0.22 : 0.4);
      }
    },
    {
      id: 'langstrecke', name: 'Langstrecke', version: 'v1', reference: true,
      tagline: 'Conserves early, spends late',
      description: 'Passes on almost everything in the first half unless it pays richly, then lowers its asking margin order by order and bids cost + 1 at the very end to convert leftover capacity into points.',
      bid: function (s) {
        if (s.capacityLeft < s.size || s.ceiling <= s.cost) return null;
        var marginPerUnit = (s.ceiling - s.cost) / s.size;
        var progress = s.orderIndex / s.ordersTotal; // 0..1
        if (progress < 0.5 && marginPerUnit < 2.0) return null;
        if (s.ordersLeft <= 3) return clampBid(s, s.cost + 1);
        var fraction = 0.62 - 0.5 * progress; // 0.62 early -> ~0.12 late
        return marginBid(s, Math.max(0.1, fraction));
      }
    },
    /* Older versions, kept for the version-comparison screen. */
    {
      id: 'taktik-v1', name: 'Taktik', version: 'v1', reference: false,
      tagline: 'Fixed 40% margin (old version)',
      description: 'The first Taktik: a flat 40% of maximum margin on every order, no capacity awareness. Kept so v2 can be measured against it on identical seeds.',
      bid: function (s) {
        if (s.ceiling - s.cost < 2) return null;
        return marginBid(s, 0.4);
      }
    },
    {
      id: 'sprint-v1', name: 'Sprint', version: 'v1', reference: false,
      tagline: 'Cost + 2 (old version)',
      description: 'The first Sprint bid cost + 2 instead of cost + 1: a little more profit per win, a few more orders lost to keener rivals.',
      bid: function (s) { return clampBid(s, s.cost + 2); }
    },
    {
      id: 'marge-v1', name: 'Marge', version: 'v1', reference: false,
      tagline: 'Greedy 70% margin (old version)',
      description: 'The first Marge asked for 70% of the maximum margin and passed anything thinner than 4. Rich when it won, idle too often.',
      bid: function (s) {
        if (s.ceiling - s.cost < 4) return null;
        return marginBid(s, 0.7);
      }
    }
  ];

  var botsById = {};
  BOTS.forEach(function (b) { botsById[b.id] = b; });

  function getBot(id) {
    var b = botsById[id];
    if (!b) throw new Error('Unknown bot: ' + id);
    return b;
  }
  function registerBot(bot) {
    if (!bot || !bot.id || typeof bot.bid !== 'function') {
      throw new Error('A bot needs an id and a bid(state) function.');
    }
    bot.reference = false;
    botsById[bot.id] = bot;
    var existing = -1;
    BOTS.forEach(function (b, i) { if (b.id === bot.id) existing = i; });
    if (existing >= 0) BOTS[existing] = bot; else BOTS.push(bot);
    return bot;
  }
  function botLabel(bot) { return bot.name + ' ' + bot.version; }

  /* ---------- bid validation ---------- */
  function validateBid(raw, order, capacityLeft) {
    if (raw === null || raw === undefined || raw === 'pass') {
      return { bid: null, valid: false, passed: true, note: 'passed' };
    }
    if (typeof raw !== 'number' || !isFinite(raw) || Math.floor(raw) !== raw) {
      return { bid: null, valid: false, passed: false, note: 'invalid bid (not an integer) — treated as pass' };
    }
    if (capacityLeft < order.size) {
      return { bid: raw, valid: false, passed: false, note: 'invalid bid (only ' + capacityLeft + ' capacity left, needs ' + order.size + ') — treated as pass' };
    }
    if (raw <= order.cost) {
      return { bid: raw, valid: false, passed: false, note: 'invalid bid (not above cost ' + order.cost + ') — treated as pass' };
    }
    if (raw > order.ceiling) {
      return { bid: raw, valid: false, passed: false, note: 'invalid bid (above ceiling ' + order.ceiling + ') — treated as pass' };
    }
    return { bid: raw, valid: true, passed: false, note: 'valid bid' };
  }

  /* ---------- one leg ---------- */
  function playLeg(seed, orders, seat1Bot, seat2Bot, legNumber) {
    var seats = [seat1Bot, seat2Bot];
    var capacity = {}; var score = {}; var wins = {};
    seats.forEach(function (b) { capacity[b.id] = START_CAPACITY; score[b.id] = 0; wins[b.id] = 0; });
    // Private deterministic random stream per bot per leg.
    var streams = {};
    seats.forEach(function (b) {
      streams[b.id] = rngFromString('botarena|bot|' + String(seed) + '|' + b.id + '|leg' + legNumber);
    });

    var plays = orders.map(function (order) {
      var entries = seats.map(function (bot, seatIdx) {
        var rng = streams[bot.id];
        var state = {
          orderIndex: order.index,
          orderNumber: order.index + 1,
          ordersTotal: ORDERS_PER_LEG,
          ordersLeft: ORDERS_PER_LEG - order.index,
          size: order.size,
          ceiling: order.ceiling,
          cost: order.cost,
          capacityLeft: capacity[bot.id],
          capacityStart: START_CAPACITY,
          ownScore: score[bot.id],
          leg: legNumber,
          seat: seatIdx + 1,
          random: rng(),
          rng: rng
        };
        var raw;
        try { raw = bot.bid(state); } catch (e) { raw = null; }
        var v = validateBid(raw, order, capacity[bot.id]);
        return {
          botId: bot.id, seat: seatIdx + 1,
          bid: v.bid, valid: v.valid, passed: v.passed, note: v.note,
          capacityBefore: capacity[bot.id], scoreBefore: score[bot.id]
        };
      });

      var valid = entries.filter(function (e) { return e.valid; });
      var winner = null; var reason;
      var nameOf = function (id) { return botLabel(getBotSafe(id, seats)); };
      if (valid.length === 0) {
        reason = 'No valid bid — ' + entries.map(function (e) {
          return nameOf(e.botId) + ' ' + e.note;
        }).join('; ') + '. Order unfilled.';
      } else if (valid.length === 1) {
        winner = valid[0];
        var other = entries[1 - (winner.seat - 1)];
        reason = nameOf(winner.botId) + ' wins unopposed with ' + winner.bid +
          ' — ' + nameOf(other.botId) + ' ' + other.note + '.';
      } else if (entries[0].bid === entries[1].bid) {
        winner = entries[0]; // fixed seat priority: seat 1
        reason = 'Equal bids of ' + winner.bid + ' — seat priority gives the order to ' +
          nameOf(winner.botId) + ' (seat 1).';
      } else {
        winner = entries[0].bid < entries[1].bid ? entries[0] : entries[1];
        var loser = entries[1 - (winner.seat - 1)];
        reason = nameOf(winner.botId) + ' bid ' + winner.bid + ' < ' +
          nameOf(loser.botId) + ' ' + loser.bid + ' — lowest valid bid wins.';
      }

      var profit = 0;
      if (winner) {
        profit = winner.bid - order.cost;
        capacity[winner.botId] -= order.size;
        score[winner.botId] += profit;
        wins[winner.botId] += 1;
        reason += ' Profit ' + winner.bid + ' − cost ' + order.cost + ' = +' + profit + '.';
      }
      entries.forEach(function (e) {
        e.capacityAfter = capacity[e.botId];
        e.scoreAfter = score[e.botId];
        e.won = !!winner && winner.botId === e.botId;
        e.profit = e.won ? profit : 0;
      });

      return {
        leg: legNumber,
        orderIndex: order.index,
        orderNumber: order.index + 1,
        size: order.size, ceiling: order.ceiling, cost: order.cost,
        entries: entries,
        winnerId: winner ? winner.botId : null,
        profit: profit,
        reason: reason
      };
    });

    return {
      leg: legNumber,
      seatOrder: [seat1Bot.id, seat2Bot.id],
      plays: plays,
      legScore: score, legWins: wins, capacityLeft: capacity
    };
  }
  function getBotSafe(id, seats) {
    for (var i = 0; i < seats.length; i++) if (seats[i].id === id) return seats[i];
    return botsById[id] || { id: id, name: id, version: '' };
  }

  /* ---------- full duel (two legs, seats swapped) ---------- */
  function runDuel(seed, botAId, botBId) {
    var botA = getBot(botAId); var botB = getBot(botBId);
    var orders = generateOrders(seed);
    var leg1 = playLeg(seed, orders, botA, botB, 1);
    var leg2 = playLeg(seed, orders, botB, botA, 2); // seats swapped
    var totals = {};
    totals[botAId] = leg1.legScore[botAId] + leg2.legScore[botAId];
    totals[botBId] = (leg1.legScore[botBId] || 0) + (leg2.legScore[botBId] || 0);
    var winnerId = totals[botAId] === totals[botBId] ? null
      : (totals[botAId] > totals[botBId] ? botAId : botBId);
    var log = {
      app: 'BotArena', version: LOG_VERSION,
      seed: String(seed),
      bots: {
        a: { id: botA.id, name: botA.name, version: botA.version },
        b: { id: botB.id, name: botB.name, version: botB.version }
      },
      rules: {
        ordersPerLeg: ORDERS_PER_LEG, legs: 2, seatsSwapped: true,
        startCapacity: START_CAPACITY, costPerUnit: COST_PER_UNIT,
        tieBreak: 'seat 1 priority'
      },
      orders: orders,
      legs: [leg1, leg2],
      totals: totals,
      winnerId: winnerId,
      result: winnerId === null ? 'draw' : 'win'
    };
    log.hash = hashLog(log);
    return log;
  }

  /* Flattened plays with running duel totals, for steppers. */
  function flattenPlays(log) {
    var running = {}; running[log.bots.a.id] = 0; running[log.bots.b.id] = 0;
    var cap = {};
    var out = [];
    log.legs.forEach(function (leg) {
      cap[log.bots.a.id] = START_CAPACITY; cap[log.bots.b.id] = START_CAPACITY;
      leg.plays.forEach(function (play) {
        play.entries.forEach(function (e) {
          if (e.won) running[e.botId] += e.profit;
          cap[e.botId] = e.capacityAfter;
        });
        out.push({
          leg: leg.leg, orderIndex: play.orderIndex, orderNumber: play.orderNumber,
          size: play.size, ceiling: play.ceiling, cost: play.cost,
          entries: play.entries, winnerId: play.winnerId,
          profit: play.profit, reason: play.reason,
          runningScore: { a: running[log.bots.a.id], b: running[log.bots.b.id] },
          capacityAfter: { a: cap[log.bots.a.id], b: cap[log.bots.b.id] }
        });
      });
    });
    return out;
  }

  /* ---------- canonical hash of a duel log ---------- */
  function stableStringify(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
    var keys = Object.keys(value).filter(function (k) { return k !== 'hash'; }).sort();
    return '{' + keys.map(function (k) {
      return JSON.stringify(k) + ':' + stableStringify(value[k]);
    }).join(',') + '}';
  }
  function hashLog(log) {
    var s = stableStringify(log);
    // FNV-1a 64-bit via BigInt where available, 32-bit fallback.
    if (typeof BigInt !== 'undefined') {
      var h = 14695981039346656037n;
      var prime = 1099511628211n;
      var mask = (1n << 64n) - 1n;
      for (var i = 0; i < s.length; i++) {
        h ^= BigInt(s.charCodeAt(i));
        h = (h * prime) & mask;
      }
      return h.toString(16).padStart(16, '0');
    }
    var h32 = 2166136261;
    for (var j = 0; j < s.length; j++) {
      h32 ^= s.charCodeAt(j);
      h32 = Math.imul(h32, 16777619);
    }
    return (h32 >>> 0).toString(16).padStart(8, '0');
  }
  function shortHash(log) { return String(log.hash || hashLog(log)).slice(0, 12); }

  /* ---------- log import validation ---------- */
  function validateLog(log) {
    var errors = [];
    if (!log || typeof log !== 'object') errors.push('Log is not a JSON object.');
    else {
      if (log.app !== 'BotArena') errors.push('Missing "app": "BotArena".');
      if (log.seed === undefined) errors.push('Missing seed.');
      if (!log.bots || !log.bots.a || !log.bots.b) errors.push('Missing bots.a / bots.b.');
      if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_LEG) {
        errors.push('orders must contain exactly ' + ORDERS_PER_LEG + ' orders.');
      }
      if (!Array.isArray(log.legs) || log.legs.length !== 2 ||
          log.legs.some(function (l) { return !Array.isArray(l.plays) || l.plays.length !== ORDERS_PER_LEG; })) {
        errors.push('legs must contain 2 legs of ' + ORDERS_PER_LEG + ' plays each.');
      }
    }
    var hashOk = null;
    if (errors.length === 0 && log.hash) hashOk = hashLog(log) === log.hash;
    return { ok: errors.length === 0, errors: errors, hashOk: hashOk };
  }

  /* ---------- leaderboard: round-robin, each pair, both seat orders ----------
   * Every unordered pair plays two duels: one seeded "...|a-first" with bot A
   * in seat 1 for leg 1, one seeded "...|b-first" with the seats reversed.
   * (Each duel itself already swaps seats for leg 2.) League points:
   * 3 per win, 1 per draw. Average score is per duel.
   */
  function runLeaderboard(baseSeed, botIds) {
    var ids = botIds || BOTS.filter(function (b) { return b.reference; }).map(function (b) { return b.id; });
    var table = {};
    ids.forEach(function (id) {
      table[id] = { botId: id, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0 };
    });
    var duels = [];
    for (var i = 0; i < ids.length; i++) {
      for (var j = i + 1; j < ids.length; j++) {
        [[ids[i], ids[j], 'a-first'], [ids[j], ids[i], 'b-first']].forEach(function (cfg) {
          var seed = String(baseSeed) + '|' + ids[i] + '-vs-' + ids[j] + '|' + cfg[2];
          var log = runDuel(seed, cfg[0], cfg[1]);
          duels.push({ seed: seed, aId: cfg[0], bId: cfg[1], totals: log.totals, winnerId: log.winnerId, hash: log.hash });
          [cfg[0], cfg[1]].forEach(function (id) {
            var other = id === cfg[0] ? cfg[1] : cfg[0];
            var row = table[id];
            row.played += 1;
            row.scoreFor += log.totals[id];
            row.scoreAgainst += log.totals[other];
            if (log.winnerId === null) { row.draws += 1; row.points += 1; }
            else if (log.winnerId === id) { row.wins += 1; row.points += 3; }
            else row.losses += 1;
          });
        });
      }
    }
    var rows = ids.map(function (id) {
      var r = table[id];
      r.averageScore = r.played ? r.scoreFor / r.played : 0;
      r.averageAgainst = r.played ? r.scoreAgainst / r.played : 0;
      return r;
    }).sort(function (x, y) {
      return y.points - x.points || y.averageScore - x.averageScore ||
        (y.scoreFor - y.scoreAgainst) - (x.scoreFor - x.scoreAgainst) ||
        x.botId.localeCompare(y.botId);
    });
    return { baseSeed: String(baseSeed), rows: rows, duels: duels };
  }

  /* ---------- version comparison ----------
   * Bot X and bot Y each face the same opponents on the same seeds, always
   * in seat position A, so the only difference is the bot version itself.
   * Returns per-opponent and total score differences plus every order whose
   * outcome for the candidate bot changed between X and Y.
   */
  function compareVersions(botXId, botYId, opponentIds, seeds) {
    var perOpponent = [];
    var changedOrders = [];
    var totals = { xScore: 0, yScore: 0, xWins: 0, yWins: 0, xDraws: 0, yDraws: 0, xLosses: 0, yLosses: 0, duels: 0 };

    opponentIds.forEach(function (oppId) {
      var row = { opponentId: oppId, xScore: 0, yScore: 0, xWins: 0, yWins: 0, drawsX: 0, drawsY: 0, seeds: [] };
      seeds.forEach(function (seed) {
        var logX = runDuel(seed, botXId, oppId);
        var logY = runDuel(seed, botYId, oppId);
        row.xScore += logX.totals[botXId];
        row.yScore += logY.totals[botYId];
        if (logX.winnerId === botXId) { row.xWins += 1; totals.xWins += 1; }
        else if (logX.winnerId === null) { row.drawsX += 1; totals.xDraws += 1; }
        else totals.xLosses += 1;
        if (logY.winnerId === botYId) { row.yWins += 1; totals.yWins += 1; }
        else if (logY.winnerId === null) { row.drawsY += 1; totals.yDraws += 1; }
        else totals.yLosses += 1;
        totals.xScore += logX.totals[botXId];
        totals.yScore += logY.totals[botYId];
        totals.duels += 1;
        row.seeds.push({
          seed: String(seed),
          xTotal: logX.totals[botXId], yTotal: logY.totals[botYId],
          oppVsX: logX.totals[oppId], oppVsY: logY.totals[oppId],
          xHash: logX.hash, yHash: logY.hash
        });

        var flatX = flattenPlays(logX); var flatY = flattenPlays(logY);
        flatX.forEach(function (px, idx) {
          var py = flatY[idx];
          var ex = px.entries.filter(function (e) { return e.botId === botXId; })[0];
          var ey = py.entries.filter(function (e) { return e.botId === botYId; })[0];
          var ox = px.entries.filter(function (e) { return e.botId === oppId; })[0];
          var oy = py.entries.filter(function (e) { return e.botId === oppId; })[0];
          var outcomeX = ex.won ? 'won' : (px.winnerId === oppId ? 'lost' : 'unfilled');
          var outcomeY = ey.won ? 'won' : (py.winnerId === oppId ? 'lost' : 'unfilled');
          if (outcomeX !== outcomeY || ex.profit !== ey.profit) {
            changedOrders.push({
              seed: String(seed), opponentId: oppId,
              leg: px.leg, orderNumber: px.orderNumber,
              size: px.size, ceiling: px.ceiling, cost: px.cost,
              xBid: ex.bid, xOutcome: outcomeX, xProfit: ex.profit, oppBidVsX: ox.bid,
              yBid: ey.bid, yOutcome: outcomeY, yProfit: ey.profit, oppBidVsY: oy.bid
            });
          }
        });
      });
      row.diff = row.yScore - row.xScore;
      perOpponent.push(row);
    });

    totals.diff = totals.yScore - totals.xScore;
    return {
      botXId: botXId, botYId: botYId, opponentIds: opponentIds.slice(),
      seeds: seeds.map(String), perOpponent: perOpponent,
      totals: totals, changedOrders: changedOrders
    };
  }

  return {
    ORDERS_PER_LEG: ORDERS_PER_LEG,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    LOG_VERSION: LOG_VERSION,
    BOTS: BOTS,
    getBot: getBot,
    registerBot: registerBot,
    botLabel: botLabel,
    generateOrders: generateOrders,
    validateBid: validateBid,
    runDuel: runDuel,
    flattenPlays: flattenPlays,
    hashLog: hashLog,
    shortHash: shortHash,
    stableStringify: stableStringify,
    validateLog: validateLog,
    runLeaderboard: runLeaderboard,
    compareVersions: compareVersions,
    clampBid: clampBid,
    marginBid: marginBid,
    rngFromString: rngFromString
  };
});
