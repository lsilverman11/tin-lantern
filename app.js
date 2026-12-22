'use strict';
var VERSION = '0.6.2';
var IDLE_MS = 30 * 60 * 1000;
var db, mem = { cfg: null, base: null, queue: [], me: '', last: null, lastSync: '', device: '', mode: 'one' };
var ui = { screen: 'boot', lq: '', lt: 'a', ls: 'num', q: '', filter: 'all', sort: 'name', personId: '', draft: null, msg: '', lockedAt: 0, unlocked: false };
var S = null, lastTouch = Date.now(), syncing = false, sig = null;
var app = document.getElementById('app');

/* ---------- storage ---------- */
function openDb() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open('tl', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
    r.onsuccess = function () { db = r.result; res(); };
    r.onerror = function () { rej(r.error); };
  });
}
function kvAll() {
  return new Promise(function (res) {
    var out = {}, c = db.transaction('kv').objectStore('kv').openCursor();
    c.onsuccess = function () { var k = c.result; if (k) { out[k.key] = k.value; k.continue(); } else res(out); };
  });
}
function put(k) { try { db.transaction('kv', 'readwrite').objectStore('kv').put(mem[k], k); } catch (e) {} }

/* ---------- helpers ---------- */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function T(k) { return (mem.base && mem.base.ui && mem.base.ui[k]) || k; }
function fmtDay(d) { var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(d || ''); return m ? (+m[2]) + '/' + (+m[3]) + '/' + m[1].slice(2) : (d || ''); }
function rid() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
function rebuild() {
  S = JSON.parse(JSON.stringify(mem.base || { people: {}, holdings: {}, visits: {}, ops: {} }));
  mem.queue.forEach(function (ev) { coreApply(S, ev); });
}
function isAdmin() { return !!(S.ops[mem.me] && S.ops[mem.me].admin === 'yes'); }
function heldBy(pid) { return Object.keys(S.holdings).map(function (k) { return S.holdings[k]; }).filter(function (h) { return h.personId === pid && h.status === 'out'; }); }
function sha(text) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (b) {
    return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  });
}
function checkPin(op, pin) { var o = S.ops[op]; if (!o || !o.hash) return Promise.resolve(false); return sha(o.salt + ':' + pin).then(function (h) { return h === o.hash; }); }
function enqueue(ev) { ev.id = ev.id || rid(); ev.t = new Date().toISOString(); ev.d = localDay(); ev.by = mem.me; mem.queue.push(ev); put('queue'); rebuild(); sync(); return ev; }

/* ---------- sync ---------- */
function sync() {
  if (syncing || !mem.cfg || !navigator.onLine) { pill(); return Promise.resolve(false); }
  syncing = true;
  var sent = mem.queue.slice();
  return fetch(mem.cfg.u, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: mem.cfg.k, action: 'sync', device: mem.device, events: sent }) })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      syncing = false;
      if (!j.ok) throw new Error(j.error || 'refused');
      var ack = {}; (j.acked || []).forEach(function (id) { ack[id] = 1; });
      mem.queue = mem.queue.filter(function (ev) { return !ack[ev.id]; });
      mem.base = j.state; mem.lastSync = j.state.at;
      put('queue'); put('base'); put('lastSync'); rebuild();
      if (ui.screen === 'home' || ui.screen === 'boot' || ui.screen === 'who' || ui.screen === 'settings') { if (!(ui.screen === 'home' && document.activeElement && document.activeElement.id === 'q')) render(); else pill(); } else pill();
      if (mem.queue.length) setTimeout(sync, 500);
      return true;
    })
    .catch(function (e) { syncing = false; ui.syncErr = e.message; pill(); return false; });
}
function pillText() {
  var n = mem.queue.length;
  if (n) return { t: n + ' ' + T('waiting'), warn: true };
  return { t: navigator.onLine ? T('allSent') : T('offline'), warn: !navigator.onLine };
}
function pill() { var p = document.getElementById('pill'); if (p) { var x = pillText(); p.textContent = x.t; p.className = 'pill' + (x.warn ? ' warn' : ''); } }

