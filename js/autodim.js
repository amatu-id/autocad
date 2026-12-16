// Dimstyle otomatis: gaya dimensi dihitung dari ukuran gambar & skala cetak, plus tarikan ukuran
// otomatis gaya gambar kerja arsitektur (baris 1: bukaan & detail, baris 2: as ke as, baris 3: total).
import { dist, sub, add, mul, unit, perp, mid, segSeg, polar, bbEmpty, bbUnion, bbOk } from './geom.js';
import { bbox, plSegs, prims, textW, fmtNum, DIMDEF } from './ent.js';
import { UNIT_MM, layoutFrame, scaleLabel } from './doc.js';

const NICE = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000];
// Gaya gambar kerja: teks 2,5 mm di kertas, panah + garis stop, koma desimal, teks di atas garis ukuran.
const ARCH = { txt: 2.5, asz: 2.5, exo: 1.5, exe: 1.5, gap: 0.6, dle: 0, arrow: 'stop', sep: ',', tfit: 1 };
const ROW1 = 10, ROWGAP = 8, MARGIN = 32; // mm di kertas: jarak baris pertama, antarbaris, ruang dimensi tiap sisi

// Layer yang bukan objek ukur (teks, perabot, arsiran, kop, …) dan layer garis as.
const SKIP = /teks|text|anno|dim|arsir|hatch|furni|mebel|perabot|sanit|keramik|tanaman|pohon|veget|landsc|\bkop\b|title|etiket|border|frame|defpoints|potong|section|note|catatan|\btag\b|simbol|symbol|atap|roof|overstek|proyeksi|tabel|table/i;
const FRAME = /\bkop\b|title|etiket|border|frame|defpoints|dim/i;
const AXIS = /^(as|axis|axes|grid|center|centre|sumbu)([-_ ]|$)|[-_ ](grid|axis|sumbu)$/i;

const ltOf = (e, doc) => String(e.lt === 'ByLayer' || e.lt === undefined ? doc.layers[e.layer]?.lt : e.lt);
const visible = (e, doc) => { const L = doc.layers[e.layer]; return !L || (L.on && !L.frz); };
const isAxisEnt = (e, doc) => AXIS.test(e.layer) || /^(CENTER|DASHDOT)/i.test(ltOf(e, doc));
const NOGEO = new Set(['dim', 'leader', 'text', 'mtext', 'hatch', 'image', 'wipeout', 'point', 'xline', 'ray', 'solid']);

function union(list, doc) { return list.reduce((b, e) => { const x = bbox(e, doc); return bbOk(x) ? bbUnion(b, x) : b; }, bbEmpty()); }

// Objek yang diukur; bila semua tersaring oleh nama layer, pakai semua geometri yang ada.
function solidsOf(list, doc) {
  const geo = list.filter(e => !NOGEO.has(e.type) && visible(e, doc) && !FRAME.test(e.layer) && !isAxisEnt(e, doc));
  const s = geo.filter(e => !SKIP.test(e.layer) && !/^(HIDDEN|DASHED)/i.test(ltOf(e, doc)));
  return dropSheet(s.length ? s : geo, doc);
}
// Bingkai kertas di model space (persegi berasio ISO yang melingkupi semua objek lain) bukan objek ukur.
function dropSheet(S, doc) {
  if (S.length < 3) return S;
  const all = union(S, doc), W = all.x2 - all.x1, H = all.y2 - all.y1, r = Math.max(W, H) / (Math.min(W, H) || 1);
  if (Math.abs(r - Math.SQRT2) > 0.03) return S;
  const tol = Math.max(W, H) * 1e-3;
  const rest = S.filter(e => { const b = bbox(e, doc); return !(e.type === 'pline' && e.closed && e.pts.length <= 5 && Math.abs(b.x2 - b.x1 - W) < tol && Math.abs(b.y2 - b.y1 - H) < tol); });
  if (rest.length === S.length || !rest.length) return S;
  const b = union(rest, doc), m = Math.max(W, H) * 0.01;
  return b.x1 > all.x1 + m && b.x2 < all.x2 - m && b.y1 > all.y1 + m && b.y2 < all.y2 - m ? rest : S;
}

