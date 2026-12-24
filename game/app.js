/* BotArena UI — five screens over the deterministic engine in engine.js.
 * No network requests: everything below runs from the static files. */
(function () {
  'use strict';
  var E = window.BotArena;
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function botName(log, botId) {
    if (log && log.bots.a.id === botId) return log.bots.a.name + ' ' + log.bots.a.version;
    if (log && log.bots.b.id === botId) return log.bots.b.name + ' ' + log.bots.b.version;
    try { return E.botLabel(E.getBot(botId)); } catch (e) { return botId; }
  }
  function seedHashText(log) {
    return 'seed ' + log.seed + ' · log #' + E.shortHash(log);
  }
  function bidText(entry) {
    if (!entry) return '—';
    if (entry.bid === null) return entry.passed ? 'pass' : 'invalid';
    return String(entry.bid) + (entry.valid ? '' : ' (invalid)');
  }
  function entryFor(play, botId) {
    return play.entries.filter(function (e) { return e.botId === botId; })[0];
  }

  /* ---------- bot pickers ---------- */
  var PICKERS = ['arena-a', 'arena-b', 'replay-a', 'replay-b',
    'compare-x', 'compare-y', 'compare-opp1', 'compare-opp2', 'compare-opp3'];
  function fillPickers() {
    PICKERS.forEach(function (id) {
      var sel = $(id); var keep = sel.value;
      sel.innerHTML = E.BOTS.map(function (b) {
        return '<option value="' + esc(b.id) + '">' + esc(E.botLabel(b)) + ' — ' + esc(b.tagline) + '</option>';
      }).join('');
      if (keep && E.BOTS.some(function (b) { return b.id === keep; })) sel.value = keep;
    });
  }

  /* ---------- screen tabs ---------- */
  function showScreen(name) {
    document.querySelectorAll('.tab').forEach(function (t) {
      t.classList.toggle('is-active', t.dataset.screen === name);
    });
    document.querySelectorAll('.screen').forEach(function (s) {
      s.classList.toggle('is-active', s.id === 'screen-' + name);
    });
  }
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      showScreen(t.dataset.screen);
      history.replaceState(null, '', '#' + t.dataset.screen);
    });
  });

  /* ================= ARENA ================= */
  var arena = { log: null, flat: [], cursor: 0, timer: null };

  function newArenaDuel(step) {
    stopArena();
    arena.log = E.runDuel($('arena-seed').value.trim() || 'arena-1',
      $('arena-a').value, $('arena-b').value);
    arena.flat = E.flattenPlays(arena.log);
    arena.cursor = Math.max(0, Math.min(60, step || 0));
    renderArena();
  }
  function arenaStateAt(cursor) {
    // Score / capacity / wins for A and B after `cursor` revealed plays.
    var log = arena.log;
    var st = {
      a: { score: 0, capacity: E.START_CAPACITY, wins: 0, seat: 1 },
      b: { score: 0, capacity: E.START_CAPACITY, wins: 0, seat: 2 }
    };
    for (var i = 0; i < cursor; i++) {
      var play = arena.flat[i];
      st.a.score = play.runningScore.a; st.b.score = play.runningScore.b;
      st.a.capacity = play.capacityAfter.a; st.b.capacity = play.capacityAfter.b;
      if (play.winnerId === log.bots.a.id) st.a.wins++;
      if (play.winnerId === log.bots.b.id) st.b.wins++;
      st.a.seat = entryFor(play, log.bots.a.id).seat;
      st.b.seat = entryFor(play, log.bots.b.id).seat;
    }
    return st;
  }
  function botCardHtml(log, side, st, lastPlay) {
    var bot = side === 'a' ? log.bots.a : log.bots.b;
    var full = null;
    try { full = E.getBot(bot.id); } catch (e) { /* imported/custom */ }
    var entry = lastPlay ? entryFor(lastPlay, bot.id) : null;
    var pct = Math.round(100 * st.capacity / E.START_CAPACITY);
    var bidHtml = entry
      ? '<div class="last-bid">Bid <span class="bid-num">' + esc(bidText(entry)) + '</span> ' +
        (entry.won ? '<span class="won-tag">won +' + entry.profit + '</span>'
                   : '<span class="lost-tag">' + (lastPlay.winnerId ? 'lost' : 'unfilled') + '</span>') + '</div>'
      : '<div class="last-bid muted">Bid sealed — step forward to reveal</div>';
    return '<div class="bot-seat">Bot ' + side.toUpperCase() + ' · seat ' + st.seat +
      (st.seat === 1 ? ' (tie priority)' : '') + '</div>' +
      '<div class="bot-name">' + esc(bot.name) + ' <span class="muted">' + esc(bot.version) + '</span></div>' +
      '<div class="bot-tag">' + esc(full ? full.tagline : '') + '</div>' +
      '<div class="big-score">' + st.score + ' <small>points</small></div>' +
      '<div class="meter"><div style="width:' + pct + '%"></div></div>' +
      '<div class="bot-stats"><span>Capacity <b>' + st.capacity + ' / ' + E.START_CAPACITY + '</b></span>' +
      '<span>Orders won <b>' + st.wins + '</b></span></div>' + bidHtml;
  }
  function renderArena() {
    var log = arena.log, cursor = arena.cursor;
    var lastPlay = cursor > 0 ? arena.flat[cursor - 1] : null;
    var nextPlay = cursor < 60 ? arena.flat[cursor] : null;
    var shown = lastPlay || nextPlay;
    var st = arenaStateAt(cursor);

    $('arena-seedhash').textContent = seedHashText(log);
    $('arena-card-a').className = 'bot-card side-a' +
      (cursor === 60 && log.winnerId === log.bots.a.id ? ' is-winner' : '');
    $('arena-card-b').className = 'bot-card side-b' +
      (cursor === 60 && log.winnerId === log.bots.b.id ? ' is-winner' : '');
    $('arena-card-a').innerHTML = botCardHtml(log, 'a', st.a, lastPlay);
    $('arena-card-b').innerHTML = botCardHtml(log, 'b', st.b, lastPlay);

    $('arena-leg').textContent = 'Leg ' + shown.leg + ' of 2' +
      (shown.leg === 2 ? ' · seats swapped' : '');
    $('arena-progress-label').textContent = cursor + ' / 60 orders revealed';
    $('arena-progress-bar').style.width = (100 * cursor / 60) + '%';
    var pips = '';
    for (var i = 0; i < shown.size; i++) pips += '▮';
    $('arena-order').innerHTML =
      '<div class="order-title">Order ' + shown.orderNumber + ' of 30 · leg ' + shown.leg + '</div>' +
      '<div class="pips" aria-hidden="true">' + pips + '</div>' +
      '<div class="order-nums">' +
      '<div><div class="num">' + shown.size + '</div><div class="cap">capacity units</div></div>' +
      '<div><div class="num">' + shown.ceiling + '</div><div class="cap">price ceiling</div></div>' +
      '<div><div class="num">' + shown.cost + '</div><div class="cap">cost (3/unit)</div></div>' +
      '</div>' +
      '<p class="order-verdict">' + (lastPlay
        ? esc(lastPlay.reason)
        : 'Both bids are sealed. Press <b>Play</b> or <b>Step forward</b> to reveal order 1.') +
      (cursor === 30 ? '<br><b>Half-time:</b> leg 2 replays the same 30 orders with seats swapped and capacity reset to 24.' : '') +
      '</p>';

    var banner = $('arena-result');
    if (cursor === 60) {
      banner.hidden = false;
      banner.className = 'result-banner' + (log.winnerId ? '' : ' draw');
      banner.textContent = log.winnerId
        ? '🏆 ' + botName(log, log.winnerId) + ' wins the duel ' +
          log.totals[log.bots.a.id] + ' – ' + log.totals[log.bots.b.id] +
          '  (seed ' + log.seed + ' · log #' + E.shortHash(log) + ')'
        : 'Draw ' + log.totals[log.bots.a.id] + ' – ' + log.totals[log.bots.b.id] +
          '  (seed ' + log.seed + ' · log #' + E.shortHash(log) + ')';
    } else banner.hidden = true;

    $('arena-back').disabled = cursor === 0;
    $('arena-forward').disabled = cursor === 60;
    $('arena-restart').disabled = cursor === 0;
    $('arena-play').textContent = arena.timer ? '⏸ Pause' : (cursor === 60 ? '▶ Replay duel' : '▶ Play');
    renderLogTable($('arena-table'), log, arena.flat, cursor, true);
  }
  function stopArena() {
    if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
  }
  function arenaStep(delta) {
    stopArena();
    arena.cursor = Math.max(0, Math.min(60, arena.cursor + delta));
    renderArena();
  }
  $('arena-new').addEventListener('click', function () { newArenaDuel(0); });
  $('arena-random-seed').addEventListener('click', function () {
    $('arena-seed').value = 'seed-' + Math.floor(Math.random() * 1000000);
    newArenaDuel(0);
  });
  $('arena-back').addEventListener('click', function () { arenaStep(-1); });
  $('arena-forward').addEventListener('click', function () { arenaStep(1); });
  $('arena-restart').addEventListener('click', function () { stopArena(); arena.cursor = 0; renderArena(); });
  $('arena-play').addEventListener('click', function () {
    if (arena.timer) { stopArena(); renderArena(); return; }
    if (arena.cursor === 60) arena.cursor = 0;
    arena.timer = setInterval(function () {
      arena.cursor++;
      if (arena.cursor >= 60) { arena.cursor = 60; stopArena(); }
      renderArena();
    }, Number($('arena-speed').value));
    renderArena();
  });
  $('arena-speed').addEventListener('change', function () {
    if (arena.timer) { $('arena-play').click(); $('arena-play').click(); }
  });
  $('arena-table').addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-idx]');
    if (tr) { stopArena(); arena.cursor = Number(tr.dataset.idx) + 1; renderArena(); }
  });

  /* ---------- shared log table ---------- */
  function renderLogTable(table, log, flat, revealed, hideFuture) {
    var aId = log.bots.a.id, bId = log.bots.b.id;
    var head = '<thead><tr><th>Leg</th><th>Order</th><th>Size</th><th>Ceiling</th><th>Cost</th>' +
      '<th>' + esc(botName(log, aId)) + ' bid</th><th>' + esc(botName(log, bId)) + ' bid</th>' +
      '<th>Winner</th><th>Profit</th><th>Score A–B</th><th>Capacity A–B</th></tr></thead>';
    var rows = flat.map(function (play, idx) {
      var future = hideFuture && idx >= revealed;
      var ea = entryFor(play, aId), eb = entryFor(play, bId);
      var cls = (idx === revealed - 1 ? 'current ' : '') + (future ? 'future ' : '') + 'clickable';
      return '<tr class="' + cls + '" data-idx="' + idx + '">' +
        '<td>' + play.leg + '</td><td>' + play.orderNumber + '</td><td>' + play.size + '</td>' +
        '<td>' + play.ceiling + '</td><td>' + play.cost + '</td>' +
        '<td>' + (future ? '•••' : esc(bidText(ea))) + '</td>' +
        '<td>' + (future ? '•••' : esc(bidText(eb))) + '</td>' +
        '<td class="' + (play.winnerId ? 'win-cell' : '') + '">' +
          (future ? '•••' : (play.winnerId ? esc(botName(log, play.winnerId)) : '— unfilled')) + '</td>' +
        '<td>' + (future ? '•••' : (play.profit ? '+' + play.profit : '0')) + '</td>' +
        '<td>' + (future ? '•••' : play.runningScore.a + '–' + play.runningScore.b) + '</td>' +
        '<td>' + (future ? '•••' : play.capacityAfter.a + '–' + play.capacityAfter.b) + '</td></tr>';
    }).join('');
    table.innerHTML = head + '<tbody>' + rows + '</tbody>';
  }

  /* ================= REPLAY ================= */
  var replay = { log: null, flat: [], cursor: 0 };
  function loadReplay(log, step) {
    replay.log = log;
    replay.flat = E.flattenPlays(log);
    replay.cursor = Math.max(0, Math.min(60, step == null ? 60 : step));
    if (E.BOTS.some(function (b) { return b.id === log.bots.a.id; })) $('replay-a').value = log.bots.a.id;
    if (E.BOTS.some(function (b) { return b.id === log.bots.b.id; })) $('replay-b').value = log.bots.b.id;
    $('replay-seed').value = log.seed;
    renderReplay();
  }
  function renderReplay() {
    var log = replay.log, cursor = replay.cursor;
    $('replay-seedhash').textContent = seedHashText(log);
    $('replay-slider').value = cursor;
    $('replay-position').textContent = cursor === 0
      ? 'before order 1 of 60' : 'order ' + cursor + ' of 60 revealed';
    $('replay-back').disabled = cursor === 0;
    $('replay-forward').disabled = cursor === 60;

    if (cursor === 0) {
      var first = replay.flat[0];
      $('replay-order').innerHTML = '<p class="muted">Duel <b>' + esc(botName(log, log.bots.a.id)) +
        '</b> vs <b>' + esc(botName(log, log.bots.b.id)) + '</b>, seed <b>' + esc(log.seed) +
        '</b>, log <b>#' + E.shortHash(log) + '</b>. Final score ' +
        log.totals[log.bots.a.id] + '–' + log.totals[log.bots.b.id] +
        '. Step forward to order 1 (size ' + first.size + ', ceiling ' + first.ceiling + ').</p>';
      $('replay-why').innerHTML = '<span class="why-title">Why</span><br>Nothing revealed yet.';
    } else {
      var play = replay.flat[cursor - 1];
      var cards = [log.bots.a, log.bots.b].map(function (bot) {
        var e = entryFor(play, bot.id);
        return '<div class="replay-bot' + (e.won ? ' won' : '') + '">' +
          '<div class="bot-seat">' + esc(bot.name) + ' ' + esc(bot.version) + ' · seat ' + e.seat + '</div>' +
          '<div class="bid-num">' + esc(bidText(e)) + '</div>' +
          '<div class="muted">' + esc(e.note) + '<br>capacity ' + e.capacityBefore + ' → ' + e.capacityAfter +
          ' · score ' + ((play.leg === 1 ? 0 : log.legs[0].legScore[bot.id]) + e.scoreBefore) +
          ' → ' + ((play.leg === 1 ? 0 : log.legs[0].legScore[bot.id]) + e.scoreAfter) +
          (e.won ? ' · <span class="won-tag">won +' + e.profit + '</span>' : '') + '</div></div>';
      }).join('');
      $('replay-order').innerHTML =
        '<div class="order-title">Leg ' + play.leg + ' · order ' + play.orderNumber + ' of 30' +
        ' · size ' + play.size + ' · ceiling ' + play.ceiling + ' · cost ' + play.cost +
        ' · running score ' + play.runningScore.a + '–' + play.runningScore.b + '</div>' +
        '<div class="replay-bots">' + cards + '</div>';
      $('replay-why').innerHTML = '<span class="why-title">Why this order was ' +
        (play.winnerId ? 'won' : 'unfilled') + '</span><br>' + esc(play.reason);
    }
    renderLogTable($('replay-table'), log, replay.flat, cursor, false);
  }
  $('replay-load').addEventListener('click', function () {
    loadReplay(E.runDuel($('replay-seed').value.trim() || 'arena-1',
      $('replay-a').value, $('replay-b').value), 0);
  });
  $('replay-from-arena').addEventListener('click', function () {
    loadReplay(arena.log, arena.cursor);
  });
  $('replay-back').addEventListener('click', function () { replay.cursor = Math.max(0, replay.cursor - 1); renderReplay(); });
  $('replay-forward').addEventListener('click', function () { replay.cursor = Math.min(60, replay.cursor + 1); renderReplay(); });
  $('replay-slider').addEventListener('input', function () { replay.cursor = Number(this.value); renderReplay(); });
  $('replay-table').addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-idx]');
    if (tr) { replay.cursor = Number(tr.dataset.idx) + 1; renderReplay(); }
  });

  /* ================= LEADERBOARD ================= */
  function runLeaderboard() {
    var result = E.runLeaderboard($('league-seed').value.trim() || 'league-1');
    var head = '<thead><tr><th>#</th><th>Bot</th><th>Played</th><th>Wins</th><th>Draws</th>' +
      '<th>Losses</th><th>League points</th><th>Average score</th><th>Score for–against</th></tr></thead>';
    var rows = result.rows.map(function (r, i) {
      var bot = E.getBot(r.botId);
      return '<tr' + (i === 0 ? ' class="rank-1"' : '') + '><td>' + (i + 1) + '</td>' +
        '<td><b>' + esc(E.botLabel(bot)) + '</b> <span class="muted">' + esc(bot.tagline) + '</span></td>' +
        '<td>' + r.played + '</td><td>' + r.wins + '</td><td>' + r.draws + '</td><td>' + r.losses + '</td>' +
        '<td><b>' + r.points + '</b></td><td>' + r.averageScore.toFixed(1) + '</td>' +
        '<td>' + r.scoreFor + '–' + r.scoreAgainst + '</td></tr>';
    }).join('');
    $('league-table').innerHTML = head + '<tbody>' + rows + '</tbody>';
    $('league-bots').innerHTML = E.BOTS.filter(function (b) { return b.reference; }).map(function (b) {
      return '<article><h3>' + esc(E.botLabel(b)) + '</h3><p><b>' + esc(b.tagline) + '.</b> ' +
        esc(b.description) + '</p></article>';
    }).join('');
  }
  $('league-run').addEventListener('click', runLeaderboard);

  /* ================= VERSION COMPARISON ================= */
  function runCompare() {
    var xId = $('compare-x').value, yId = $('compare-y').value;
    var opps = [$('compare-opp1').value, $('compare-opp2').value, $('compare-opp3').value];
    var base = $('compare-seed').value.trim() || 'cmp';
    var count = Number($('compare-count').value);
    var seeds = [];
    for (var i = 1; i <= count; i++) seeds.push(base + '-' + i);
    var result = E.compareVersions(xId, yId, opps, seeds);
    var xName = E.botLabel(E.getBot(xId)), yName = E.botLabel(E.getBot(yId));
    var t = result.totals;
    var diffCls = t.diff > 0 ? 'diff-pos' : (t.diff < 0 ? 'diff-neg' : '');
    $('compare-summary').innerHTML = '<div class="summary-cards">' +
      '<div class="summary-card"><div class="label">' + esc(xName) + ' total</div>' +
        '<div class="value">' + t.xScore + '</div><div class="muted">' + t.xWins + 'W ' + t.xDraws + 'D ' + t.xLosses + 'L</div></div>' +
      '<div class="summary-card"><div class="label">' + esc(yName) + ' total</div>' +
        '<div class="value">' + t.yScore + '</div><div class="muted">' + t.yWins + 'W ' + t.yDraws + 'D ' + t.yLosses + 'L</div></div>' +
      '<div class="summary-card"><div class="label">Difference (Y − X)</div>' +
        '<div class="value ' + diffCls + '">' + (t.diff > 0 ? '+' : '') + t.diff + '</div>' +
        '<div class="muted">over ' + t.duels + ' duels per version · ' +
        (t.diff / t.duels).toFixed(1) + ' per duel</div></div>' +
      '<div class="summary-card"><div class="label">Orders changed</div>' +
        '<div class="value">' + result.changedOrders.length + '</div>' +
        '<div class="muted">of ' + (t.duels * 60) + ' orders played per version</div></div>' +
      '</div>';

    var head = '<thead><tr><th>Opponent</th><th>Seeds</th><th>' + esc(xName) + ' score</th>' +
      '<th>' + esc(yName) + ' score</th><th>Difference (Y − X)</th><th>X wins</th><th>Y wins</th></tr></thead>';
    $('compare-table').innerHTML = head + '<tbody>' + result.perOpponent.map(function (r) {
      return '<tr><td><b>' + esc(E.botLabel(E.getBot(r.opponentId))) + '</b></td>' +
        '<td>' + esc(seeds.join(', ')) + '</td><td>' + r.xScore + '</td><td>' + r.yScore + '</td>' +
        '<td class="' + (r.diff > 0 ? 'diff-pos' : r.diff < 0 ? 'diff-neg' : '') + '">' +
        (r.diff > 0 ? '+' : '') + r.diff + '</td><td>' + r.xWins + ' / ' + seeds.length + '</td>' +
        '<td>' + r.yWins + ' / ' + seeds.length + '</td></tr>';
    }).join('') + '</tbody>';

    var shown = result.changedOrders.slice(0, 200);
    $('compare-changed-count').textContent = result.changedOrders.length +
      ' orders changed outcome or profit between ' + xName + ' and ' + yName +
      (result.changedOrders.length > shown.length ? ' (showing first ' + shown.length + ')' : '') + '.';
    var chead = '<thead><tr><th>Seed</th><th>Opponent</th><th>Leg</th><th>Order</th><th>Size</th>' +
      '<th>Ceiling</th><th>' + esc(xName) + '</th><th>' + esc(yName) + '</th></tr></thead>';
    $('compare-changed').innerHTML = chead + '<tbody>' + shown.map(function (c) {
      function cell(bid, oppBid, outcome, profit) {
        return 'bid ' + (bid === null ? 'pass' : bid) + ' vs opp ' + (oppBid === null ? 'pass' : oppBid) +
          ' → <b>' + outcome + '</b>' + (profit ? ' +' + profit : '');
      }
      return '<tr><td>' + esc(c.seed) + '</td><td>' + esc(E.botLabel(E.getBot(c.opponentId))) + '</td>' +
        '<td>' + c.leg + '</td><td>' + c.orderNumber + '</td><td>' + c.size + '</td><td>' + c.ceiling + '</td>' +
        '<td>' + cell(c.xBid, c.oppBidVsX, c.xOutcome, c.xProfit) + '</td>' +
        '<td>' + cell(c.yBid, c.oppBidVsY, c.yOutcome, c.yProfit) + '</td></tr>';
    }).join('') + '</tbody>';
  }
  $('compare-run').addEventListener('click', runCompare);

  /* ================= DEVELOPER ================= */
  $('log-export').addEventListener('click', function () {
    $('log-json').value = JSON.stringify(arena.log, null, 2);
    $('log-status').textContent = 'Exported Arena duel: seed ' + arena.log.seed +
      ' · log #' + E.shortHash(arena.log) + ' (' + $('log-json').value.length + ' characters).';
  });
  $('log-download').addEventListener('click', function () {
    if (!$('log-json').value) $('log-export').click();
    var blob = new Blob([$('log-json').value], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'botarena-duel-' + arena.log.seed + '-' + E.shortHash(arena.log) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });
  $('log-file').addEventListener('change', function () {
    var file = this.files[0];
    if (!file) return;
    file.text().then(function (text) {
      $('log-json').value = text;
      $('log-status').textContent = 'Loaded ' + file.name + ' — now press "Import into Replay".';
    });
  });
  $('log-import').addEventListener('click', function () {
    var log;
    try { log = JSON.parse($('log-json').value); }
    catch (e) { $('log-status').textContent = 'Import failed: not valid JSON (' + e.message + ').'; return; }
    var check = E.validateLog(log);
    if (!check.ok) {
      $('log-status').textContent = 'Import failed: ' + check.errors.join(' ');
      return;
    }
    loadReplay(log, 0);
    showScreen('replay');
    history.replaceState(null, '', '#replay');
    $('log-status').textContent = 'Imported seed ' + log.seed + ' · log #' + E.shortHash(log) +
      (check.hashOk === true ? ' · hash verified ✓'
        : check.hashOk === false ? ' · WARNING: hash does not match the log contents'
        : ' · no hash in log to verify');
  });

  var customCount = 0;
  $('custom-add').addEventListener('click', function () {
    var name = $('custom-name').value.trim() || 'MyBot';
    var fn;
    try {
      fn = new Function('state', '"use strict";\n' + $('custom-code').value);
      var probe = fn({ orderIndex: 0, orderNumber: 1, ordersTotal: 30, ordersLeft: 30,
        size: 2, ceiling: 14, cost: 6, capacityLeft: 24, capacityStart: 24,
        ownScore: 0, leg: 1, seat: 1, random: 0.5, rng: function () { return 0.5; } });
      if (probe !== null && probe !== 'pass' && typeof probe !== 'number') {
        throw new Error('bid(state) must return an integer or null, got ' + typeof probe);
      }
    } catch (e) {
      $('custom-status').textContent = 'Bot not added: ' + e.message;
      return;
    }
    customCount++;
    var id = 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + customCount;
    E.registerBot({ id: id, name: name, version: 'custom',
      tagline: 'Your bot from the Developer page',
      description: 'Added in this browser session from the Developer page.',
      bid: fn });
    fillPickers();
    $('arena-b').value = id;
    newArenaDuel(0);
    $('custom-status').textContent = 'Added "' + name + '" and set it as Bot B in the Arena. ' +
      'Reminder: use state.random / state.rng(), not Math.random(), to stay replayable.';
  });

  /* ---------- init (with deep links, e.g. #replay?seed=arena-1&a=taktik&b=konter&step=37) ---------- */
  fillPickers();
  $('arena-a').value = 'taktik'; $('arena-b').value = 'konter';
  $('replay-a').value = 'taktik'; $('replay-b').value = 'konter';
  $('compare-x').value = 'taktik-v1'; $('compare-y').value = 'taktik';
  $('compare-opp1').value = 'sprint'; $('compare-opp2').value = 'marge'; $('compare-opp3').value = 'zufall-fix';

  var hash = location.hash.replace(/^#/, '');
  var screen = 'arena', params = new URLSearchParams();
  if (hash) {
    var q = hash.indexOf('?');
    screen = q >= 0 ? hash.slice(0, q) : hash;
    if (q >= 0) params = new URLSearchParams(hash.slice(q + 1));
  }
  function applyParams(prefix) {
    if (params.get('a')) $(prefix + '-a').value = params.get('a');
    if (params.get('b')) $(prefix + '-b').value = params.get('b');
    if (params.get('seed')) $(prefix + '-seed').value = params.get('seed');
  }
  if (screen === 'arena' || screen === 'replay') applyParams(screen);
  if (screen === 'leaderboard' && params.get('seed')) $('league-seed').value = params.get('seed');
  if (screen === 'compare') {
    if (params.get('x')) $('compare-x').value = params.get('x');
    if (params.get('y')) $('compare-y').value = params.get('y');
    if (params.get('seed')) $('compare-seed').value = params.get('seed');
    if (params.get('count')) $('compare-count').value = params.get('count');
  }

  newArenaDuel(screen === 'arena' ? Number(params.get('step') || 0) : 0);
  loadReplay(arena.log, screen === 'replay' ? Number(params.get('step') || 37) : 0);
  if (screen === 'replay' && (params.get('a') || params.get('b') || params.get('seed'))) {
    loadReplay(E.runDuel($('replay-seed').value, $('replay-a').value, $('replay-b').value),
      Number(params.get('step') || 37));
  }
  runLeaderboard();
  runCompare();
  if (['arena', 'replay', 'leaderboard', 'compare', 'developer'].indexOf(screen) >= 0) {
    showScreen(screen);
  }
})();