/* ---------- screens ---------- */
function icon(k) { return (mem.base && mem.base.ui && mem.base.ui.ic && mem.base.ui.ic[k]) || ''; }
function bar(extra) { var x = pillText(); return '<div class="bar" id="bar"><span class="logo">' + icon('logo') + '</span><h1>' + esc(T('title')) + '</h1><span id="pill" class="pill' + (x.warn ? ' warn' : '') + '">' + esc(x.t) + '</span>' + (extra || '') + '</div>'; }
function shortHold(hs, full) {
  var L = mem.base.ui, parts = [], nums = [];
  hs.forEach(function (h) { if (h.kind === 'a') parts.push((h.mode === 'l' ? L.a_l : L.a_r) + ' ' + (h.tag || L.a_none)); });
  hs.forEach(function (h) { if (h.kind === 'b') nums.push(h.num || '?'); });
  if (nums.length) parts.push(L.b + ' ' + nums.join(', '));
  if (hs.some(function (h) { return h.kind === 'c'; })) parts.push(L.c_short);
  return parts.join(' \u00b7 ');
}
function isAudit() { return mem.mode === 'audit'; }
function isOut() { return mem.mode === 'out'; }
function isRet() { return mem.mode === 'ret'; }
function localDay() { var n = new Date(); return n.getFullYear() + '-' + ('0' + (n.getMonth() + 1)).slice(-2) + '-' + ('0' + n.getDate()).slice(-2); }
function yrNow() { return coreYear(localDay()); }
function owes(hs) { var y = String(yrNow()); return hs.filter(function (h) { return h.keepYear !== y; }); }
function oldOnes(hs) { var y = yrNow(); return hs.filter(function (h) { return coreYear(h.outDate) < y; }); }
function priorOnes(pid) { var y = yrNow(); return Object.keys(S.holdings).map(function (k) { return S.holdings[k]; }).filter(function (h) { return h.personId === pid && h.status === 'returned' && h.endYear && !h.reissued && +h.endYear >= y - 1; }); }
function band() {
  if (!isAudit() && !isOut() && !isRet()) return '';
  var all = Object.keys(S.people).map(function (k) { return S.people[k]; }).filter(function (p) { return p.active !== 'no'; }), y = String(yrNow());
  if (isOut()) return '<div class="band out">' + esc(T('outBand')) + ' \u00b7 ' + all.filter(function (p) { return p.outYear === y; }).length + ' ' + esc(T('auOf')) + ' ' + all.length + ' ' + esc(T('outDone')) + '</div>';
  if (isRet()) return '<div class="band ret">' + esc(T('retBand')) + ' \u00b7 ' + all.filter(function (p) { return owes(heldBy(p.id)).length; }).length + ' ' + esc(T('auOf')) + ' ' + all.length + ' ' + esc(T('retOwe')) + '</div>';
  return '<div class="band">' + esc(T('auBand')) + ' \u00b7 ' + all.filter(function (p) { return p.audited; }).length + ' ' + esc(T('auOf')) + ' ' + all.length + ' ' + esc(T('auDone')) + '</div>';
}
/* audit questions: the lists come from the data script */
function qsFor(h) { var Q = mem.base.ui.qs || {}; return (h.kind === 'a' ? (h.mode === 'l' ? Q.a_l : Q.a_r) : Q[h.kind]) || []; }
function qBlock(h, checks, ref) {
  var qs = qsFor(h); checks = checks || {};
  if (!qs.length) return '';
  return '<div class="qs">' + qs.map(function (q) {
    var c = checks[q.k] || {};
    return '<div class="q"><div class="qrow"><span class="grow">' + esc(q.q) + '</span><div class="seg yn"><button class="small' + (c.a === 'y' ? ' on' : '') + '" data-do="qa" data-v="y:' + q.k + ':' + ref + '">' + esc(T('yes')) + '</button><button class="small no' + (c.a === 'n' ? ' on' : '') + '" data-do="qa" data-v="n:' + q.k + ':' + ref + '">' + esc(T('no')) + '</button></div></div>' +
      (c.a === 'n' ? '<input data-qnote="' + q.k + ':' + ref + '" placeholder="' + esc(T('qNote')) + '" value="' + esc(c.note || '') + '" autocomplete="off">' : '') + '</div>';
  }).join('') + '</div>';
}
function qSlot(ref) { var d = ui.draft, k = ref.charAt(0), id = ref.slice(2), o = k === 'o' ? d.out[+id] : d.items[id]; if (!o) return null; o.checks = o.checks || {}; return o.checks; }
function qList(h, checks) { return qsFor(h).filter(function (q) { return checks && checks[q.k] && checks[q.k].a; }).map(function (q) { return { k: q.k, q: q.q, a: checks[q.k].a, note: checks[q.k].a === 'n' ? (checks[q.k].note || '').trim() : '' }; }); }
function problems(h) { return (h.checks || []).filter(function (c) { return c.a === 'n'; }).map(function (c) { return '<div class="prob">' + esc(c.q) + ' <b>' + esc(T('no')) + '</b>' + (c.note ? ': ' + esc(c.note) : '') + '</div>'; }).join(''); }
function newRet() { return { kind: 'return', ans: {}, out: [], in: [], form: '' }; }
function newOut() { return { kind: 'signout', ans: {}, give: {}, out: [], in: [], form: '', mode: 'r' }; }
function newAudit() { return { kind: 'audit', items: {}, out: [], in: [], form: '', mode: 'r', edit: '', em: 'r', tmp: null }; }
function fixed(h, a) { var c = {}, k; for (k in h) c[k] = h[k]; if (a && a.result === 'fix' && a.fix) for (k in a.fix) c[k] = a.fix[k]; return c; }
function readEdit(h, d) {
  var o = {};
  if (h.kind === 'a') { var pl = document.getElementById('e_place'); o.tag = val('e_tag').toUpperCase(); o.sub = val('e_sub'); o.mode = d.em; o.place = pl ? pl.value.trim() : h.place; }
  else if (h.kind === 'b') { o.num = val('e_num'); o.dock = val('e_dock'); o.make = val('e_make'); o.cell = val('e_cell'); }
  return o;
}
function editForm(h, d, full) {
  var c = d.tmp || fixed(h, d.items[h.id]), L = mem.base.ui, f;
  if (h.kind === 'a') f = '<div><label>' + esc(T('f_tag')) + '</label><input id="e_tag" autocomplete="off" autocapitalize="characters" value="' + esc(c.tag) + '"></div><div><label>' + esc(T('f_sub')) + '</label><input id="e_sub" autocomplete="off" value="' + esc(c.sub) + '"></div>' +
    '<div><label>' + esc(T('f_mode')) + '</label><div class="seg"><button class="' + (d.em === 'r' ? 'on' : '') + '" data-do="em" data-v="r">' + esc(T('m_r')) + '</button><button class="' + (d.em === 'l' ? 'on' : '') + '" data-do="em" data-v="l">' + esc(T('m_l')) + '</button></div></div>' +
    (d.em === 'r' || full ? '<div><label>' + esc(T('f_place')) + '</label><input id="e_place" list="roomList" autocomplete="off" value="' + esc(c.place) + '"></div>' : '') + '<datalist id="roomList"></datalist>';
  else f = '<div><label>' + esc(T('f_num')) + '</label><input id="e_num" inputmode="numeric" autocomplete="off" value="' + esc(c.num) + '"></div><div><label>' + esc(T('f_dock')) + '</label><input id="e_dock" inputmode="numeric" autocomplete="off" value="' + esc(c.dock) + '"></div>' +
    '<div><label>' + esc(T('f_make')) + '</label><select id="e_make"><option value=""></option>' + (L.makes || []).map(function (m) { return '<option' + (m === c.make ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') + '</select></div><div><label>' + esc(T('f_cell')) + '</label><input id="e_cell" autocomplete="off" placeholder="' + esc(T('f_cellHint')) + '" value="' + esc(c.cell || '') + '"></div>';
  return '<div class="edit"><div class="grid">' + f + '</div><div class="sub" id="roomHint" style="margin-top:8px"></div><p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="auCancel">' + esc(T('cancel')) + '</button><button class="gold" data-do="auSave">' + esc(T('saveFix')) + '</button></div></div>';
}
function goneForm(h, a) {
  var L = mem.base.ui, w = L.whys || {};
  var people = Object.keys(S.people).map(function (k) { return S.people[k]; }).filter(function (x) { return x.active !== 'no' && x.id !== h.personId; }).sort(function (x, y) { return x.name.toLowerCase() < y.name.toLowerCase() ? -1 : 1; });
  return '<div class="edit"><label>' + esc(T('auWhy')) + '</label><div class="seg">' + Object.keys(w).map(function (k) { return '<button class="small' + (a.reason === k ? ' on' : '') + '" data-do="why" data-v="' + k + ':' + h.id + '">' + esc(w[k]) + '</button>'; }).join('') + '</div>' +
    (a.reason === 'gave' ? '<label>' + esc(T('auWho')) + '</label><select data-to="' + h.id + '"><option value="">' + esc(T('auChoose')) + '</option>' + people.map(function (x) { return '<option value="' + esc(x.id) + '"' + (a.to === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select>' : '') +
    '<label>' + esc(T('auNote')) + '</label><input data-note="' + h.id + '" autocomplete="off" value="' + esc(a.note || '') + '"></div>';
}
function auditReady(d, hs) {
  return hs.every(function (h) { var a = d.items[h.id]; return a && a.result && (a.result !== 'gone' || (a.reason && (a.reason !== 'gave' || a.to))); }) && !d.edit && !d.form;
}
function addArea(d, p, hs, full) {
  var out = d.out.map(function (o, i) { return '<div class="card"><div class="row"><div class="grow">' + itemRow(o, full) + '</div><button class="small" data-do="rm" data-v="' + i + '">' + esc(T('remove')) + '</button></div>' + (d.kind === 'audit' ? qBlock(o, o.checks, 'o:' + i) : '') + '</div>'; }).join('');
  var hasC = hs.some(function (h) { return h.kind === 'c'; }) || d.out.some(function (o) { return o.kind === 'c'; }) || Object.keys(d.give || {}).some(function (g) { return d.give[g] && S.holdings[g] && S.holdings[g].kind === 'c'; }), form = '';
  if (d.form === 'a') form = '<div class="card"><div class="grid"><div><label>' + esc(T('f_tag')) + '</label><input id="f_tag" autocomplete="off" autocapitalize="characters" autofocus></div><div><label>' + esc(T('f_sub')) + '</label><input id="f_sub" autocomplete="off"></div>' +
    '<div><label>' + esc(T('f_mode')) + '</label><div class="seg"><button class="' + (d.mode === 'r' ? 'on' : '') + '" data-do="mode" data-v="r">' + esc(T('m_r')) + '</button><button class="' + (d.mode === 'l' ? 'on' : '') + '" data-do="mode" data-v="l">' + esc(T('m_l')) + '</button></div></div>' +
    (d.mode === 'r' || full ? '<div><label>' + esc(T('f_place')) + '</label><input id="f_place" list="roomList" data-auto="1" autocomplete="off" value="' + esc(d.mode === 'r' ? p.room : '') + '"></div>' : '') + '</div><datalist id="roomList"></datalist><div class="sub" id="roomHint" style="margin-top:8px"></div><p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="form" data-v="">' + esc(T('cancel')) + '</button><button class="gold" data-do="addItem">' + esc(T('add')) + '</button></div></div>';
  if (d.form === 'b') form = '<div class="card"><div class="grid"><div><label>' + esc(T('f_num')) + '</label><input id="f_num" inputmode="numeric" autocomplete="off" autofocus></div><div><label>' + esc(T('f_dock')) + '</label><input id="f_dock" inputmode="numeric" autocomplete="off"></div>' +
    '<div><label>' + esc(T('f_make')) + '</label><select id="f_make"><option value=""></option>' + (mem.base.ui.makes || []).map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('') + '</select></div><div><label>' + esc(T('f_cell')) + '</label><input id="f_cell" autocomplete="off" placeholder="' + esc(T('f_cellHint')) + '"></div></div><p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="form" data-v="">' + esc(T('cancel')) + '</button><button class="gold" data-do="addItem">' + esc(T('add')) + '</button></div></div>';
  return out + form + (d.form ? '' : '<div class="row" style="flex-wrap:wrap"><button data-do="form" data-v="a">' + esc(T('addA')) + '</button><button data-do="form" data-v="b">' + esc(T('addB')) + '</button>' + (hasC ? '' : '<button data-do="addC">' + esc(T('addC')) + '</button>' + (d.kind === 'signout' ? '<button data-do="addHr">' + esc(T('addHr')) + '</button>' : '')) + '</div>');
}
function itemRow(h, full) { return '<div class="item">' + icon(h.kind) + '<span>' + esc(coreLine(h, mem.base.ui, full)) + (h.hr === 'yes' ? ' <span class="sub">(' + esc(T('hrTag')) + ')</span>' : '') + '</span></div>'; }
function render() {
  if (mem.base && mem.base.ui && mem.base.ui.title) document.title = mem.base.ui.title;
  var f = screens[ui.screen] || screens.home;
  app.innerHTML = f();
  if (ui.screen === 'sign') startSig();
  var a = app.querySelector('[autofocus]'); if (a) a.focus();
  if (document.getElementById('e_tag')) roomHelp('e_tag', 'e_place'); else if (document.getElementById('f_tag')) roomHelp('f_tag', 'f_place');
}
function go(screen, more) { if (fresh && screen === 'home') { location.reload(); return; } ui.screen = screen; ui.msg = ''; if (more) for (var k in more) ui[k] = more[k]; render(); }

var screens = {
  setup: function () {
    return '<div class="bar"><h1>Tin Lantern</h1></div><div class="main"><div class="card"><label for="code">Setup code</label><input id="code" autocomplete="off" autofocus>' +
      '<p class="msg">' + esc(ui.msg) + '</p><button class="gold" data-do="connect">Connect</button></div><p class="sub">Version ' + VERSION + '</p></div>';
  },
  who: function () {
    var ops = Object.keys(S.ops);
    return bar() + '<div class="center who"><div class="big">' + esc(T('who')) + '</div><div class="row" style="flex-wrap:wrap;justify-content:center">' +
      ops.map(function (o) { return '<button data-do="pick" data-v="' + esc(o) + '">' + esc(o) + '</button>'; }).join('') + '</div></div>';
  },
  lock: function () {
    return bar() + '<div class="center"><div class="big">' + esc(T('locked')) + '</div><div>' + esc(ui.lockFor || mem.me) + '</div><div style="width:240px"><input id="pin" type="password" inputmode="numeric" autocomplete="off" placeholder="' + esc(T('enterPin')) + '" autofocus></div>' +
      '<p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="who">' + esc(T('switchOp')) + '</button><button class="gold" data-do="unlock">' + esc(T('unlock')) + '</button></div></div>';
  },
  home: function () {
    var q = ui.q.trim().toLowerCase(), full = isAdmin();
    var all = Object.keys(S.people).map(function (k) { return S.people[k]; }).filter(function (p) { return p.active !== 'no'; }).map(function (p) {
      var hs = heldBy(p.id), hay = (p.name + ' ' + p.room + ' ' + p.role + ' ' + hs.map(function (h) { return h.tag + ' ' + h.num + ' ' + (h.make || '') + (full || h.mode !== 'l' ? ' ' + h.place : ''); }).join(' ')).toLowerCase();
      return { p: p, hs: hs, hay: hay, flag: hs.some(function (h) { return h.flag === 'yes'; }), todo: isAudit() ? !p.audited : isOut() ? p.outYear !== String(yrNow()) : isRet() ? owes(hs).length > 0 : hs.some(function (h) { return h.confirmed === 'no'; }), hasB: hs.some(function (h) { return h.kind === 'b'; }) };
    });
    var counts = { all: all.length, todo: all.filter(function (r) { return r.todo; }).length, b: all.filter(function (r) { return r.hasB; }).length, flag: all.filter(function (r) { return r.flag; }).length, done: all.filter(function (r) { return !r.todo; }).length };
    function roomKey(p) { var m = /\d+/.exec(p.room || ''); return m ? ('00000' + m[0]).slice(-5) + p.room : 'zzzz'; }
    var rows = all.filter(function (r) { return (ui.filter === 'all' || (ui.filter === 'todo' && r.todo) || (ui.filter === 'b' && r.hasB) || (ui.filter === 'flag' && r.flag) || (ui.filter === 'done' && !r.todo)) && (!q || q.split(/\s+/).every(function (w) { return r.hay.indexOf(w) >= 0; })); })
      .sort(function (x, y) { var a = (ui.sort === 'room' ? roomKey(x.p) : '') + x.p.name.toLowerCase(), b = (ui.sort === 'room' ? roomKey(y.p) : '') + y.p.name.toLowerCase(); return a < b ? -1 : 1; });
    function chip(k, label) { return '<button class="' + (ui.filter === k ? 'on' : '') + '" data-do="filter" data-v="' + k + '">' + esc(label) + ' \u00b7 ' + counts[k] + '</button>'; }
    var modes = '<div class="seg modes">' + [['one', 'mOne'], ['audit', 'mAudit'], ['out', 'mOut'], ['ret', 'mRet']].map(function (m) { return '<button class="small' + ((mem.mode || 'one') === m[0] ? ' on' : '') + '" data-do="setMode" data-v="' + m[0] + '">' + esc(T(m[1])) + '</button>'; }).join('') + '</div>';
    var flagChip = counts.flag ? chip('flag', T('fFlag')) : '';
    var chips = isAudit() ? chip('todo', T('auTodo')) + chip('done', T('auDid')) + chip('all', T('fAll')) + flagChip : isOut() ? chip('todo', T('outTodo')) + chip('done', T('outDid')) + chip('all', T('fAll')) : isRet() ? chip('todo', T('retTodo')) + chip('done', T('retDid')) + chip('all', T('fAll')) : chip('all', T('fAll')) + chip('todo', T('notConfirmed')) + chip('b', T('fB')) + flagChip;
    return bar(modes + '<button class="small" data-do="lookup">' + esc(T('lookup')) + '</button><button class="small" data-do="settings">' + esc(T('switchOp')) + ' ' + esc(mem.me) + '</button>') + band() + '<div class="main"><div class="row"><div class="search grow"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="q" aria-label="' + esc(T('search')) + '" placeholder="' + esc(T('search')) + '" value="' + esc(ui.q) + '" autocomplete="off"></div>' +
      '<button class="gold" style="min-height:48px" data-do="addPerson">' + esc(T('addPerson')) + '</button></div><div class="filters">' + chips + '<span class="grow"></span><span class="sub">' + esc(T('sortBy')) + '</span><button class="' + (ui.sort === 'name' ? 'on' : '') + '" data-do="sort" data-v="name">' + esc(T('sName')) + '</button><button class="' + (ui.sort === 'room' ? 'on' : '') + '" data-do="sort" data-v="room">' + esc(T('sRoom')) + '</button></div>' +
      '<div class="table"><div class="thead"><div>' + esc(T('name')) + '</div><div>' + esc(T('role')) + '</div><div>' + esc(T('colRoom')) + '</div><div>' + esc(T('colHold')) + '</div><div>' + esc(T('colStatus')) + '</div></div>' + (rows.length ? rows.map(personRow).join('') : '<div class="person"><div class="sub">' + esc(T('noMatch')) + '</div></div>') + '</div></div>';
  },
  lookup: function () {
    var raw = ui.lq.trim(), q = raw.toUpperCase(), L = mem.base.ui, full = isAdmin(), rooms = L.rooms || {}, doors = L.doors || {};
    var out = Object.keys(S.holdings).map(function (k) { return S.holdings[k]; }).filter(function (h) { return h.status === 'out' && S.people[h.personId]; });
    function who(h) { var p = S.people[h.personId]; return '<button class="small" data-do="open" data-v="' + esc(p.id) + '">' + esc(p.name) + (h.kind === 'a' && h.mode === 'l' ? ' (' + esc(T('m_l')) + ')' : '') + (h.sub ? ', ' + esc(T('a_sub')) + ' ' + esc(h.sub) : '') + '</button>'; }
    var body;
    if (ui.lt === 'a') {
      var codes = {}; Object.keys(rooms).concat(Object.keys(doors)).forEach(function (c) { codes[c] = 1; }); out.forEach(function (h) { if (h.kind === 'a' && h.tag) codes[h.tag] = 1; });
      var rows = Object.keys(codes).map(function (c) { var hs = out.filter(function (h) { return h.kind === 'a' && h.tag === c; }); return { c: c, rooms: rooms[c] || [], doors: doors[c] || [], hs: hs, names: hs.map(function (h) { return S.people[h.personId].name.toUpperCase(); }).join(' ') }; });
      var exact = rows.filter(function (r) { return r.c === q; });
      if (q) rows = exact.length ? exact : rows.filter(function (r) { return r.c.indexOf(q) >= 0 || r.rooms.indexOf(raw) >= 0 || r.rooms.indexOf(q) >= 0 || r.names.indexOf(q) >= 0 || r.doors.join(' ').toUpperCase().indexOf(q) >= 0; });
      rows.sort(function (x, y) { var a = /^([A-Z' ]+)(\d*)/.exec(x.c) || [], b = /^([A-Z' ]+)(\d*)/.exec(y.c) || []; return a[1] === b[1] ? (+a[2] || 0) - (+b[2] || 0) : (a[1] < b[1] ? -1 : 1); });
      body = '<div class="table"><div class="thead lu"><div>' + esc(T('luCode')) + '</div><div>' + esc(T('luOpens')) + '</div><div>' + esc(T('luWho')) + '</div></div>' + (rows.length ? rows.map(function (r) {
        var opens = (r.rooms.length ? esc(T('luRooms')) + ' ' + esc(r.rooms.join(', ')) : '') + (r.doors.length ? (r.rooms.length ? '. ' + esc(T('luAlso')) + ': ' : '') + esc(r.doors.join(', ')) : '');
        return '<div class="person lu" style="cursor:default"><div class="n" style="font-size:18px">' + esc(r.c) + '</div><div class="hold">' + (opens || '<span class="chip amber">' + esc(T('luNotOn')) + '</span>') + '</div><div class="row" style="flex-wrap:wrap;gap:6px;padding:8px 0">' + (r.hs.length ? r.hs.map(who).join('') : '<span class="sub">' + esc(T('luNobody')) + '</span>') + '</div></div>';
      }).join('') : '<div class="person"><div class="sub">' + esc(T('luNone')) + '</div></div>') + '</div>';
    } else {
      function age(h) { var m = /(\d{1,2})\s*[\/\-]\s*(\d{4})/.exec(h.cell || '') || /()(\d{4})/.exec(h.cell || ''); return m ? (+m[2]) * 12 + (+m[1] || 1) : 0; }
      var ws = out.filter(function (h) { return h.kind === 'b'; }).filter(function (h) { var p = S.people[h.personId]; return !q || h.num === raw || (!/^\d+$/.test(raw) && ((h.make || '') + ' ' + p.name + ' ' + (h.cell || '')).toUpperCase().indexOf(q) >= 0); });
      ws.sort(function (x, y) { return ui.ls === 'batt' ? age(x) - age(y) || (+x.num || 0) - (+y.num || 0) : (+x.num || 9999) - (+y.num || 9999); });
      body = '<div class="filters"><span class="sub">' + esc(T('sortBy')) + '</span><button class="' + (ui.ls === 'num' ? 'on' : '') + '" data-do="ls" data-v="num">' + esc(T('luSortNum')) + '</button><button class="' + (ui.ls === 'batt' ? 'on' : '') + '" data-do="ls" data-v="batt">' + esc(T('luSortBatt')) + '</button></div>' +
        '<div class="table"><div class="thead lw"><div>' + esc(T('luNum')) + '</div><div>' + esc(T('luHolder')) + '</div><div>' + esc(T('f_make')) + '</div><div>' + esc(T('f_dock')) + '</div><div>' + esc(T('luBatt')) + '</div></div>' + (ws.length ? ws.map(function (h) {
          return '<div class="person lw" data-do="open" data-v="' + esc(h.personId) + '"><div class="n" style="font-size:18px">' + esc(h.num || '?') + '</div><div>' + esc(S.people[h.personId].name) + '</div><div class="rm">' + esc(h.make || T('luUnknown')) + '</div><div class="rm">' + esc(h.dock || '') + '</div><div class="rm">' + esc(h.cell || T('luUnknown')) + (h.flag === 'yes' ? ' <span class="chip amber">' + esc(T('flag')) + '</span>' : '') + '</div></div>';
        }).join('') : '<div class="person"><div class="sub">' + esc(T('luNone')) + '</div></div>') + '</div>';
    }
    return bar('<button class="small" data-do="home">' + esc(T('back')) + '</button>') + band() + '<div class="main"><div class="row"><div class="seg modes"><button class="' + (ui.lt === 'a' ? 'on' : '') + '" data-do="lt" data-v="a">' + esc(T('luKeys')) + '</button><button class="' + (ui.lt === 'b' ? 'on' : '') + '" data-do="lt" data-v="b">' + esc(T('luB')) + '</button></div>' +
      '<div class="search grow"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="lq" aria-label="' + esc(T('luHint')) + '" placeholder="' + esc(T('luHint')) + '" value="' + esc(ui.lq) + '" autocomplete="off" autofocus></div></div><div style="height:14px"></div>' + body + '</div>';
  },
  addPerson: function () {
    return bar() + '<div class="main narrow"><div class="card"><label>' + esc(T('name')) + '</label><input id="pn" autocomplete="off" autofocus><label>' + esc(T('role')) + '</label><input id="pr" autocomplete="off">' +
      '<label>' + esc(T('room')) + '</label><input id="pm" autocomplete="off"><p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="home">' + esc(T('cancel')) + '</button><button class="gold" data-do="savePerson">' + esc(T('save')) + '</button></div></div></div>';
  },
  person: function () {
    var p = S.people[ui.personId], d = ui.draft, hs = heldBy(p.id), full = isAdmin();
    var held = hs.length ? hs.map(function (h) {
      var on = d.in.indexOf(h.id) >= 0;
      return '<div class="card row"><div class="grow">' + itemRow(h, full) + '<div class="sub" style="margin:4px 0 0 34px">' + (h.outDate ? esc(T('since')) + ' ' + esc(fmtDay(h.outDate)) + ' ' : '') +
        (h.confirmed === 'no' ? '<span class="chip amber">' + esc(T('notConfirmed')) + '</span>' : '') + (h.note && full ? '<div style="margin-top:4px">' + esc(h.note) + '</div>' : '') + (h.flag === 'yes' ? '<div style="margin-top:6px"><span class="chip amber">' + esc(T('flag')) + '</span> ' + (full && ui.fixing !== h.id ? '<button class="small" data-do="resolve" data-v="' + h.id + '">' + esc(T('markFixed')) + '</button>' : '') + problems(h) + (full && ui.fixing === h.id ? '<div class="row" style="margin-top:8px"><input id="fixnote" class="grow" autocomplete="off" placeholder="' + esc(T('fixNote')) + '" autofocus><button class="small" data-do="fixCancel">' + esc(T('cancel')) + '</button><button class="small gold" data-do="resolveSave">' + esc(T('save')) + '</button></div>' : '') + '</div>' : '') + '</div></div>' +
        '<div class="seg" style="width:230px"><button class="small' + (on ? '' : ' on') + '" data-do="keep" data-v="' + h.id + '">' + esc(T('keep')) + '</button><button class="small' + (on ? ' on' : '') + '" data-do="ret" data-v="' + h.id + '">' + esc(T('returning')) + '</button></div></div>';
    }).join('') : '<div class="sub">' + esc(T('nothing')) + '</div>';
    var out = d.out.map(function (o, i) { return '<div class="card row"><div class="grow">' + itemRow(o, full) + '</div><button class="small" data-do="rm" data-v="' + i + '">' + esc(T('remove')) + '</button></div>'; }).join('');
    var hasC = hs.some(function (h) { return h.kind === 'c'; }) || d.out.some(function (o) { return o.kind === 'c'; });
    var form = '';
    if (d.form === 'a') form = '<div class="card"><div class="grid"><div><label>' + esc(T('f_tag')) + '</label><input id="f_tag" autocomplete="off" autocapitalize="characters" autofocus></div><div><label>' + esc(T('f_sub')) + '</label><input id="f_sub" autocomplete="off"></div>' +
      '<div><label>' + esc(T('f_mode')) + '</label><div class="seg"><button class="' + (d.mode === 'r' ? 'on' : '') + '" data-do="mode" data-v="r">' + esc(T('m_r')) + '</button><button class="' + (d.mode === 'l' ? 'on' : '') + '" data-do="mode" data-v="l">' + esc(T('m_l')) + '</button></div></div>' +
      (d.mode === 'r' || full ? '<div><label>' + esc(T('f_place')) + '</label><input id="f_place" list="roomList" data-auto="1" autocomplete="off" value="' + esc(d.mode === 'r' ? p.room : '') + '"></div>' : '') + '</div><datalist id="roomList"></datalist><div class="sub" id="roomHint" style="margin-top:8px"></div><p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="form" data-v="">' + esc(T('cancel')) + '</button><button class="gold" data-do="addItem">' + esc(T('add')) + '</button></div></div>';
    if (d.form === 'b') form = '<div class="card"><div class="grid"><div><label>' + esc(T('f_num')) + '</label><input id="f_num" inputmode="numeric" autocomplete="off" autofocus></div><div><label>' + esc(T('f_dock')) + '</label><input id="f_dock" inputmode="numeric" autocomplete="off"></div>' +
      '<div><label>' + esc(T('f_make')) + '</label><select id="f_make"><option value=""></option>' + (mem.base.ui.makes || []).map(function (m) { return '<option>' + esc(m) + '</option>'; }).join('') + '</select></div><div><label>' + esc(T('f_cell')) + '</label><input id="f_cell" autocomplete="off" placeholder="' + esc(T('f_cellHint')) + '"></div></div><p class="msg">' + esc(ui.msg) + '</p><div class="row"><button data-do="form" data-v="">' + esc(T('cancel')) + '</button><button class="gold" data-do="addItem">' + esc(T('add')) + '</button></div></div>';
    var n = d.out.length + d.in.length;
    return bar('<button class="small" data-do="home">' + esc(T('back')) + '</button>') + '<div class="main narrow" style="max-width:900px"><div class="row"><div class="grow"><div class="name">' + esc(p.name) + '</div><div class="sub">' + esc([p.role, p.room || T('noRoom')].filter(Boolean).join(' · ')) + '</div></div></div>' +
      '<h2>' + esc(T('hasNow')) + '</h2>' + held + '<h2>' + esc(T('giving')) + '</h2>' + out + form +
      (d.form ? '' : '<div class="row" style="flex-wrap:wrap"><button data-do="form" data-v="a">' + esc(T('addA')) + '</button><button data-do="form" data-v="b">' + esc(T('addB')) + '</button>' + (hasC ? '' : '<button data-do="addC">' + esc(T('addC')) + '</button>') + '</div>') +
      '</div><div class="foot"><button class="gold" data-do="toSign"' + (n ? '' : ' disabled') + '>' + esc(p.nosig === 'yes' ? T('noSigSave') : T('toSign')) + '</button></div>';
  },
  audit: function () {
    var p = S.people[ui.personId], d = ui.draft, hs = heldBy(p.id), full = isAdmin(), L = mem.base.ui;
    var cards = hs.map(function (h) {
      var a = d.items[h.id] || {}, cur = fixed(h, a), body = '';
      function b(k, label) { return '<button class="small' + ((d.edit === h.id ? k === 'fix' : a.result === k) ? ' on' : '') + '" data-do="au" data-v="' + k + ':' + h.id + '">' + esc(label) + '</button>'; }
      if (d.edit === h.id) body = editForm(h, d, full);
      else if (a.result === 'fix') body = '<div class="sub" style="margin:6px 0 0 34px">' + esc(T('auWas')) + ' ' + esc(coreLine(h, L, full)) + '</div>';
      else if (a.result === 'gone') body = goneForm(h, a);
      if (d.edit !== h.id && (a.result === 'ok' || a.result === 'fix')) body += qBlock(cur, a.checks, 'i:' + h.id);
      return '<div class="card' + (a.result ? ' ans-' + a.result : '') + '"><div class="row" style="flex-wrap:wrap"><div class="grow" style="min-width:260px">' + itemRow(cur, full) + (h.note && full ? '<div class="sub" style="margin:4px 0 0 34px">' + esc(h.note) + '</div>' : '') + '</div><div class="seg">' + b('ok', T('auOk')) + (h.kind === 'c' ? '' : b('fix', T('auFix'))) + b('gone', T('auGone')) + '</div></div>' + body + '</div>';
    }).join('');
    var open = hs.some(function (h) { return !(d.items[h.id] || {}).result; }), ready = auditReady(d, hs);
    return bar('<button class="small" data-do="home">' + esc(T('back')) + '</button>') + band() + '<div class="main narrow" style="max-width:980px"><div class="row"><div class="grow"><div class="name">' + esc(p.name) + '</div><div class="sub">' + esc([p.role, p.room || T('noRoom')].filter(Boolean).join(' \u00b7 ')) + '</div></div>' +
      (open && hs.length > 1 ? '<button data-do="auAll">' + esc(T('auAllOk')) + '</button>' : '') + '</div><h2>' + esc(T('hasNow')) + '</h2>' + (cards || '<div class="sub">' + esc(T('auNone')) + '</div>') + '<h2>' + esc(T('auExtra')) + '</h2>' + addArea(d, p, hs, full) +
      '</div><div class="foot"><span class="sub grow">' + (ready ? '' : esc(T('auAnswer'))) + '</span><button class="gold" data-do="toSign"' + (ready ? '' : ' disabled') + '>' + esc(!sigNeeded(d) ? T('auSave') : p.nosig === 'yes' ? T('noSigSave') : T('toSign')) + '</button></div>';
  },
  ret: function () {
    var p = S.people[ui.personId], d = ui.draft, hs = heldBy(p.id), full = isAdmin(), y = String(yrNow()), L = mem.base.ui, col = { 'in': 'ok', keep: 'fix', lost: 'gone' };
    var cards = hs.map(function (h) {
      var a = d.ans[h.id] || {}, body = '';
      function b(k, label) { return '<button class="small' + (a.r === k ? ' on' : '') + '" data-do="rAns" data-v="' + k + ':' + h.id + '">' + esc(label) + '</button>'; }
      if (a.r === 'keep') body = '<div class="edit"><label>' + esc(T('rWhy')) + '</label><div class="seg">' + (L.keeps || []).map(function (k, i) { return '<button class="small' + (a.reason === k ? ' on' : '') + '" data-do="rWhy" data-v="' + i + ':' + h.id + '">' + esc(k) + '</button>'; }).join('') + '</div><label>' + esc(T('rNote')) + '</label><input data-rnote="' + h.id + '" autocomplete="off" value="' + esc(a.note || '') + '"></div>';
      return '<div class="card' + (a.r ? ' ans-' + col[a.r] : '') + '"><div class="row" style="flex-wrap:wrap"><div class="grow" style="min-width:260px">' + itemRow(h, full) + (h.keepYear === y && !a.r ? '<div class="sub" style="margin:4px 0 0 34px"><span class="chip">' + esc(T('rKeepTag')) + '</span> ' + esc(h.keep) + (h.keepNote ? ': ' + esc(h.keepNote) : '') + '</div>' : '') + '</div><div class="seg">' + b('in', T('rIn')) + b('keep', T('rKeep')) + b('lost', T('rLost')) + '</div></div>' + body + '</div>';
    }).join('');
    var open = hs.filter(function (h) { return !(d.ans[h.id] || {}).r; }).length, ready = retReady(d), sigNeeded = hs.some(function (h) { var r = (d.ans[h.id] || {}).r; return r === 'in' || r === 'lost'; });
    return bar('<button class="small" data-do="home">' + esc(T('back')) + '</button>') + band() + '<div class="main narrow" style="max-width:980px"><div class="row"><div class="grow"><div class="name">' + esc(p.name) + '</div><div class="sub">' + esc([p.role, p.room || T('noRoom')].filter(Boolean).join(' \u00b7 ')) + '</div></div>' +
      (open > 1 ? '<button data-do="rAll">' + esc(T('rAll')) + '</button>' : '') + '</div><h2>' + esc(T('hasNow')) + '</h2>' + (cards ? cards + '<p class="sub">' + esc(T('rHint')) + '</p>' : '<div class="sub">' + esc(T('rNothing')) + '</div>') +
      '</div><div class="foot"><button class="gold" data-do="toSign"' + (ready ? '' : ' disabled') + '>' + esc(!sigNeeded && ready ? T('rSaveKeep') : p.nosig === 'yes' ? T('noSigSave') : T('toSign')) + '</button></div>';
  },
  signout: function () {
    var p = S.people[ui.personId], d = ui.draft, hs = heldBy(p.id), full = isAdmin(), old = oldOnes(hs), cur = hs.filter(function (h) { return old.indexOf(h) < 0; }), prior = priorOnes(p.id), col = { again: 'ok', 'in': 'fix', lost: 'gone' };
    var c1 = old.map(function (h) {
      var a = d.ans[h.id];
      function b(k, label) { return '<button class="small' + (a === k ? ' on' : '') + '" data-do="oAns" data-v="' + k + ':' + h.id + '">' + esc(label) + '</button>'; }
      return '<div class="card' + (a ? ' ans-' + col[a] : '') + '"><div class="row" style="flex-wrap:wrap"><div class="grow" style="min-width:260px">' + itemRow(h, full) + (h.keepYear ? '<div class="sub" style="margin:4px 0 0 34px">' + esc(T('rKept')) + (h.keep ? ': ' + esc(h.keep) : '') + '</div>' : '') + '</div><div class="seg">' + b('again', T('oAgain')) + b('in', T('oIn')) + b('lost', T('oLost')) + '</div></div></div>';
    }).join('');
    var c2 = cur.map(function (h) { return '<div class="card">' + itemRow(h, full) + '</div>'; }).join('');
    var c3 = prior.map(function (h) { var on = !!d.give[h.id]; return '<div class="card' + (on ? ' ans-ok' : '') + '"><div class="row" style="flex-wrap:wrap"><div class="grow" style="min-width:260px">' + itemRow(h, full) + '</div><div class="seg"><button class="small' + (on ? ' on' : '') + '" data-do="oGive" data-v="1:' + h.id + '">' + esc(T('oGive')) + '</button><button class="small' + (on ? '' : ' on') + '" data-do="oGive" data-v="0:' + h.id + '">' + esc(T('oSkip')) + '</button></div></div></div>'; }).join('');
    var ready = outReady(d, old), n = outCount(d);
    return bar('<button class="small" data-do="home">' + esc(T('back')) + '</button>') + band() + '<div class="main narrow" style="max-width:980px"><div class="row"><div class="grow"><div class="name">' + esc(p.name) + '</div><div class="sub">' + esc([p.role, p.room || T('noRoom')].filter(Boolean).join(' \u00b7 ')) + '</div></div></div>' +
      (c1 ? '<h2>' + esc(T('oStill')) + '</h2>' + c1 : '') + (c2 ? '<h2>' + esc(T('oNow')) + '</h2>' + c2 : '') + (c3 ? '<h2>' + esc(T('oPrior')) + '</h2>' + c3 : '') + '<h2>' + esc(T('oNew')) + '</h2>' + addArea(d, p, hs, full) +
      '</div><div class="foot"><span class="sub grow">' + (ready || d.form ? '' : esc(T('oAnswer'))) + '</span><button class="gold" data-do="toSign"' + (ready && (n || p.outYear !== String(yrNow())) ? '' : ' disabled') + '>' + esc(!n ? T('oNone') : p.nosig === 'yes' ? T('noSigSave') : T('toSign')) + '</button></div>';
  },
  sign: function () {
    var p = S.people[ui.personId], d = ui.draft, outs, ins, st, h1 = T('receiving'), h2 = T('returningHead'), more = '', hs = heldBy(p.id);
    function rows(list) { return list.map(function (h) { return itemRow(h, false); }).join(''); }
    function lostBox(list) { return list.length ? '<div class="ins"><h3 class="in">' + esc(T('rLostHead')) + '</h3>' + rows(list) + '</div>' : ''; }
    if (d.kind === 'audit') {
      var w = mem.base.ui.whys || {};
      outs = hs.filter(function (h) { return d.items[h.id].result !== 'gone'; }).map(function (h) { return itemRow(fixed(h, d.items[h.id]), false); }).join('') + d.out.map(function (o) { return itemRow(o, false); }).join('');
      ins = hs.filter(function (h) { return d.items[h.id].result === 'gone'; }).map(function (h) { var a = d.items[h.id]; return '<div class="item">' + icon(h.kind) + '<span>' + esc(coreLine(h, mem.base.ui, false)) + ' <span class="sub">(' + esc(w[a.reason] || '') + (a.reason === 'gave' && S.people[a.to] ? ': ' + esc(S.people[a.to].name) : '') + ')</span></span></div>'; }).join('');
      st = [T('stAu1'), outs ? T('stAu2') : '', hs.some(function (h) { var a = d.items[h.id]; return a.result === 'gone' && a.reason === 'lost'; }) ? T('stAu3') : ''].filter(Boolean).join(' ');
      if (!outs) outs = '<div class="item"><span>' + esc(T('auNothing')) + '</span></div>';
      h1 = T('auHave'); h2 = T('auNot');
    } else if (d.kind === 'return') {
      function pick(r) { return hs.filter(function (h) { return (d.ans[h.id] || {}).r === r; }); }
      var kp = pick('keep'), lo = pick('lost');
      outs = ''; ins = rows(pick('in'));
      if (kp.length) more += '<div><h3>' + esc(T('rKept')) + '</h3>' + kp.map(function (h) { return '<div class="item">' + icon(h.kind) + '<span>' + esc(coreLine(h, mem.base.ui, false)) + ' <span class="sub">(' + esc(d.ans[h.id].reason) + ')</span></span></div>'; }).join('') + '</div>';
      more += lostBox(lo);
      st = [ins ? T('stRet1') : '', kp.length ? T('stRet2') : '', lo.length ? T('stLost') : ''].filter(Boolean).join(' ');
    } else if (d.kind === 'signout') {
      function got(k) { return hs.filter(function (h) { return d.ans[h.id] === k; }); }
      outs = rows(got('again')) + rows(priorOnes(p.id).filter(function (h) { return d.give[h.id]; })) + rows(d.out);
      ins = rows(got('in')); more = lostBox(got('lost'));
      st = (outs && ins ? T('stBoth') : outs ? T('stOut') : ins ? T('stIn') : '') + (got('lost').length ? ' ' + T('stLost') : '');
    } else {
      outs = d.out.map(function (o) { return itemRow(o, false); }).join('');
      ins = d.in.map(function (id) { return itemRow(S.holdings[id], false); }).join('');
      st = outs && ins ? T('stBoth') : outs ? T('stOut') : T('stIn');
    }
    var day = new Date().toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    return '<div class="sign"><div class="top"><div class="who">' + esc(p.name) + '</div><div class="sub" style="font-size:16px">' + esc(day) + '</div></div><div class="lists">' + (outs ? '<div><h3>' + esc(h1) + '</h3>' + outs + '</div>' : '') + (ins ? '<div class="ins"><h3 class="in">' + esc(h2) + '</h3>' + ins + '</div>' : '') + more + '</div>' +
      '<div class="st">' + esc(st) + '</div><div class="sigwrap"><i></i><canvas id="sig"></canvas><span>' + esc(T('signHere')) + '</span></div>' +
      '<div class="btns"><div class="row"><button data-do="backDraft">' + esc(T('back')) + '</button><button data-do="clearSig">' + esc(T('clear')) + '</button></div><button class="gold" id="done" data-do="done" disabled>' + esc(T('done')) + '</button></div></div>';
  },
  thanks: function () {
    return '<div class="bar" id="bar"><h1>' + esc(T('title')) + '</h1></div><div class="center"><div class="big" style="font-size:56px">' + esc(T('thanks')) + '</div></div>';
  },
  after: function () {
    var v = mem.last ? S.visits[mem.last.id] : null, p = v ? S.people[v.personId] : null;
    if (!v) return bar() + '<div class="main"><button data-do="home">' + esc(T('back')) + '</button></div>';
    var w = mem.base.ui.whys || {};
    var lines = v.kind === 'audit' ? Object.keys(v.prev || {}).concat(v.made).map(function (id) { var h = S.holdings[id] || {}, gone = !!w[h.why]; return '<div class="row" style="margin:6px 0"><span class="chip' + (gone ? ' amber' : ' green') + '">' + esc(gone ? w[h.why] : h.why === 'fix' ? T('auFix') : h.why === 'new' ? T('add') : T('auOk')) + '</span>' + itemRow(gone && v.prev[id] ? v.prev[id] : h, isAdmin()) + '</div>' + (gone || h.personId !== v.personId ? '' : problems(h)); }).join('') : Object.keys(v.prev || {}).filter(function (id) { var h = S.holdings[id] || {}, was = v.prev[id]; return v.back.indexOf(id) < 0 && (h.status === 'lost' || (h.keepYear && h.keepYear !== was.keepYear)); }).map(function (id) { var h = S.holdings[id]; return '<div class="row" style="margin:6px 0"><span class="chip' + (h.status === 'lost' ? ' amber' : '') + '">' + esc(h.status === 'lost' ? T('rLost') : T('rKeepTag')) + '</span>' + itemRow(h, isAdmin()) + '</div>'; }).join('') + v.made.concat(v.back).map(function (id) { return '<div class="row" style="margin:6px 0"><span class="chip' + (v.made.indexOf(id) >= 0 ? ' green' : ' amber') + '">' + (v.made.indexOf(id) >= 0 ? esc(T('receiving')) : esc(T('returningHead'))) + '</span>' + itemRow(S.holdings[id], isAdmin()) + '</div>'; }).join('');
    return bar() + '<div class="main narrow"><div class="card"><div class="name" style="font-size:24px;margin-bottom:8px">' + esc(v.voided ? T('voided') : v.kind === 'audit' ? T('auSaved') : T('saved')) + ': ' + esc(p ? p.name : '') + '</div>' + lines +
      (v.voided ? '' : (ui.voiding ? '<label>' + esc(T('voidWho')) + '</label><div style="max-width:240px"><input id="pin" type="password" inputmode="numeric" autocomplete="off" autofocus></div>' : '')) + '<p class="msg">' + esc(ui.msg) + '</p>' +
      '<div class="row"><button class="gold" data-do="home">' + esc(T('back')) + '</button>' + (v.voided ? '' : '<button class="danger" data-do="void">' + esc(T('voidIt')) + '</button>') + '</div></div></div>';
  },
  settings: function () {
    var me = S.ops[mem.me] || {};
    return bar('<button class="small" data-do="home">' + esc(T('back')) + '</button>') + '<div class="main narrow"><h2>' + esc(T('switchOp')) + ': ' + esc(mem.me) + '</h2><div class="row"><button data-do="who">' + esc(T('switchOp')) + '</button></div>' +
      '<h2>' + esc(T('setPin')) + '</h2><div class="card"><label>' + (me.hash ? esc(T('enterPin')) : '') + '</label>' + (me.hash ? '<div style="max-width:240px"><input id="oldpin" type="password" inputmode="numeric" autocomplete="off"></div>' : '') +
      '<label>' + esc(T('newPin')) + '</label><div style="max-width:240px"><input id="newpin" type="password" inputmode="numeric" autocomplete="off"></div><p class="msg">' + esc(ui.msg) + '</p><button data-do="setPin">' + esc(T('setPin')) + '</button></div>' +
      '<h2>' + esc(T('lastSync')) + '</h2><div class="card row"><div class="grow">' + esc(mem.lastSync ? new Date(mem.lastSync).toLocaleString() : T('never')) + '<div class="sub">' + mem.queue.length + ' ' + esc(T('waiting')) + (ui.syncErr && mem.queue.length ? ' (' + esc(ui.syncErr) + ')' : '') + '</div></div><button data-do="syncNow">' + esc(T('syncNow')) + '</button></div>' +
      (mem.last ? '<h2>' + esc(T('lastVisit')) + '</h2><div class="row"><button data-do="after">' + esc((S.people[(S.visits[mem.last.id] || {}).personId] || {}).name || '') + '</button></div>' : '') +
      '<p class="sub" style="margin-top:26px">' + esc(T('version')) + ' ' + VERSION + '</p></div>';
  }
};
function personRow(r) {
  var p = r.p;
  return '<div class="person" data-do="open" data-v="' + esc(p.id) + '"><div class="n">' + esc(p.name) + '</div><div class="ro">' + esc(p.role) + '</div><div class="rm">' + esc(p.room || T('noRoom')) + '</div><div class="hold">' + esc(shortHold(r.hs)) + '</div><div class="st">' +
    (r.flag && !isOut() && !isRet() ? '<span class="chip amber">' + esc(T('flag')) + '</span> ' : '') +
    (isAudit() ? (p.audited ? '<span class="chip green">' + esc(T('auDid')) + ' ' + esc(fmtDay(p.audited)) + '</span>' : '<span class="chip amber">' + esc(T('auTodo')) + '</span>')
      : isOut() ? (r.todo ? '<span class="chip amber">' + esc(T('outTodo')) + '</span>' : '<span class="chip green">' + esc(T('outDid')) + '</span>')
      : isRet() ? (r.todo ? '<span class="chip amber">' + esc(T('retTodo')) + ' \u00b7 ' + owes(r.hs).length + '</span>' : r.hs.length ? '<span class="chip green">' + esc(T('rKeepTag')) + '</span>' : '<span class="chip green">' + esc(T('retDid')) + '</span>')
      : (r.todo ? '<span class="chip amber">' + esc(T('notConfirmed')) + '</span>' : r.hs.length ? '<span class="chip green">' + esc(T('confirmed')) + '</span>' : '')) + '</div></div>';
}

/* ---------- signature ---------- */
function startSig() {
  var c = document.getElementById('sig'), r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  var x = c.getContext('2d'); x.scale(dpr, dpr); x.lineWidth = 2.6; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#111';
  sig = { c: c, x: x, ink: 0, down: false };
  function pt(e) { var b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
  c.onpointerdown = function (e) { e.preventDefault(); c.setPointerCapture(e.pointerId); sig.down = true; var p = pt(e); x.beginPath(); x.moveTo(p[0], p[1]); sig.lp = p; };
  c.onpointermove = function (e) { if (!sig.down) return; var p = pt(e); x.lineTo(p[0], p[1]); x.stroke(); sig.ink += Math.abs(p[0] - sig.lp[0]) + Math.abs(p[1] - sig.lp[1]); sig.lp = p; if (sig.ink > 60) document.getElementById('done').disabled = false; };
  c.onpointerup = c.onpointercancel = function () { sig.down = false; };
}
function sigPng() {
  var c = sig.c, w = Math.min(c.width, 900), h = Math.round(c.height * w / c.width), o = document.createElement('canvas');
  o.width = w; o.height = h; var x = o.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(c, 0, 0, w, h);
  return o.toDataURL('image/png');
}

/* ---------- actions ---------- */
function newDraft() { return { out: [], in: [], form: '', mode: 'r' }; }
function val(id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; }
function retReady(d) { var ks = Object.keys(d.ans).filter(function (k) { return d.ans[k].r; }); return ks.length > 0 && ks.every(function (k) { return d.ans[k].r !== 'keep' || d.ans[k].reason; }); }
function outReady(d, old) { return !d.form && old.every(function (h) { return d.ans[h.id]; }); }
function outCount(d) { return d.out.length + Object.keys(d.ans).length + Object.keys(d.give).filter(function (k) { return d.give[k]; }).length; }
function sigNeeded(d) {
  if (d.kind === 'return') return Object.keys(d.ans).some(function (k) { return d.ans[k].r === 'in' || d.ans[k].r === 'lost'; });
  if (d.kind === 'signout') return outCount(d) > 0;
  if (d.kind === 'audit') return d.out.length > 0 || Object.keys(d.items).some(function (k) { var r = d.items[k].result; return r === 'fix' || r === 'gone'; });
  return true;
}
function finishVisit(png) {
  var d = ui.draft, p = S.people[ui.personId], hs = heldBy(p.id), ev, sg = { sig: png || '', nosig: png ? '' : 'yes' };
  function ids(f) { return hs.filter(f).map(function (h) { return h.id; }); }
  if (d.kind === 'audit') ev = { type: 'audit', personId: p.id, items: hs.map(function (h) { var a = d.items[h.id]; return { id: h.id, result: a.result, fix: a.fix || null, reason: a.reason || '', to: a.to || '', note: a.note || '', checks: a.result === 'gone' ? null : qList(fixed(h, a), a.checks) }; }),
    out: d.out.map(function (o) { var c = JSON.parse(JSON.stringify(o)); c.checks = qList(o, o.checks); return c; }) };
  else if (d.kind === 'return') ev = { type: 'visit', kind: 'return', personId: p.id, out: [], 'in': ids(function (h) { return (d.ans[h.id] || {}).r === 'in'; }), lost: ids(function (h) { return (d.ans[h.id] || {}).r === 'lost'; }),
    keep: hs.filter(function (h) { return (d.ans[h.id] || {}).r === 'keep'; }).map(function (h) { return { id: h.id, reason: d.ans[h.id].reason, note: (d.ans[h.id].note || '').trim() }; }) };
  else if (d.kind === 'signout') ev = { type: 'visit', kind: 'signout', personId: p.id, 'in': ids(function (h) { return d.ans[h.id] === 'in'; }), lost: ids(function (h) { return d.ans[h.id] === 'lost'; }), resign: ids(function (h) { return d.ans[h.id] === 'again'; }),
    out: priorOnes(p.id).filter(function (h) { return d.give[h.id]; }).map(function (h) { return { kind: h.kind, tag: h.tag, sub: h.sub, mode: h.mode, place: h.place, num: h.num, dock: h.dock, make: h.make, cell: h.cell, src: h.id }; }).concat(d.out) };
  else ev = { type: 'visit', personId: p.id, out: d.out, 'in': d.in };
  ev.sig = sg.sig; ev.nosig = sg.nosig;
  ev = enqueue(ev);
  mem.last = { id: ev.id, by: mem.me }; put('last');
  ui.draft = null; ui.voiding = false;
  if (!png && d.kind === 'audit') { ui.q = ''; go('home'); } else go(png ? 'thanks' : 'after');
}
var actions = {
  connect: function () {
    var raw = val('code'), cfg;
    try { cfg = JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))); if (!cfg.u || !cfg.k) throw 0; } catch (e) { ui.msg = 'That code is not complete. Copy the whole cell and try again.'; return render(); }
    mem.cfg = cfg; ui.msg = 'Connecting...'; render();
    sync().then(function (ok) { if (ok) { put('cfg'); go('who'); } else { mem.cfg = null; ui.msg = 'Could not connect. Check the internet connection and the code.'; render(); } });
  },
  pick: function (v) { if (S.ops[v] && S.ops[v].hash) { ui.lockFor = v; go('lock'); } else { mem.me = v; put('me'); go('home'); } },
  who: function () { go('who'); },
  unlock: function () { var op = ui.lockFor || mem.me; checkPin(op, val('pin')).then(function (ok) { if (ok) { mem.me = op; put('me'); ui.lockFor = ''; lastTouch = Date.now(); mem.touch = lastTouch; put('touch'); go('home'); } else { ui.msg = T('wrongPin'); render(); } }); },
  home: function () { ui.draft = null; go('home'); },
  filter: function (v) { ui.filter = v; render(); },
  settings: function () { go('settings'); },
  lookup: function () { go('lookup'); },
  lt: function (v) { ui.lt = v; render(); },
  ls: function (v) { ui.ls = v; render(); },
  after: function () { ui.voiding = false; go('after'); },
  addPerson: function () { go('addPerson'); },
  savePerson: function () {
    var name = val('pn'); if (!name) { ui.msg = T('name') + '?'; return render(); }
    var id = 'p-' + rid(); enqueue({ type: 'person', person: { id: id, name: name, role: val('pr'), room: val('pm'), active: 'yes' } });
    ui.q = ''; go('person', { personId: id, draft: newDraft() });
  },
  open: function (v) { ui.fixing = ''; if (isAudit()) go('audit', { personId: v, draft: newAudit() }); else if (isOut()) go('signout', { personId: v, draft: newOut() }); else if (isRet()) go('ret', { personId: v, draft: newRet() }); else go('person', { personId: v, draft: newDraft() }); },
  setMode: function (v) { mem.mode = v; put('mode'); ui.filter = v === 'one' ? 'all' : 'todo'; render(); },
  backDraft: function () { var k = ui.draft.kind; go(k === 'audit' ? 'audit' : k === 'return' ? 'ret' : k === 'signout' ? 'signout' : 'person'); },
  qa: function (v) { var a = v.charAt(0), rest = v.slice(2), k = rest.split(':')[0], c = qSlot(rest.slice(k.length + 1)); if (!c) return; if (c[k] && c[k].a === a) delete c[k]; else c[k] = { a: a, note: (c[k] || {}).note || '' }; render(); if (a === 'n' && c[k]) { var box = app.querySelector('[data-qnote="' + rest + '"]'); if (box) box.focus(); } },
  rAns: function (v) { var k = v.split(':')[0], id = v.slice(k.length + 1), d = ui.draft, a = d.ans[id] || {}; if (a.r === k) delete d.ans[id]; else d.ans[id] = { r: k, reason: a.reason || '', note: a.note || '' }; render(); },
  rWhy: function (v) { var i = v.split(':')[0], id = v.slice(i.length + 1), a = ui.draft.ans[id]; if (a) a.reason = (mem.base.ui.keeps || [])[+i] || ''; render(); },
  rAll: function () { var d = ui.draft; heldBy(ui.personId).forEach(function (h) { if (!(d.ans[h.id] || {}).r) d.ans[h.id] = { r: 'in', reason: '', note: '' }; }); render(); },
  oAns: function (v) { var k = v.split(':')[0], id = v.slice(k.length + 1), d = ui.draft; if (d.ans[id] === k) delete d.ans[id]; else d.ans[id] = k; render(); },
  oGive: function (v) { ui.draft.give[v.slice(2)] = v.charAt(0) === '1'; render(); },
  addHr: function () { ui.draft.out.push({ kind: 'c', hr: 'yes' }); render(); },
  resolve: function (v) { if (!isAdmin()) return; ui.fixing = v; render(); },
  fixCancel: function () { ui.fixing = ''; render(); },
  resolveSave: function () { if (!isAdmin() || !ui.fixing) return; enqueue({ type: 'resolve', holdingId: ui.fixing, personId: ui.personId, note: val('fixnote') }); ui.fixing = ''; render(); },
  sort: function (v) { ui.sort = v; render(); },
  auBack: function () { go('audit'); },
  au: function (v) {
    var k = v.split(':')[0], id = v.slice(k.length + 1), d = ui.draft, h = S.holdings[id];
    ui.msg = ''; d.tmp = null;
    if (k === 'ok') { d.items[id] = { result: 'ok', checks: (d.items[id] || {}).checks }; d.edit = ''; }
    else if (k === 'gone') { if ((d.items[id] || {}).result !== 'gone') d.items[id] = { result: 'gone', reason: '', to: '', note: '' }; d.edit = ''; }
    else { d.edit = id; d.em = fixed(h, d.items[id]).mode || 'r'; }
    render();
  },
  em: function (v) { var d = ui.draft, h = S.holdings[d.edit]; d.tmp = readEdit(h, d); d.em = v; d.tmp.mode = v; render(); },
  auCancel: function () { ui.draft.edit = ''; ui.draft.tmp = null; ui.msg = ''; render(); },
  auSave: function () {
    var d = ui.draft, h = S.holdings[d.edit], f = readEdit(h, d);
    if (h.kind === 'a' && !f.tag) { ui.msg = T('f_tag') + '?'; d.tmp = f; return render(); }
    if (h.kind === 'b' && !f.num) { ui.msg = T('f_num') + '?'; d.tmp = f; return render(); }
    d.items[h.id] = { result: 'fix', fix: f, checks: (d.items[h.id] || {}).checks }; d.edit = ''; d.tmp = null; ui.msg = ''; render();
  },
  why: function (v) { var k = v.split(':')[0], id = v.slice(k.length + 1), a = ui.draft.items[id]; if (a) { a.reason = k; if (k !== 'gave') a.to = ''; } render(); },
  auAll: function () { var d = ui.draft; heldBy(ui.personId).forEach(function (h) { if (!(d.items[h.id] || {}).result) d.items[h.id] = { result: 'ok', checks: (d.items[h.id] || {}).checks }; }); render(); },
  person: function () { go('person'); },
  keep: function (v) { var d = ui.draft, i = d.in.indexOf(v); if (i >= 0) d.in.splice(i, 1); render(); },
  ret: function (v) { var d = ui.draft; if (d.in.indexOf(v) < 0) d.in.push(v); render(); },
  rm: function (v) { ui.draft.out.splice(+v, 1); render(); },
  form: function (v) { ui.draft.form = v; ui.draft.mode = 'r'; ui.msg = ''; render(); },
  mode: function (v) { var keep = { tag: val('f_tag'), sub: val('f_sub') }; ui.draft.mode = v; render(); document.getElementById('f_tag').value = keep.tag; document.getElementById('f_sub').value = keep.sub; },
  addC: function () { ui.draft.out.push({ kind: 'c' }); render(); },
  addItem: function () {
    var d = ui.draft;
    if (d.form === 'a') { var tag = val('f_tag').toUpperCase(); if (!tag) { ui.msg = T('f_tag') + '?'; return render(); } d.out.push({ kind: 'a', tag: tag, sub: val('f_sub'), mode: d.mode, place: val('f_place') }); }
    else { var num = val('f_num'); if (!num) { ui.msg = T('f_num') + '?'; return render(); } d.out.push({ kind: 'b', num: num, dock: val('f_dock'), make: val('f_make'), cell: val('f_cell') }); }
    d.form = ''; ui.msg = ''; render();
  },
  toSign: function () {
    var d = ui.draft, hs = heldBy(ui.personId);
    if (d.kind === 'audit' && !auditReady(d, hs)) return;
    if (d.kind === 'return' && !retReady(d)) return;
    if (d.kind === 'signout' && !outReady(d, oldOnes(hs))) return;
    if (S.people[ui.personId].nosig === 'yes' || !sigNeeded(d)) finishVisit(''); else go('sign');
  },
  clearSig: function () { sig.x.clearRect(0, 0, sig.c.width, sig.c.height); sig.ink = 0; document.getElementById('done').disabled = true; },
  done: function () { if (sig.ink > 60) finishVisit(sigPng()); },
  'void': function () {
    var v = S.visits[mem.last.id];
    if (!ui.voiding) { if (!(S.ops[mem.me] || {}).hash) { ui.msg = T('voidNeedsPin'); return render(); } if (!isAdmin() && v.by !== mem.me) { ui.msg = T('onlyOwn'); return render(); } ui.voiding = true; ui.msg = ''; return render(); }
    checkPin(mem.me, val('pin')).then(function (ok) { if (!ok) { ui.msg = T('wrongPin'); return render(); } enqueue({ type: 'void', visitId: v.id }); ui.voiding = false; ui.msg = ''; render(); });
  },
  setPin: function () {
    var me = S.ops[mem.me] || {}, np = val('newpin');
    if (!/^\d{4,8}$/.test(np)) { ui.msg = T('newPin'); return render(); }
    (me.hash ? checkPin(mem.me, val('oldpin')) : Promise.resolve(true)).then(function (ok) {
      if (!ok) { ui.msg = T('wrongPin'); return render(); }
      var salt = rid(); sha(salt + ':' + np).then(function (h) { enqueue({ type: 'pin', op: mem.me, salt: salt, hash: h }); ui.msg = T('pinSaved'); render(); });
    });
  },
  syncNow: function () { sync().then(render); }
};
app.addEventListener('click', function (e) {
  var el = e.target.closest('[data-do]'); if (!el || el.disabled) return;
  var f = actions[el.getAttribute('data-do')]; if (f) f(el.getAttribute('data-v'));
});
function roomHelp(tagId, placeId) {
  var t = document.getElementById(tagId), pl = document.getElementById(placeId), hint = document.getElementById('roomHint');
  if (!t) return;
  var code = t.value.trim().toUpperCase(), map = (mem.base.ui.rooms || {}), rooms = map[code] || [];
  if (hint) hint.textContent = !code ? '' : rooms.length ? T('roomHint') + ' ' + rooms.join(', ') + '.' : (/^[A-Z]+\d+$/.test(code) ? T('roomNone') : '');
  if (!pl) return;
  var dl = document.getElementById('roomList'); if (dl) dl.innerHTML = rooms.map(function (r) { return '<option value="' + esc(r) + '">'; }).join('');
  if (pl.value && pl.getAttribute('data-auto') !== '1') return;
  var mine = (S.people[ui.personId] || {}).room;
  var pick = rooms.length === 1 ? rooms[0] : rooms.indexOf(mine) >= 0 ? mine : '';
  if (rooms.length) { pl.value = pick; pl.setAttribute('data-auto', '1'); pl.placeholder = rooms.length > 1 ? rooms.join(' / ') : ''; }
  else if (code) { pl.value = ''; pl.placeholder = ''; pl.setAttribute('data-auto', '1'); }
}
app.addEventListener('input', function (e) {
  if (e.target.id === 'f_tag') roomHelp('f_tag', 'f_place');
  if (e.target.id === 'e_tag') roomHelp('e_tag', 'e_place');
  if (e.target.id === 'f_place' || e.target.id === 'e_place') e.target.removeAttribute('data-auto');
  var qn = e.target.getAttribute && e.target.getAttribute('data-qnote');
  if (qn && ui.draft) { var qk = qn.split(':')[0], qc = qSlot(qn.slice(qk.length + 1)); if (qc && qc[qk]) qc[qk].note = e.target.value; return; }
  var rn = e.target.getAttribute && e.target.getAttribute('data-rnote');
  if (rn && ui.draft && ui.draft.ans && ui.draft.ans[rn]) { ui.draft.ans[rn].note = e.target.value; return; }
  var nid = e.target.getAttribute && e.target.getAttribute('data-note');
  if (nid && ui.draft && ui.draft.items && ui.draft.items[nid]) { ui.draft.items[nid].note = e.target.value; return; }
  if (e.target.id === 'lq') { ui.lq = e.target.value; var lp = e.target.selectionStart; render(); var lq = document.getElementById('lq'); lq.focus(); lq.setSelectionRange(lp, lp); return; }
  if (e.target.id === 'q') { ui.q = e.target.value; var pos = e.target.selectionStart; render(); var q = document.getElementById('q'); q.focus(); q.setSelectionRange(pos, pos); }
});
app.addEventListener('change', function (e) {
  var tid = e.target.getAttribute && e.target.getAttribute('data-to');
  if (tid && ui.draft && ui.draft.items && ui.draft.items[tid]) { ui.draft.items[tid].to = e.target.value; render(); }
});
app.addEventListener('keydown', function (e) {
  if (e.key !== 'Enter') return;
  var map = { fixnote: 'resolveSave', code: 'connect', pin: ui.screen === 'lock' ? 'unlock' : 'void', f_tag: 'addItem', f_sub: 'addItem', f_place: 'addItem', f_num: 'addItem', f_dock: 'addItem', pm: 'savePerson' };
  var a = map[e.target.id]; if (a) actions[a]();
});
/* double tap on the title bar of the thank-you screen returns to the operator */
var lastTap = 0;
app.addEventListener('pointerup', function (e) {
  if (ui.screen !== 'thanks' || !e.target.closest('#bar')) return;
  var now = Date.now(); if (now - lastTap < 450) { lastTap = 0; lastTouch = now; go('after'); } else lastTap = now;
});
/* remember when the app was last used, so a reload inside the idle window does not ask for the PIN again */
function touched() {
  lastTouch = Date.now();
  if (['lock', 'who', 'setup', 'boot'].indexOf(ui.screen) < 0 && lastTouch - (mem.touch || 0) > 10000) { mem.touch = lastTouch; put('touch'); }
}
/* the browser's Back button acts like the app's Back and never leaves the app */
var armed = false;
function arm() { if (!armed) { try { history.pushState({ tl: 1 }, ''); armed = true; } catch (e) {} } }
function appBack() {
  var d = ui.draft, sc = ui.screen;
  if (['sign', 'thanks', 'home', 'who', 'lock', 'setup', 'boot'].indexOf(sc) >= 0) return;
  if (d && d.edit) return actions.auCancel();
  if (d && d.form) return actions.form('');
  if (ui.fixing) return actions.fixCancel();
  actions.home();
}
addEventListener('popstate', function () { armed = false; appBack(); });
['pointerdown', 'keydown'].forEach(function (n) { addEventListener(n, function () { touched(); arm(); }, true); });
setInterval(function () {
  if (!mem.cfg) return;
  if (mem.me && S.ops[mem.me] && S.ops[mem.me].hash && ['lock', 'who', 'sign', 'setup'].indexOf(ui.screen) < 0 && Date.now() - lastTouch > IDLE_MS) { ui.lockFor = mem.me; ui.draft = null; mem.touch = 0; put('touch'); go('lock'); }
  if (mem.queue.length || Date.now() - (Date.parse(mem.lastSync) || 0) > 5 * 60 * 1000) sync();
}, 15000);
addEventListener('online', function () { pill(); sync(); });
addEventListener('offline', pill);

/* ---------- start ---------- */
openDb().then(kvAll).then(function (all) {
  for (var k in all) mem[k] = all[k];
  if (!mem.device) { mem.device = 'd-' + rid(); put('device'); }
  rebuild();
  if (!mem.cfg || !mem.base) go('setup');
  else if (!mem.me || !S.ops[mem.me]) go('who');
  else if (S.ops[mem.me].hash && !(Date.now() - (mem.touch || 0) < IDLE_MS)) { ui.lockFor = mem.me; go('lock'); }
  else go('home');
  sync();
});
/* pick up new versions by itself: reload when a new version has taken over, but never in the middle of a visit */
var fresh = false;
function safeToReload() { return ['home', 'who', 'lock', 'setup', 'settings', 'lookup'].indexOf(ui.screen) >= 0; }
if ('serviceWorker' in navigator) {
  var hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', function () { if (!hadController) { hadController = true; return; } fresh = true; if (safeToReload()) location.reload(); });
  navigator.serviceWorker.register('sw.js').then(function (reg) { setInterval(function () { if (navigator.onLine) reg.update().catch(function () {}); }, 10 * 60 * 1000); }).catch(function () {});
}