// ---------- Skala cetak & gaya ----------
// vp.auto menyimpan hasil auto-fit; selama belum diubah pengguna, skala viewport boleh dihitung ulang.
const vpIsAuto = L => !L.vp || (!L.vp.lock && Array.isArray(L.vp.auto) && L.vp.auto[0] === L.vp.s && L.vp.auto[1] === L.vp.cx && L.vp.auto[2] === L.vp.cy);
function pickScale(doc, bb, atLeast = 0) {
  const u = UNIT_MM[doc.set.units] || 1, L = doc.layouts[0], F = L ? layoutFrame(L) : null;
  const w = F ? F.vp.x2 - F.vp.x1 : 320, h = F ? F.vp.y2 - F.vp.y1 : 260;
  const ew = (bb.x2 - bb.x1) * u, eh = (bb.y2 - bb.y1) * u;
  if (L && !vpIsAuto(L)) { // skala yang sudah dipilih pengguna dihormati selama masuk akal untuk gambar ini
    const s = L.vp.s / u, big = Math.max(ew, eh) * s;
    if (big >= 30 && ew * s <= w * 1.5 && eh * s <= h * 1.5) return { N: 1 / s, k: 1 / L.vp.s, own: true };
  }
  const N = NICE.find(n => n > atLeast && ew / n + 2 * MARGIN <= w && eh / n + 2 * MARGIN <= h) || Math.max(atLeast * 2, Math.ceil(Math.max(ew / (w - 2 * MARGIN), eh / (h - 2 * MARGIN))));
  return { N, k: N / u, own: false };
}
// Desimal sesedikit mungkin yang masih menuliskan ukuran gambar dengan benar.
function pickDec(S, k, units, lfac) {
  const kk = k * lfac, max = kk >= (units === 'cm' ? 60 : 10) ? 0 : kk >= 2 ? 1 : kk >= 0.2 ? 2 : 3, min = units === 'm' ? Math.min(2, max) : 0;
  const v = [];
  for (const e of S) {
    if (e.type === 'circle') v.push(e.r * 2 * lfac);
    else if (e.type === 'line') v.push(Math.abs(e.p2.x - e.p1.x) * lfac, Math.abs(e.p2.y - e.p1.y) * lfac);
    else if (e.type === 'pline') plSegs(e).forEach(s => { if (s.t === 'L') v.push(Math.abs(s.b.x - s.a.x) * lfac, Math.abs(s.b.y - s.a.y) * lfac); });
    if (v.length > 4000) break;
  }
  for (let d = min; d < max; d++) { const p = 10 ** d, bad = v.filter(x => Math.abs(x * p - Math.round(x * p)) > 0.02).length; if (bad <= v.length * 0.03) return d; }
  return max;
}
// minDec: desimal teks dimensi yang dipilih pengguna di Units; otomatis hanya boleh menambah, tidak mengurangi.
export function applyAutoStyle(doc, minDec = 0, atLeast = 0) {
  const S = solidsOf(doc.model, doc), bb = union(S, doc);
  if (!bbOk(bb) || Math.max(bb.x2 - bb.x1, bb.y2 - bb.y1) < 1e-9) return null;
  const P = pickScale(doc, bb, atLeast), lfac = doc.dim.lfac || 1;
  const own = { ...doc.dim.own }; delete own.scale; // pilihan pengguna di Dimension Style Manager dipertahankan
  Object.assign(doc.dim, { ...DIMDEF, ...doc.dim, ...ARCH, scale: P.k, dec: Math.max(minDec || 0, pickDec(S, P.k, doc.set.units, lfac)), zin: minDec || own.dec !== undefined ? null : doc.set.units === 'm' ? 2 : 0 }, own, { own });
  doc.dimRev++;
  syncViewport(doc, P);
  return { ...P, dec: doc.dim.dec, label: scaleLabel(1 / P.k, doc.set.units) };
}
// Dipanggil sebelum dimensi manual dibuat: teks, panah, dan offset selalu mengikuti ukuran & satuan gambar.
// Skala yang diisi sendiri (DIMSCALE / dialog) atau dibawa berkas DXF tidak diubah.
export function ensureStyle(doc, minDec = 0) {
  const d = doc.dim;
  if (d.own?.scale || (!d.tfit && !d.own && d.scale !== 1)) return null;
  return applyAutoStyle(doc, minDec);
}
// Viewport layout yang masih otomatis mengikuti skala dimensi supaya teks tercetak tepat 2,5 mm.
function syncViewport(doc, P) {
  const L = doc.layouts[0]; if (!L || P.own || !vpIsAuto(L)) return;
  const bb = doc.extents(doc.model); if (!bbOk(bb)) return;
  const F = layoutFrame(L), s = 1 / P.k, cx = (bb.x1 + bb.x2) / 2, cy = (bb.y1 + bb.y2) / 2;
  L.vp = { s, cx, cy, lock: false, auto: [s, cx, cy], x: F.vp.x1, y: F.vp.y1, w: F.vp.x2 - F.vp.x1, h: F.vp.y2 - F.vp.y1 };
}
function fitsSheet(doc, P) {
  const L = doc.layouts[0]; if (!L || P.own) return true;
  const bb = doc.extents(doc.model), F = layoutFrame(L);
  return (bb.x2 - bb.x1) / P.k <= F.vp.x2 - F.vp.x1 && (bb.y2 - bb.y1) / P.k <= F.vp.y2 - F.vp.y1;
}

