// Shared rules: the same text runs in the page and in the data script.
function coreDay(t) { return String(t || '').slice(0, 10); }
function coreApply(S, ev) {
  if (!ev || !ev.type) return;
  var i;
  if (ev.type === 'visit') {
    var made = [], back = [], outs = ev.out || [], ins = ev.in || [];
    for (i = 0; i < outs.length; i++) {
      var o = outs[i], id = ev.id + '-' + i;
      S.holdings[id] = { id: id, personId: ev.personId, kind: o.kind, tag: o.tag || '', sub: o.sub || '', mode: o.mode || '',
        place: o.place || '', num: o.num || '', dock: o.dock || '', make: o.make || '', cell: o.cell || '', status: 'out',
        outDate: coreDay(ev.t), inDate: '', confirmed: 'signed', outVisit: ev.id, inVisit: '', note: o.note || '' };
      made.push(id);
    }
    for (i = 0; i < ins.length; i++) {
      var h = S.holdings[ins[i]];
      if (h && h.status === 'out') { h.status = 'returned'; h.inDate = coreDay(ev.t); h.inVisit = ev.id; back.push(h.id); }
    }
    S.visits[ev.id] = { id: ev.id, t: ev.t, by: ev.by, personId: ev.personId, made: made, back: back, voided: '', voidedBy: '', voidedAt: '' };
  } else if (ev.type === 'audit') {
    var prev = {}, got = [], day = coreDay(ev.t), who = S.people[ev.personId];
    (ev.items || []).forEach(function (it) {
      var h = S.holdings[it.id];
      if (!h || h.status !== 'out' || h.personId !== ev.personId) return;
      prev[h.id] = JSON.parse(JSON.stringify(h));
      h.auditDate = day; h.auditVisit = ev.id;
      if (it.result === 'gone') {
        h.why = it.reason || 'lost';
        h.status = h.why === 'lost' ? 'lost' : h.why === 'wrong' ? 'wrong' : 'returned';
        h.inDate = day; h.inVisit = ev.id;
        if (it.note) h.note = (h.note ? h.note + ' ' : '') + it.note;
        if (h.why === 'gave' && it.to && S.people[it.to]) {
          var nid = ev.id + '-g' + got.length, c = JSON.parse(JSON.stringify(prev[h.id]));
          c.id = nid; c.personId = it.to; c.confirmed = 'no'; c.outVisit = ev.id; c.outDate = day; c.auditDate = ''; c.auditVisit = ''; c.why = ''; c.from = ev.personId;
          S.holdings[nid] = c; got.push(nid);
        }
      } else {
        if (it.result === 'fix' && it.fix) { for (var f in it.fix) h[f] = it.fix[f]; h.why = 'fix'; } else h.why = 'ok';
        h.confirmed = 'audited';
      }
    });
    (ev.out || []).forEach(function (o, n) {
      var xid = ev.id + '-' + n;
      S.holdings[xid] = { id: xid, personId: ev.personId, kind: o.kind, tag: o.tag || '', sub: o.sub || '', mode: o.mode || '', place: o.place || '', num: o.num || '', dock: o.dock || '', make: o.make || '', cell: o.cell || '',
        status: 'out', outDate: day, inDate: '', confirmed: 'audited', outVisit: ev.id, inVisit: '', note: o.note || '', auditDate: day, auditVisit: ev.id, why: 'new' };
      got.push(xid);
    });
    S.visits[ev.id] = { id: ev.id, t: ev.t, by: ev.by, personId: ev.personId, made: got, back: [], voided: '', voidedBy: '', voidedAt: '', kind: 'audit', prev: prev, prevAudited: (who && who.audited) || '' };
    if (who) who.audited = day;
  } else if (ev.type === 'void') {
    var v = S.visits[ev.visitId];
    if (!v || v.voided) return;
    v.made.forEach(function (id) { if (S.holdings[id]) S.holdings[id].status = 'void'; });
    v.back.forEach(function (id) { var x = S.holdings[id]; if (x) { x.status = 'out'; x.inDate = ''; x.inVisit = ''; } });
    if (v.prev) { for (var pk in v.prev) S.holdings[pk] = JSON.parse(JSON.stringify(v.prev[pk])); }
    if (v.kind === 'audit' && S.people[v.personId]) S.people[v.personId].audited = v.prevAudited || '';
    v.voided = 'yes'; v.voidedBy = ev.by || ''; v.voidedAt = ev.t || '';
  } else if (ev.type === 'person') {
    var p = ev.person || {};
    if (!p.id) return;
    var old = S.people[p.id] || { id: p.id, name: '', role: '', room: '', nosig: '', notes: '', active: 'yes' };
    for (var k in p) old[k] = p[k];
    S.people[p.id] = old;
  } else if (ev.type === 'pin') {
    if (S.ops[ev.op]) { S.ops[ev.op].salt = ev.salt; S.ops[ev.op].hash = ev.hash; }
  }
}
function coreLine(h, L, full) {
  if (h.kind === 'a') {
    var s = (h.mode === 'l' ? L.a_l : L.a_r) + ' ' + (h.tag || L.a_none);
    if (h.sub) s += ', ' + L.a_sub + ' ' + h.sub;
    if (h.place && (h.mode !== 'l' || full)) s += ', ' + L.a_place + ' ' + h.place;
    return s;
  }
  if (h.kind === 'b') {
    var w = L.b + ' ' + (h.num || L.b_none) + ' ' + L.b_with;
    if (h.dock) w += ', ' + L.b_dock + ' ' + h.dock;
    if (h.make) w += ' (' + h.make + ')';
    return w;
  }
  return L.c;
}