// ---------- Tarikan ukuran otomatis ----------
export function dimLayer(doc) {
  const n = Object.keys(doc.layers).find(n => /^(dimensi|dimension|dimensions|dim|a-anno-dims)$/i.test(n)) || 'DIMENSI';
  if (!doc.layers[n]) doc.addLayer(n, { color: 2, lw: 13, desc: 'Garis & angka ukuran' });
  doc.layers[n].on = true; doc.layers[n].frz = false;
  return n;
}
// Mengukur seluruh model (atau objek terpilih). Dimensi otomatis lama pada gambar yang sama diganti.
export function autoDimension(doc, picked = null, minDec = 0) {
  let st = applyAutoStyle(doc, minDec); if (!st) return null;
  for (let pass = 0; ; pass++) {
    const R = build(doc, picked, st.k);
    const old = doc.model.filter(e => e.type === 'dim' && e.auto && (!picked || R.boxes.some(b => near(e, b))));
    doc.model = doc.model.filter(e => !old.includes(e));
    R.ents.forEach(e => { doc.prep(e); doc.model.push(e); });
    if (pass < 3 && !picked && !fitsSheet(doc, st)) { const nx = applyAutoStyle(doc, minDec, st.N); if (nx && nx.k > st.k) { st = nx; continue; } }
    syncViewport(doc, st);
    return { ...st, count: R.ents.length, views: R.boxes.length, replaced: old.length, ents: R.ents, kept: R.kept };
  }
}
const near = (e, b) => { const t = Math.max(b.x2 - b.x1, b.y2 - b.y1) * 0.02, p = e.p1 || e.c; return p.x >= b.x1 - t && p.x <= b.x2 + t && p.y >= b.y1 - t && p.y <= b.y2 + t; };

function build(doc, picked, k) {
  const src = (picked || doc.model).filter(e => !(e.type === 'dim' && e.auto));
  const S = solidsOf(src, doc), layer = dimLayer(doc), out = [], boxes = [];
  const u = UNIT_MM[doc.set.units] || 1, all = union(S, doc);
  // ukuran nyata (mm) → satuan gambar; denah yang digambar dalam meter pada berkas mm tetap dikenali
  const real = (u === 1 && k <= 1 && Math.max(all.x2 - all.x1, all.y2 - all.y1) < 120) ? 0.001 : 1 / u;
  const manual = doc.model.filter(e => e.type === 'dim' && !e.auto && (e.kind === 'lin' || e.kind === 'ali') && visible(e, doc));
  const cls = clusters(S, doc, 15 * k, real);
  const rest = doc.model.filter(e => visible(e, doc) && !(e.type === 'dim' && e.auto) && !['xline', 'ray', 'image'].includes(e.type));
  const axisEnts = doc.model.filter(e => visible(e, doc) && isAxisEnt(e, doc) && (e.type === 'line' || e.type === 'pline'));
  const mk = o => { const e = { type: 'dim', layer, color: 256, lt: 'ByLayer', lw: -1, auto: 1, ...o }; out.push(e); return e; };
  let kept = 0;
  for (const C of cls) {
    const bb = union(C, doc); boxes.push(bb);
    const own = new Set(C);
    const obst = rest.filter(e => !own.has(e) && !axisEnts.includes(e)).map(e => bbox(e, doc)).filter(bbOk);
    kept += dimView({ C, bb, obst, axisEnts, manual, doc, k, real, mk });
  }
  return { ents: out, boxes, kept };
}

// Kelompokkan objek menjadi gambar terpisah (denah, tampak, potongan) berdasarkan jarak di kertas.
function clusters(S, doc, tol, real) {
  const it = S.map(e => ({ e, b: bbox(e, doc) })).filter(x => bbOk(x.b)).sort((a, b) => a.b.x1 - b.b.x1), par = it.map((_, i) => i);
  const find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  let active = [];
  it.forEach((x, i) => {
    active = active.filter(j => it[j].b.x2 + tol >= x.b.x1);
    for (const j of active) { const o = it[j].b; if (o.y1 - tol <= x.b.y2 && o.y2 + tol >= x.b.y1) par[find(j)] = find(i); }
    active.push(i);
  });
  // dinding yang terputus bukaan: kedua muka dinding segaris di seberang celah → tetap satu gambar
  for (const vert of [false, true]) {
    const seg = [], eps = Math.max(tol * 1e-3, 1e-9);
    it.forEach(({ e }, i) => { for (const q of e.type === 'line' ? [{ a: e.p1, b: e.p2 }] : e.type === 'pline' ? plSegs(e).filter(q => q.t === 'L') : []) { const A = vert ? [q.a.y, q.a.x] : [q.a.x, q.a.y], B = vert ? [q.b.y, q.b.x] : [q.b.x, q.b.y]; if (Math.abs(A[1] - B[1]) <= eps) seg.push({ i, v: A[1], a: Math.min(A[0], B[0]), b: Math.max(A[0], B[0]) }); } });
    seg.sort((p, q) => p.v - q.v || p.a - q.a);
    const gaps = []; let l = null;
    for (const s of seg) { if (l && Math.abs(l.v - s.v) <= eps) { if (s.a > l.b + eps && s.a - l.b <= 4000 * real) gaps.push({ v: s.v, a: l.b, b: s.a, i: l.i, j: s.i }); if (s.b > l.b) l = s; } else l = s; }
    for (let m = 0; m < gaps.length; m++) for (let n = m + 1; n < gaps.length; n++) {
      const p = gaps[m], q = gaps[n]; if (q.v - p.v > 420 * real) break;
      if (q.v - p.v >= 60 * real && Math.abs(p.a - q.a) <= 420 * real && Math.abs(p.b - q.b) <= 420 * real) { par[find(p.i)] = find(p.j); par[find(q.i)] = find(q.j); par[find(p.i)] = find(q.i); }
    }
  }
  const g = new Map(); it.forEach((x, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(x.e); });
  const size = l => { const b = union(l, doc); return Math.max(b.x2 - b.x1, b.y2 - b.y1); };
  const L = [...g.values()].map(l => [l, size(l)]).sort((a, b) => b[1] - a[1]);
  return L.filter(([, s], i) => i === 0 || s >= Math.min(tol * 1.5, L[0][1] * 0.25)).slice(0, 12).map(x => x[0]);
}

// Keempat sisi dikerjakan dalam koordinat (u, v): u sepanjang sisi, v ke arah dalam bangunan.
const SIDES = {
  bottom: { to: p => ({ u: p.x, v: p.y }), xy: (u, v) => ({ x: u, y: v }), rot: 0, upIn: true },
  top: { to: p => ({ u: p.x, v: -p.y }), xy: (u, v) => ({ x: u, y: -v }), rot: 0, upIn: false },
  left: { to: p => ({ u: p.y, v: p.x }), xy: (u, v) => ({ x: v, y: u }), rot: Math.PI / 2, upIn: false },
  right: { to: p => ({ u: p.y, v: -p.x }), xy: (u, v) => ({ x: -v, y: u }), rot: Math.PI / 2, upIn: true },
};
function boxUV(b, S) { const p = S.to({ x: b.x1, y: b.y1 }), q = S.to({ x: b.x2, y: b.y2 }); return { u1: Math.min(p.u, q.u), u2: Math.max(p.u, q.u), v1: Math.min(p.v, q.v), v2: Math.max(p.v, q.v) }; }

function dimView(X) {
  const { C, bb, doc, k, real, mk } = X, tol = Math.max(k * 0.02, 1e-9);
  const segs = [], opens = [], rounds = [];
  for (const e of C) {
    if (e.type === 'circle') { rounds.push(e); continue; }
    if (e.type === 'insert') {
      const b = bbox(e, doc);
      if (Math.min(b.x2 - b.x1, b.y2 - b.y1) >= 45 * k) prims(e, doc).forEach(q => { if (q.t === 'L' && !q.nosnap) segs.push({ a: q.a, b: q.b, layer: e.layer }); });
      else opens.push(b);
      continue;
    }
    if (e.type === 'arc') rounds.push(e);
    const L = e.type === 'line' ? [{ t: 'L', a: e.p1, b: e.p2 }] : e.type === 'pline' ? plSegs(e) : prims(e, doc);
    for (const q of L) {
      if (q.t === 'L') { if (dist(q.a, q.b) > tol) segs.push({ a: q.a, b: q.b, layer: e.layer }); }
      else if (q.t === 'A' && e.type !== 'arc') rounds.push({ type: 'arc', c: q.c, r: q.r, sa: q.sa, ea: q.ea });
    }
  }
  if (segs.length > 12000) segs.length = 0; // terlalu rumit (mis. hasil tracing): cukup ukuran total
  const ortho = s => Math.abs(s.a.x - s.b.x) <= tol || Math.abs(s.a.y - s.b.y) <= tol;
  const tot = segs.reduce((n, s) => n + dist(s.a, s.b), 0), slantLen = segs.reduce((n, s) => n + (ortho(s) ? 0 : dist(s.a, s.b)), 0);
  const edgeMode = tot > 0 && slantLen > tot * 0.5; // bangunan miring / batas lahan: ukur tiap sisi sejajar garisnya
  dimEdges(edgeMode ? segs : segs.filter(s => !ortho(s)), segs, X);
  dimRounds(rounds, X);
  if (edgeMode) return 0;
  if (!segs.length && rounds.length && C.every(e => e.type === 'circle' || e.type === 'arc')) return 0;

  const W = wallInfo(segs, real, k, tol);
  let kept = 0;
  for (const pair of [['bottom', 'top'], ['left', 'right']]) {
    const A = chains(pair[0], segs, opens, W, X, tol), B = chains(pair[1], segs, opens, W, X, tol);
    if (!A) continue;
    // dinding dalam yang tidak menyentuh sisi mana pun masuk ke baris as sisi pertama
    if (W.walls && !A.grid) for (const c of W[pair[0] === 'bottom' ? 'x' : 'y'].pairs) if (![...A.axes, ...B.axes].some(a => Math.abs(a.u - c.u) <= 2 * tol)) A.axes.push({ u: c.u, v: A.vmin });
    // denah garis tunggal: sekat dalam yang cukup panjang diukur pada sisi yang paling dekat
    if (!W.walls) {
      const hor = pair[0] === 'bottom', lo = hor ? bb.y1 : bb.x1, hi = hor ? bb.y2 : bb.x2;
      for (const s of W[hor ? 'x' : 'y'].spans) if (s.len >= Math.max(6 * k, (hi - lo) * 0.2) && ![...A.vis, ...B.vis].some(p => Math.abs(p.u - s.u) <= 2 * tol)) {
        const G = s.a - lo <= hi - s.b ? A : B, v = G.edge(s.u);
        if (v < Infinity) { G.vis.push({ u: s.u, v }); G.vis.sort((p, q) => p.u - q.u); }
      }
    }
    const ra = rows(A, W.walls, X, tol), rb = rows(B, W.walls, X, tol);
    // sisi seberang hanya diukur bila memuat titik yang belum ada di sisi pertama
    const within = (p, q) => p.flat().every(m => q.flat().some(n => Math.abs(m.u - n.u) <= 2 * tol));
    if (!W.walls && within(ra, rb) && !within(rb, ra)) { kept += place(pair[1], B, rb, X); continue; }
    kept += place(pair[0], A, ra, X);
    if (!within(rb, ra)) kept += place(pair[1], B, W.walls || rb.length < 2 ? rb : rb.slice(0, -1), X);
  }
  return kept;
}

// Dinding = dua garis sejajar berjarak 6–42 cm; garis tengahnya menjadi as dinding.
function wallInfo(segs, real, k, tol) {
  const scan = (vert) => {
    const L = segs.filter(s => Math.abs(vert ? s.a.x - s.b.x : s.a.y - s.b.y) <= tol).map(s => vert ? { u: (s.a.x + s.b.x) / 2, a: Math.min(s.a.y, s.b.y), b: Math.max(s.a.y, s.b.y), layer: s.layer } : { u: (s.a.y + s.b.y) / 2, a: Math.min(s.a.x, s.b.x), b: Math.max(s.a.x, s.b.x), layer: s.layer });
    const spans = [], own = s => s.b - s.a >= 900 * real ? s.b - s.a : 0; // kolom & kusen yang segaris tidak dihitung sebagai dinding
    for (const s of L.sort((p, q) => p.u - q.u || p.a - q.a)) {
      const l = spans[spans.length - 1];
      if (l && Math.abs(l.u - s.u) <= tol && s.a - l.b <= 45 * k) { l.b = Math.max(l.b, s.b); l.len += s.b - s.a; l.by[s.layer] = (l.by[s.layer] || 0) + own(s); }
      else spans.push({ u: s.u, a: s.a, b: s.b, len: s.b - s.a, by: { [s.layer]: own(s) } });
    }
    const cand = [];
    for (let i = 0; i < spans.length; i++) for (let j = i + 1; j < spans.length; j++) {
      const t = spans[j].u - spans[i].u; if (t > 420 * real) break; if (t < 60 * real) continue;
      const ov = Math.min(spans[i].b, spans[j].b) - Math.max(spans[i].a, spans[j].a);
      if (ov >= 900 * real) cand.push({ i, j, t, ov });
    }
    const used = new Set(), pairs = [];
    for (const c of cand.sort((p, q) => p.t - q.t || q.ov - p.ov)) {
      if (used.has(c.i) || used.has(c.j)) continue; used.add(c.i); used.add(c.j);
      const p = spans[c.i], q = spans[c.j];
      pairs.push({ u: (p.u + q.u) / 2, f: [p.u, q.u], a: Math.min(p.a, q.a), b: Math.max(p.b, q.b), len: c.ov, by: [p, q].flatMap(o => Object.entries(o.by).map(([l, n]) => [l, n / o.len])) });
    }
    return { spans, pairs };
  };
  const x = scan(true), y = scan(false), walls = x.pairs.length >= 2 && y.pairs.length >= 2;
  // layer dinding: bobot panjang & tebal yang sejalan dengan dinding utama (teras, tangga, saluran tidak ikut)
  const wt = {}, all = [...x.pairs, ...y.pairs], thick = p => p.f[1] - p.f[0];
  all.forEach(p => p.by.forEach(([l, f]) => { const w = wt[l] ||= { n: 0, m: 0, t: 0 }; w.n += p.len * f; if (p.len * f > w.m) { w.m = p.len * f; w.t = thick(p); } }));
  const main = Object.values(wt).sort((a, b) => b.n - a.n)[0];
  const layers = new Set(Object.keys(wt).filter(l => /dinding|tembok|wall|bata/i.test(l) || (wt[l].n >= main.n * 0.15 && wt[l].t <= main.t * 1.7)));
  if (walls) for (const d of [x, y]) d.pairs = d.pairs.filter(p => p.by.some(([l, f]) => f > 0.3 && layers.has(l)));
  return { x, y, walls, layers };
}

// Titik ukur satu sisi: sudut & bukaan yang terlihat dari luar, serta as dinding / grid.
function chains(side, segs, opens, W, X, tol) {
  const { bb, axisEnts, k, real } = X, S = SIDES[side], B = boxUV(bb, S);
  if (B.u2 - B.u1 < 0.6 * k) return null;
  const use = W.walls ? segs.filter(s => W.layers.has(s.layer)) : segs;
  const H = [], slant = [], pts = [];
  for (const s of use) {
    const a = S.to(s.a), b = S.to(s.b);
    if (Math.abs(a.v - b.v) <= tol) H.push({ v: (a.v + b.v) / 2, a: Math.min(a.u, b.u), b: Math.max(a.u, b.u) });
    else if (Math.abs(a.u - b.u) <= tol) pts.push({ u: (a.u + b.u) / 2, v: Math.min(a.v, b.v) });
    else { slant.push([a, b]); pts.push(a, b); }
  }
  // satukan garis segaris; celah selebar bukaan dianggap dinding agar bagian dalam tidak ikut terukur
  H.sort((p, q) => p.v - q.v || p.a - q.a);
  const M = [], gaps = [];
  for (const h of H) {
    const l = M[M.length - 1];
    if (l && Math.abs(l.v - h.v) <= tol && h.a - l.b <= 45 * k) { if (h.a - l.b > tol) gaps.push({ a: l.b, b: h.a, v: h.v }); l.b = Math.max(l.b, h.b); }
    else M.push({ ...h });
  }
  const edge = u => { let v = Infinity; for (const m of M) if (u >= m.a - tol && u <= m.b + tol) { v = Math.min(v, m.v); break; } for (const [a, b] of slant) { const t = (u - a.u) / (b.u - a.u); if (t >= 0 && t <= 1) v = Math.min(v, a.v + (b.v - a.v) * t); } return v; };
  const hidden = p => {
    for (const m of M) { if (m.v >= p.v - tol) break; if (p.u > m.a + tol && p.u < m.b - tol) return true; }
    for (const [a, b] of slant) { const t = (p.u - a.u) / (b.u - a.u); if (t > 1e-6 && t < 1 - 1e-6 && a.v + (b.v - a.v) * t < p.v - tol) return true; }
    return false;
  };
  const uniq = L => { const o = []; for (const p of L.sort((a, b) => a.u - b.u || a.v - b.v)) if (!o.length || p.u - o[o.length - 1].u > tol) o.push({ ...p }); return o; };
  let vis = uniq(pts.filter(p => !hidden(p)));
  const vmin = B.v1, reach = 450 * real;
  // blok pintu/jendela pada dinding menerus tetap diukur lebarnya
  const gap = gaps.filter(g => Math.abs(edge((g.a + g.b) / 2) - g.v) <= tol);
  if (W.walls) for (const o of opens) {
    const q = boxUV(o, S), e = edge((q.u1 + q.u2) / 2), w = q.u2 - q.u1;
    if (w < 350 * real || w > 6000 * real || q.v1 > e + reach * 0.6 || q.v2 < e - tol) continue;
    const has = u => gap.some(g => Math.abs(g.a - u) <= 120 * real || Math.abs(g.b - u) <= 120 * real);
    if (has(q.u1) && has(q.u2)) continue;
    vis.push({ u: q.u1, v: e }, { u: q.u2, v: e }); gap.push({ a: q.u1, b: q.u2, v: e });
  }
  vis = uniq(vis);
  // as: garis grid bila ada, jika tidak sumbu dinding yang menyentuh sisi ini
  const hor = side === 'bottom' || side === 'top', P = hor ? W.x : W.y;
  let grid = [];
  for (const e of axisEnts) for (const s of e.type === 'line' ? [{ a: e.p1, b: e.p2 }] : plSegs(e).filter(q => q.t === 'L')) {
    const a = S.to(s.a), b = S.to(s.b); if (Math.abs(a.u - b.u) > tol || Math.abs(a.v - b.v) < Math.max(900 * real, 8 * k)) continue;
    const lo = Math.min(a.v, b.v), hi = Math.max(a.v, b.v);
    if (a.u < B.u1 - reach || a.u > B.u2 + reach || hi < B.v1 || lo > B.v2 || lo > edge(a.u) + reach) continue;
    grid.push({ u: a.u, v: Math.min(edge(a.u), B.v2) });
  }
  grid = uniq(grid);
  const isGrid = grid.length >= 2;
  const touch = (lo, u) => { const e = edge(u); return e < Infinity && lo <= e + reach; };
  const lowOf = p => S.upIn === undefined ? 0 : (side === 'bottom' || side === 'left') ? p.a : -p.b;
  let axes = isGrid ? grid : W.walls ? P.pairs.filter(p => touch(lowOf(p), p.u)).map(p => ({ u: p.u, v: edge(p.u) })) : [];
  if (!W.walls) // gambar garis tunggal: sekat yang bertemu garis tepi ikut diukur
    for (const s of P.spans) if (s.len >= 6 * k) { const lo = lowOf(s), e = edge(s.u); if (e < Infinity && Math.abs(lo - e) <= 2 * tol) vis.push({ u: s.u, v: e }); }
  axes = uniq(axes); vis = uniq(vis);
  return { side, B, vmin, vis, axes, gap, grid: isGrid, pairs: P.pairs, edge };
}

// Susun tiga baris ukuran dari titik-titik sisi.
function rows(G, walls, X, tol) {
  const { k, real } = X, { B } = G, min = Math.max(0.6 * k, tol * 2);
  const ext = [{ u: B.u1, v: near1(G, B.u1) }, { u: B.u2, v: near1(G, B.u2) }];
  const thin = (hard, soft) => { // titik yang terlalu rapat dibuang; titik penting (as, ujung) menang
    const o = [...hard].sort((a, b) => a.u - b.u).filter((p, i, A) => !i || p.u - A[i - 1].u > min);
    for (const p of soft) if (!o.some(q => Math.abs(q.u - p.u) <= min)) o.push(p);
    return o.sort((a, b) => a.u - b.u);
  };
  if (walls && G.axes.length >= 2) {
    const ax = thin(G.axes, []), far = 260 * real;
    const ends = ext.filter((p, i) => Math.abs(p.u - (i ? ax[ax.length - 1].u : ax[0].u)) > far);
    const face = u => G.pairs.some(p => Math.abs(p.f[0] - u) <= tol || Math.abs(p.f[1] - u) <= tol) && ax.some(a => Math.abs(a.u - u) <= far);
    const r1 = thin([...ax.filter(a => !G.gap.some(g => a.u > g.a + tol && a.u < g.b - tol)), ...ends], G.vis.filter(p => !face(p.u)));
    const r2 = thin([...ax, ...ends], []), r3 = [r2[0], r2[r2.length - 1]];
    return dedupe([r1, r2, r3]);
  }
  const all = thin(ext, G.vis), tot = [all[0], all[all.length - 1]];
  return dedupe([all.length > 42 ? tot : all, tot]);
}
const near1 = (G, u) => { const p = G.vis.reduce((b, q) => Math.abs(q.u - u) < Math.abs((b?.u ?? Infinity) - u) ? q : b, null); return p && Math.abs(p.u - u) < (G.B.u2 - G.B.u1) * 0.01 ? p.v : (G.B.v1 + G.B.v2) / 2; };
const dedupe = R => R.filter((r, i) => r.length >= 2 && !R.slice(i + 1).some(q => q.length === r.length));

// Tempatkan baris dari dalam ke luar; angka pada ruas sempit dinaikkan/diturunkan supaya tidak bertumpuk.
function place(side, G, R, X) {
  const { doc, k, obst, manual, mk } = X, S = SIDES[side], d = doc.dim, th = d.txt * k, gap = d.gap * k, hT = 1.3 * th;
  const O = obst.map(b => boxUV(b, S)).filter(o => o.v1 < G.vmin);
  const have = (a, b) => manual.find(m => {
    const p = S.to(m.p1), q = S.to(m.p2), md = m.kind === 'lin' ? Math.abs(Math.sin((m.rot || 0) - S.rot)) < 1e-3 : Math.abs(p.v - q.v) < k * 0.1;
    return md && Math.abs(Math.min(p.u, q.u) - a) <= k * 0.1 && Math.abs(Math.max(p.u, q.u) - b) <= k * 0.1;
  });
  let prev = 0, prevOut = 0, n = 0, kept = 0; const lower = [];
  for (const r of R) {
    const seg = r.slice(1).map((q, i) => ({ a: r[i], b: q }));
    const man = seg.map(s => have(s.a.u, s.b.u)), got = man.filter(Boolean);
    if (got.length === seg.length) { kept++; continue; } // sudah diukur manual
    const ref = got.length * 2 >= seg.length && got.map(m => S.to(m.dl).v).find(v => v < G.vmin);
    if (Number.isFinite(ref)) { // baris manual hampir lengkap: hanya isi ruas yang kurang, pada garis yang sama
      seg.forEach((s, i) => { if (!man[i]) mk({ kind: 'lin', p1: S.xy(s.a.u, s.a.v), p2: S.xy(s.b.u, s.b.v), dl: S.xy(s.a.u, ref), rot: S.rot }); });
      kept++; continue;
    }
    const lev = { 1: [], '-1': [], 2: [], '-2': [] };
    for (const s of seg) {
      const L = s.b.u - s.a.u, w = textW(fmtNum(L * (d.lfac || 1), d.dec, d.sep) + (d.suffix || ''), th), m = (s.a.u + s.b.u) / 2;
      s.t = [m - w / 2, m + w / 2]; s.l = 0;
      if (w + gap > L) s.l = +(['1', '-1', '2', '-2'].find(l => !lev[l].some(t => t[0] < s.t[1] + gap && t[1] > s.t[0] - gap)) || 2);
      if (s.l) lev[s.l].push(s.t);
    }
    // tinggi teks di atas (+) dan di bawah (−) garis ukuran
    const base = l => l > 0 ? gap + l * 1.45 * th : l < 0 ? -(gap + hT) + (l + 1) * 1.45 * th : gap;
    const up = Math.max(...seg.map(s => base(s.l) + hT)), dn = Math.max(1.5 * k, ...seg.map(s => -base(s.l)));
    const inn = S.upIn ? up : dn, outw = S.upIn ? dn : up;
    let off = n ? Math.max(prev + ROWGAP * k, prev + prevOut + inn + k) : Math.max(ROW1 * k, inn + 3 * k);
    const start = off, u1 = r[0].u, u2 = r[r.length - 1].u;
    for (let g = 0; g < 60; g++) { // hindari teks, notasi, atau gambar lain
      const hit = O.find(o => o.u1 < u2 && o.u2 > u1 && G.vmin - off - outw < o.v2 + k && G.vmin - off + inn > o.v1 - k);
      if (!hit) break;
      off = G.vmin - hit.v1 + inn + 1.5 * k;
    }
    if (off - start > 45 * k) off = start;
    const v = G.vmin - off, upv = S.upIn ? 1 : -1;
    const org = p => lower.some(t => p.u > t.a - 0.3 * k && p.u < t.b + 0.3 * k) ? { u: p.u, v: G.vmin - prev - prevOut } : p;
    for (const s of seg) {
      const a = org(s.a), b = org(s.b), e = mk({ kind: 'lin', p1: S.xy(a.u, a.v), p2: S.xy(b.u, b.v), dl: S.xy(s.a.u, v), rot: S.rot });
      if (s.l) e.tp = S.xy((s.a.u + s.b.u) / 2, v + upv * base(s.l));
    }
    seg.forEach(s => lower.push({ a: s.t[0], b: s.t[1] }));
    prev = off; prevOut = outw; n++;
  }
  return kept;
}

// Sisi miring: dimensi sejajar garis, di sebelah luar.
function dimEdges(list, segs, X) {
  const { k, bb, mk, manual } = X, big = list.filter(s => dist(s.a, s.b) >= 6 * k).sort((p, q) => dist(q.a, q.b) - dist(p.a, p.b)).slice(0, 40);
  const c = { x: (bb.x1 + bb.x2) / 2, y: (bb.y1 + bb.y2) / 2 }, far = (bb.x2 - bb.x1 + bb.y2 - bb.y1) * 2;
  const clear = (m, n, self) => { const q = add(m, mul(n, far)); return !segs.some(t => { if (t === self) return false; const r = segSeg(m, q, t.a, t.b); return r && r.t > 1e-9 && r.t <= 1 && r.u >= 0 && r.u <= 1; }); };
  for (const s of big) {
    const m = mid(s.a, s.b), n0 = perp(unit(sub(s.b, s.a))), out = (m.x - c.x) * n0.x + (m.y - c.y) * n0.y >= 0 ? n0 : mul(n0, -1);
    const n = clear(m, out, s) ? out : clear(m, mul(out, -1), s) ? mul(out, -1) : null; if (!n) continue;
    if (manual.some(d => (dist(d.p1, s.a) < k * 0.1 && dist(d.p2, s.b) < k * 0.1) || (dist(d.p1, s.b) < k * 0.1 && dist(d.p2, s.a) < k * 0.1))) continue;
    mk({ kind: 'ali', p1: { x: s.a.x, y: s.a.y }, p2: { x: s.b.x, y: s.b.y }, dl: add(s.a, mul(n, 8 * k)) });
  }
}
// Lingkaran & busur: satu dimensi per ukuran yang berbeda.
function dimRounds(list, X) {
  const { k, real, mk } = X, seen = new Set(); let n = 0;
  for (const e of [...list].sort((a, b) => b.r - a.r)) {
    if (e.r < 3 * k || n >= 12) break;
    const full = e.type === 'circle', sw = full ? 0 : ((e.ea - e.sa) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    if (!full && Math.abs(sw - Math.PI / 2) < 0.03 && e.r > 500 * real && e.r < 1300 * real) continue; // bukaan daun pintu
    const key = (full ? 'd' : 'r') + Math.round(e.r / k * 20); if (seen.has(key)) continue; seen.add(key); n++;
    const a = full ? Math.PI / 4 : e.sa + sw / 2;
    mk({ kind: full ? 'dia' : 'rad', c: { ...e.c }, r: e.r, dl: polar(e.c, a, full && e.r > 8 * k ? e.r * 0.5 : e.r + 8 * k), ds: { arrow: 'closed', asz: 2.5 } });
  }
}
