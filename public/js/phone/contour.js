// =============================================================
//  Telefondagi "ohang chizig'i" — neon monitor + yurak monitori (EKG) uslubida.
//   • ContourGraph — bitta ko'rinadigan canvas. Statik qismlar (ramka, to'r,
//     asl ovoz "yo'lagi", sarlavhalar) offscreen canvas'larda bir marta
//     chiziladi; har kadrda faqat dinamik qatlam: kursor, o'yinchining
//     "yangi" izi (porlash bilan), bosh nuqta, uchqunlar, ko'rsatkichlar.
//     Eski iz alohida canvas'ga bir marta "muhrlanadi" (xira, porlashsiz).
//   • PitchTracker — mikrofon ohangini telefonning o'zida ~50 marta/s
//     aniqlaydi (pitchy; bo'lmasa — oddiy autokorrelyatsiya).
// =============================================================

const hzToSemi = (hz) => 69 + 12 * Math.log2(hz / 440);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const C = {
  bg: '#120a24',
  pink: '#ff4fa3',
  cyan: '#3de0ff',
  gold: '#ffd24a',
  good: [61, 255, 176],   // #3dffb0 — yo'lakka yaqin
  bad: [255, 61, 110],    // #ff3d6e — uzoq
};
const FRESH = 1.1;        // shu soniyadan eski iz xira qatlamga muhrlanadi
const BRIGHT = 0.4;       // oxirgi 0.4 s — eng yorqin
const REPLAY = 1.4;       // tugagach "yonib o'tish" davomiyligi (s)

/** Farq (yarim ton) → moslik rangi: 1 gacha yashil-moviy, 4 dan pushti-qizil. */
function matchRgb(d) {
  const k = clamp((d - 1) / 3, 0, 1);
  return C.good.map((v, i) => Math.round(v + (C.bad[i] - v) * k));
}
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const PINK = [255, 79, 163];

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export class ContourGraph {
  /** root — #contourBox. */
  constructor(root) {
    this.root = root;
    root.innerHTML = '<canvas class="c-main"></canvas>';
    this.cv = root.querySelector('canvas');
    this.g = this.cv.getContext('2d');
    const off = () => document.createElement('canvas');
    this.stat = off();     // ramka, to'r, asl yo'lak (xira), sarlavhalar
    this.lit = off();      // asl yo'lak — yorqin (tinglashda kursor ortida "yonadi")
    this.trail = off();    // o'yinchining eski izi (xira, porlashsiz)
    this.replay = off();   // tugagach: butun chiziq yorqin (yonib o'tish uchun)
    this.ref = null;
    this.span = 4;
    this.meta = { round: '', title: '' };
    this.phase = 'idle';   // idle | listen | countdown | record | done
    this.count = 0;
    this.countAt = 0;
    this.cursorT = null;
    this.glow = 1;         // eski telefonlarda (FPS < 40) avtomatik kamayadi
    this.fpsN = 0; this.fpsT = 0; this.fpsWarm = 0; this.fpsGood = 0;
    this.dirty = true;
    this.resetUser();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
  }

  // ---------------- tashqi boshqaruv ----------------
  /** contour: { step, pitch:[Hz|null], rms:[0..1], duration } */
  setReference(contour) {
    const semis = contour.pitch.map((hz) => (hz ? hzToSemi(hz) : null));
    const voiced = semis.filter((v) => v != null);
    let lo = 55, hi = 79;
    if (voiced.length) {
      const s = voiced.slice().sort((a, b) => a - b);
      lo = s[Math.floor(s.length * 0.03)] - 6;
      hi = s[Math.floor(s.length * 0.97)] + 6;
      const mid = (lo + hi) / 2;
      if (hi - lo < 24) { lo = mid - 12; hi = mid + 12; }
    }
    this.ref = { ...contour, semis, voicedCount: voiced.length, lo, hi };
    this.span = Math.max(this.span, contour.duration || contour.pitch.length * contour.step);
    this.drawStatic();
    this.recommit();
  }

  clearReference() { this.ref = null; this.resetUser(); this.drawStatic(); }

  setSpan(seconds) {
    const s = Math.max(seconds || 0, this.ref ? this.ref.duration || 0 : 0, 1);
    if (Math.abs(s - this.span) < 0.01) return;
    this.span = s;
    this.drawStatic();
    this.recommit();
  }

  /** Yuqoridagi yozuvlar: raund ("2/5-raund") va ovoz nomi. */
  setMeta(round, title) {
    if (round === this.meta.round && title === this.meta.title) return;
    this.meta = { round: round || '', title: title || '' };
    this.drawStatic();
  }

  setPhase(p) {
    if (p === this.phase) return;
    this.phase = p;
    this.phaseAt = performance.now();
    this.dirty = true;
  }

  setCountdown(n) {
    if (n === this.count) return;
    this.count = n;
    this.countAt = performance.now();
    this.dirty = true;
  }

  setCursor(t) { if (t !== this.cursorT) { this.cursorT = t; this.dirty = true; } }

  // ---------------- o'lcham va koordinatalar ----------------
  resize() {
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5); // eski telefonlarda ham yengil
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    for (const c of [this.cv, this.stat, this.lit, this.trail, this.replay]) {
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // grafik maydoni (ramka va sarlavhalar ichida)
    this.px0 = 14; this.px1 = this.w - 14;
    this.py0 = 40; this.py1 = this.h - 16;
    this.drawStatic();
    this.recommit();
    if (this.result) this.drawReplay();
  }

  x(t) { return this.px0 + (clamp(t, 0, this.span) / this.span) * (this.px1 - this.px0); }
  y(semi) {
    const lo = this.ref ? this.ref.lo : 55, hi = this.ref ? this.ref.hi : 79;
    return clamp(this.py0 + (1 - (semi - lo) / (hi - lo)) * (this.py1 - this.py0), this.py0 + 2, this.py1 - 2);
  }
  get baseY() { return (this.py0 + this.py1) / 2; }
  amp(v) { return clamp(v, 0, 1) * (this.py1 - this.py0) * 0.3; }

  // ---------------- statik qatlamlar (bir marta) ----------------
  drawStatic() {
    if (!this.w) return;
    this.dirty = true;
    const g = this.stat.getContext('2d');
    const { w, h } = this;
    g.clearRect(0, 0, w, h);
    // fon
    roundRect(g, 2, 2, w - 4, h - 4, 18);
    g.fillStyle = C.bg;
    g.fill();
    g.save();
    roundRect(g, 2, 2, w - 4, h - 4, 18);
    g.clip();
    // EKG to'ri: har 0.25 s vertikal, har yarim ton gorizontal; har soniya / oktava — yorqinroq
    for (let t = 0, i = 0; t <= this.span + 1e-6; t += 0.25, i++) {
      const x = Math.round(this.x(t)) + 0.5;
      g.strokeStyle = i % 4 === 0 ? 'rgba(61,224,255,0.14)' : 'rgba(255,255,255,0.08)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, this.py0); g.lineTo(x, this.py1); g.stroke();
    }
    const lo = this.ref ? this.ref.lo : 55, hi = this.ref ? this.ref.hi : 79;
    g.font = '700 9px system-ui, sans-serif';
    for (let s = Math.ceil(lo); s <= hi; s++) {
      const y = Math.round(this.y(s)) + 0.5;
      const oct = s % 12 === 0;
      g.strokeStyle = oct ? 'rgba(255,79,163,0.22)' : 'rgba(255,255,255,0.08)';
      g.beginPath(); g.moveTo(this.px0, y); g.lineTo(this.px1, y); g.stroke();
      if (oct) { g.fillStyle = 'rgba(255,79,163,0.55)'; g.fillText(`${NOTE[s % 12]}${Math.floor(s / 12) - 1}`, this.px0 + 3, y - 3); }
    }
    // bazaviy chiziq (jimlik) — o'rtada
    g.strokeStyle = 'rgba(255,79,163,0.12)';
    g.setLineDash([4, 6]);
    g.beginPath(); g.moveTo(this.px0, this.baseY); g.lineTo(this.px1, this.baseY); g.stroke();
    g.setLineDash([]);
    // asl yo'lak (xira) va uning yorqin nusxasi (tinglashda kursor ortida yonadi)
    this.drawRefPath(g, 0.35, 6, 0);
    const l = this.lit.getContext('2d');
    l.clearRect(0, 0, w, h);
    this.drawRefPath(l, 0.95, 4.5, 14);
    g.restore();

    // neon ramka: yon tomonlar moviy, yuqori va past pushti
    g.save();
    g.lineWidth = 2.5;
    g.shadowBlur = 12;
    g.shadowColor = C.cyan;
    g.strokeStyle = C.cyan;
    roundRect(g, 3, 3, w - 6, h - 6, 17);
    g.stroke();
    g.shadowColor = C.pink;
    g.strokeStyle = C.pink;
    for (const y of [3, h - 3]) { g.beginPath(); g.moveTo(22, y); g.lineTo(w - 22, y); g.stroke(); }
    g.restore();

    // sarlavhalar: chapda raund (pushti pill), o'rtada ovoz nomi (oltin)
    g.save();
    g.font = '800 11px system-ui, sans-serif';
    g.textBaseline = 'middle';
    if (this.meta.round) {
      const tw = g.measureText(this.meta.round).width + 16;
      roundRect(g, 12, 11, tw, 20, 10);
      g.fillStyle = 'rgba(255,79,163,0.18)';
      g.fill();
      g.strokeStyle = C.pink; g.lineWidth = 1.2; g.stroke();
      g.fillStyle = '#ffd6ea';
      g.fillText(this.meta.round, 20, 21.5);
    }
    if (this.meta.title) {
      g.font = '900 14px system-ui, sans-serif';
      g.textAlign = 'center';
      let t = this.meta.title;
      const maxW = w - 220;
      while (t.length > 3 && g.measureText(t).width > maxW) t = t.slice(0, -2);
      if (t !== this.meta.title) t = t.trimEnd() + '…';
      g.shadowBlur = 8; g.shadowColor = C.gold;
      g.fillStyle = C.gold;
      g.fillText(t, w / 2, 21.5);
    }
    g.restore();
  }

  /** Asl yo'lak: ohangli qism — qalin moviy chiziq; ohangsiz qism — vertikal ustunli to'lqin. */
  drawRefPath(g, alpha, width, blur) {
    if (!this.ref) return;
    const { step, semis, rms } = this.ref;
    g.save();
    if (blur) { g.shadowBlur = blur; g.shadowColor = C.cyan; }
    // ohangsiz joylar: o'rtadagi bazaviy chiziq atrofida simmetrik ustunlar
    g.fillStyle = `rgba(61,224,255,${alpha * 0.55})`;
    const bw = Math.max(1.2, (this.x(step) - this.x(0)) * 0.62);
    for (let i = 0; i < rms.length; i++) {
      if (semis[i] != null || rms[i] < 0.05) continue;
      const a = this.amp(rms[i]);
      g.fillRect(this.x(i * step) - bw / 2, this.baseY - a, bw, a * 2);
    }
    g.strokeStyle = `rgba(61,224,255,${alpha})`;
    g.lineWidth = width;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    let pen = false;
    for (let i = 0; i < semis.length; i++) {
      const v = semis[i];
      if (v == null) { pen = false; continue; }
      const px = this.x(i * step), py = this.y(v);
      if (!pen) { g.moveTo(px, py); if (semis[i + 1] == null) g.lineTo(px + 0.1, py); pen = true; } else g.lineTo(px, py);
    }
    g.stroke();
    g.restore();
  }

  // ---------------- o'yinchi chizig'i: ma'lumot ----------------
  resetUser() {
    this.pts = [];          // { t, semi (silliq, siljitilmagan)|null, hz, rms, loud 0..1 }
    this.rawWin = [];
    this.ema = null;
    this.offset = 0;
    this.octDecided = false;
    this.pairs = [];
    this.userRmsMax = 0.04;
    this.result = null;
    this.doneAt = 0;
    this.commitIdx = 0;
    this.sparks = [];
    this.lastBeat = 0;
    this.lastHz = null;
    this.dirty = true;
    if (this.w) this.trail.getContext('2d').clearRect(0, 0, this.w, this.h);
  }

  refAt(t) {
    if (!this.ref) return null;
    const i = Math.round(t / this.ref.step);
    for (const d of [0, -1, 1, -2, 2]) {
      const v = this.ref.semis[i + d];
      if (v != null) return v;
    }
    return null;
  }

  /** Yangi o'lchov (~20 ms): t — yozish boshidan soniya, hz — ohang yoki null, rms — xom. */
  addUser(t, hz, rms) {
    // 5 nuqtali median filtr + yengil silliqlash: keskin "puls", lekin titramaydi
    this.rawWin.push(hz ? hzToSemi(hz) : null);
    if (this.rawWin.length > 5) this.rawWin.shift();
    let semi = null;
    if (hz) {
      const vals = this.rawWin.filter((v) => v != null).sort((a, b) => a - b);
      if (vals.length >= 2) {
        const m = vals[vals.length >> 1];
        this.ema = this.ema == null ? m : this.ema + (m - this.ema) * 0.55;
        semi = this.ema;
      }
    }
    if (semi == null) this.ema = null;
    if (rms > this.userRmsMax) this.userRmsMax = rms;
    const loud = rms > 0.012 ? clamp(rms / this.userRmsMax, 0, 1) : 0;
    const p = { t, semi, hz: semi != null ? hz : null, rms, loud };
    this.pts.push(p);
    if (semi != null) this.lastHz = { hz, at: performance.now() };
    // yurak belgisi: gapirganda urib turadi
    const now = performance.now();
    if (loud > 0.35 && now - this.lastBeat > 380) this.lastBeat = now;

    if (!this.octDecided && this.ref && this.ref.voicedCount) {
      const r = this.refAt(t);
      if (semi != null && r != null) this.pairs.push([semi, r]);
      if (t >= 0.5 && this.pairs.length >= 4) this.decideOctave();
    }
    // yo'lakka tekkan joyda uchqunlar
    const r = this.refAt(t);
    if (semi != null && r != null && Math.abs(semi + this.offset - r) <= 1 && this.sparks.length < 60) {
      for (let k = 0; k < 2; k++) {
        const a = Math.random() * Math.PI * 2, sp = 30 + Math.random() * 60;
        this.sparks.push({ t, semi: semi + this.offset, vx: Math.cos(a) * sp - 20, vy: Math.sin(a) * sp - 25, born: now });
      }
    }
    this.dirty = true;
  }

  decideOctave() {
    let best = 0, bestErr = Infinity;
    for (const off of [-12, 0, 12]) {
      const errs = this.pairs.map(([u, r]) => Math.abs(u + off - r)).sort((a, b) => a - b);
      const med = errs[errs.length >> 1];
      if (med < bestErr - 0.5 || (off === 0 && med <= bestErr + 0.5)) { bestErr = med; best = off; }
    }
    this.octDecided = true;
    if (best !== this.offset) { this.offset = best; this.recommit(); }
  }

  /** Nuqtaning ekrandagi o'rni: ohang bo'lmasa — bazaviy chiziq (EKG). */
  ptY(p) { return p.semi != null ? this.y(p.semi + this.offset) : this.baseY; }

  // ---------------- o'yinchi chizig'i: chizish ----------------
  /** Eski izni (xira, porlashsiz) muhrlash. */
  commitSeg(g, i, alpha) {
    const p = this.pts[i], q = this.pts[i - 1];
    if (!q || p.t - q.t > 0.08) return;
    if (p.semi == null && p.loud > 0.1) {
      const a = this.amp(p.loud) * 0.9;
      g.fillStyle = `rgba(255,79,163,${alpha * 0.55})`;
      g.fillRect(this.x(p.t) - 0.8, this.baseY - a, 1.6, a * 2);
    }
    g.strokeStyle = `rgba(255,79,163,${p.semi == null && q.semi == null ? alpha * 0.45 : alpha})`;
    g.lineWidth = 1.2 + 1.6 * p.loud;
    g.beginPath();
    g.moveTo(this.x(q.t), this.ptY(q));
    g.lineTo(this.x(p.t), this.ptY(p));
    g.stroke();
  }

  recommit(alpha = this.result ? 0.6 : 0.32) {
    if (!this.w) return;
    const g = this.trail.getContext('2d');
    g.clearRect(0, 0, this.w, this.h);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const tNow = this.pts.length ? this.pts[this.pts.length - 1].t : 0;
    let i = 1;
    for (; i < this.pts.length; i++) {
      if (!this.result && tNow - this.pts[i].t <= FRESH) break;
      this.commitSeg(g, i, alpha);
    }
    this.commitIdx = Math.max(0, i - 1);
    this.dirty = true;
  }

  /** Tugagach: butun chiziqning yorqin nusxasi ("yonib o'tish" uchun). */
  drawReplay() {
    const g = this.replay.getContext('2d');
    g.clearRect(0, 0, this.w, this.h);
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.shadowBlur = 14 * this.glow; g.shadowColor = C.pink;
    for (let i = 1; i < this.pts.length; i++) {
      const p = this.pts[i], q = this.pts[i - 1];
      if (p.t - q.t > 0.08) continue;
      const r = this.refAt(p.t);
      const col = p.semi != null && r != null ? matchRgb(Math.abs(p.semi + this.offset - r)) : PINK;
      g.strokeStyle = rgba(col, 1);
      g.lineWidth = 2 + 2.5 * p.loud;
      g.beginPath(); g.moveTo(this.x(q.t), this.ptY(q)); g.lineTo(this.x(p.t), this.ptY(p)); g.stroke();
    }
    g.restore();
  }

  // ---------------- har kadr ----------------
  frame(now) {
    if (!this.w) return;
    // FPS kuzatuvi: eski telefonlarda porlash kamaytiriladi
    this.fpsN++;
    if (!this.fpsT) this.fpsT = now;
    if (now - this.fpsT >= 1000) {
      const fps = (this.fpsN * 1000) / (now - this.fpsT);
      this.fps = fps;
      // faqat animatsiya paytida va sahifa uzoq to'xtamagan bo'lsa baholanadi
      if (++this.fpsWarm > 2 && this.animating && now - this.fpsT < 1500) {
        if (fps < 30) { this.glow = 0; this.fpsGood = 0; }
        else if (fps < 40) { this.glow = Math.max(0.3, this.glow * 0.6); this.fpsGood = 0; }
        else if (fps >= 55 && this.glow < 1 && ++this.fpsGood >= 3) { this.glow = Math.min(1, this.glow + 0.25); this.fpsGood = 0; }
      }
      this.fpsN = 0; this.fpsT = now;
    }
    const replayOn = this.phase === 'done' && this.result && (now - this.doneAt) / 1000 < REPLAY + 0.2;
    this.animating = this.phase === 'listen' || this.phase === 'countdown' || this.phase === 'record' || replayOn || this.sparks.length > 0;
    if (!this.animating && !this.dirty) return; // hech narsa o'zgarmadi — chizilmaydi
    this.dirty = false;

    const g = this.g;
    g.clearRect(0, 0, this.w, this.h);
    g.drawImage(this.stat, 0, 0, this.w, this.h);
    g.save();
    roundRect(g, 4, 4, this.w - 8, this.h - 8, 16);
    g.clip();

    if (this.phase === 'listen') this.drawListen();
    else if (this.phase === 'record' || this.phase === 'done' || this.phase === 'countdown') this.drawUser(now);
    if (this.phase === 'countdown') this.drawCountdown(now);
    g.restore();
    this.drawHud(now);
  }

  /** Tinglash: moviy kursor yuradi, asl yo'lak kursor o'tgan joyda yonadi. */
  drawListen() {
    const t = this.cursorT;
    if (t == null) return;
    const g = this.g, cx = this.x(t), d = this.dpr;
    if (cx > 1) g.drawImage(this.lit, 0, 0, cx * d, this.h * d, 0, 0, cx, this.h);
    this.drawCursor(cx, C.cyan);
  }

  drawCursor(cx, color) {
    const g = this.g;
    g.save();
    const grd = g.createLinearGradient(cx - 26, 0, cx, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(1, color === C.cyan ? 'rgba(61,224,255,0.16)' : 'rgba(255,79,163,0.16)');
    g.fillStyle = grd;
    g.fillRect(cx - 26, this.py0, 26, this.py1 - this.py0);
    g.shadowBlur = 10 * this.glow; g.shadowColor = color;
    g.fillStyle = color;
    g.fillRect(cx - 1, this.py0 - 4, 2, this.py1 - this.py0 + 8);
    g.restore();
  }

  drawUser(now) {
    const g = this.g;
    g.drawImage(this.trail, 0, 0, this.w, this.h);
    const pts = this.pts;
    const recording = this.phase === 'record';
    // yangi qism: yoshiga qarab alpha, ovoz kuchiga qarab qalinlik va porlash
    if (recording && pts.length > 1) {
      const tNow = pts[pts.length - 1].t;
      // eskirgan qismni muhrlash (faqat yangi segmentlar)
      const tg = this.trail.getContext('2d');
      tg.lineCap = 'round'; tg.lineJoin = 'round';
      while (this.commitIdx + 1 < pts.length && tNow - pts[this.commitIdx + 1].t > FRESH) {
        this.commitIdx++;
        this.commitSeg(tg, this.commitIdx, 0.32);
      }
      g.save();
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (let i = Math.max(1, this.commitIdx + 1); i < pts.length; i++) {
        const p = pts[i], q = pts[i - 1];
        if (p.t - q.t > 0.08) continue;
        const age = tNow - p.t;
        const a = age < BRIGHT ? 1 : 1 - ((age - BRIGHT) / (FRESH - BRIGHT)) * 0.68;
        const r = this.refAt(p.t);
        const col = age < BRIGHT * 1.5 && p.semi != null && r != null ? matchRgb(Math.abs(p.semi + this.offset - r)) : PINK;
        const silent = p.semi == null && q.semi == null;
        if (p.semi == null && p.loud > 0.1) {
          const am = this.amp(p.loud) * 0.9;
          g.fillStyle = rgba(PINK, a * 0.6);
          g.fillRect(this.x(p.t) - 0.9, this.baseY - am, 1.8, am * 2);
        }
        g.strokeStyle = rgba(col, silent ? a * 0.4 : a);
        g.lineWidth = silent ? 1.2 : 2 + 3 * p.loud;
        g.shadowBlur = this.glow * (age < 0.7 && !silent ? 6 + 14 * p.loud : 0);
        g.shadowColor = rgba(col, 1);
        g.beginPath();
        g.moveTo(this.x(q.t), this.ptY(q));
        g.lineTo(this.x(p.t), this.ptY(p));
        g.stroke();
      }
      g.restore();
    }
    // supuruvchi kursor va bosh nuqta
    if (recording && this.cursorT != null) this.drawCursor(this.x(this.cursorT), C.pink);
    if (recording && pts.length) this.drawHead(pts[pts.length - 1]);
    // uchqunlar
    if (this.sparks.length) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      this.sparks = this.sparks.filter((s) => now - s.born < 550);
      for (const s of this.sparks) {
        const k = (now - s.born) / 550, dt = (now - s.born) / 1000;
        const x = this.x(s.t) + s.vx * dt, y = this.y(s.semi) + s.vy * dt + 60 * dt * dt;
        g.fillStyle = `rgba(160,255,220,${1 - k})`;
        g.beginPath(); g.arc(x, y, 1.8 * (1 - k) + 0.6, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
    // tugagach: butun chiziq bir marta chapdan o'ngga "yonib" o'tadi
    if (this.phase === 'done' && this.result) {
      const k = (now - this.doneAt) / 1000 / REPLAY;
      if (k < 1) {
        const sx = this.px0 + k * (this.px1 - this.px0), band = 70, d = this.dpr;
        const x0 = Math.max(0, sx - band);
        g.save();
        g.globalAlpha = 0.95;
        if (sx - x0 > 1) g.drawImage(this.replay, x0 * d, 0, (sx - x0) * d, this.h * d, x0, 0, sx - x0, this.h);
        g.restore();
        this.drawCursor(sx, C.pink);
      }
    }
  }

  drawHead(p) {
    const g = this.g, x = this.x(p.t), y = this.ptY(p);
    const r = this.refAt(p.t);
    const col = p.semi != null && r != null ? matchRgb(Math.abs(p.semi + this.offset - r)) : PINK;
    g.save();
    g.shadowBlur = this.glow * (14 + 16 * p.loud);
    g.shadowColor = rgba(col, 1);
    g.fillStyle = rgba(col, p.semi == null ? 0.55 : 1);
    g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0;
    g.fillStyle = '#fff0f8';
    g.beginPath(); g.arc(x, y, 2.6, 0, Math.PI * 2); g.fill();
    // yo'nalish: ▲ balandroq / ▼ pastroq (farq 2 yarim tondan katta bo'lsa)
    if (p.semi != null && r != null && this.octDecided) {
      const d = r - (p.semi + this.offset);
      if (Math.abs(d) > 2) {
        g.fillStyle = d > 0 ? C.gold : C.cyan;
        g.beginPath();
        const ax = x + 13, ay = y + (d > 0 ? -12 : 12), s = d > 0 ? -1 : 1;
        g.moveTo(ax - 5, ay - 3 * s); g.lineTo(ax + 5, ay - 3 * s); g.lineTo(ax, ay + 5 * s); g.closePath();
        g.fill();
      }
    }
    g.restore();
  }

  /** 3-2-1: monitor o'rtasida katta neon raqam, pulsatsiya bilan. */
  drawCountdown(now) {
    if (!this.count) return;
    const g = this.g;
    const k = clamp((now - this.countAt) / 1000, 0, 1);
    const s = 1 + 0.35 * Math.pow(1 - k, 3);
    g.save();
    g.fillStyle = 'rgba(18,10,36,0.55)';
    g.fillRect(0, 0, this.w, this.h);
    g.translate(this.w / 2, (this.py0 + this.py1) / 2 + 4);
    g.scale(s, s);
    g.font = `900 ${Math.round((this.py1 - this.py0) * 0.62)}px system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.globalAlpha = 1 - 0.5 * k;
    g.shadowBlur = 26 * Math.max(0.4, this.glow); g.shadowColor = C.pink;
    g.lineWidth = 4; g.strokeStyle = C.pink;
    g.strokeText(String(this.count), 0, 0);
    g.shadowColor = C.cyan; g.shadowBlur = 14 * Math.max(0.4, this.glow);
    g.fillStyle = '#fff';
    g.fillText(String(this.count), 0, 0);
    g.restore();
  }

  /** O'ng yuqori burchak: "♪ 220 Hz", urib turuvchi yurak, oktava belgisi. */
  drawHud(now) {
    const g = this.g;
    let hz = null;
    if (this.phase === 'record' && this.lastHz && now - this.lastHz.at < 250) hz = this.lastHz.hz;
    if (this.phase === 'listen' && this.cursorT != null && this.ref) {
      const v = this.ref.pitch[Math.round(this.cursorT / this.ref.step)];
      if (v) hz = v;
    }
    g.save();
    g.font = '800 12px system-ui, sans-serif';
    g.textAlign = 'right'; g.textBaseline = 'middle';
    const txt = `♪ ${hz ? Math.round(hz) : '—'} Hz`;
    g.fillStyle = hz ? '#e8fbff' : 'rgba(232,251,255,0.45)';
    g.fillText(txt, this.w - 34, 21.5);
    // yurak
    const beat = this.phase === 'record' ? Math.exp(-(now - this.lastBeat) / 160) : 0;
    const s = 1 + 0.45 * beat;
    g.translate(this.w - 22, 21.5);
    g.scale(s, s);
    g.shadowBlur = this.glow * 10 * beat; g.shadowColor = C.pink;
    g.fillStyle = beat > 0.05 ? C.pink : 'rgba(255,79,163,0.45)';
    g.beginPath();
    g.moveTo(0, 5);
    g.bezierCurveTo(-8, -1, -5, -8, 0, -3.5);
    g.bezierCurveTo(5, -8, 8, -1, 0, 5);
    g.fill();
    g.restore();
    if (this.offset && (this.phase === 'record' || this.phase === 'done')) {
      g.save();
      g.font = '800 10px system-ui, sans-serif';
      g.textAlign = 'right';
      g.fillStyle = C.cyan;
      g.fillText(this.offset > 0 ? '+1 okt' : '−1 okt', this.w - 14, 46);
      g.restore();
    }
  }

  /** Yozish tugadi: kichik "moslik" foizi (faqat ma'lumot uchun) va "yonib o'tish". */
  finishUser() {
    if (!this.octDecided && this.pairs.length) this.decideOctave();
    this.doneAt = performance.now();
    if (!this.ref || !this.pts.length) return (this.result = null);
    const { step, semis, rms } = this.ref;
    const T = this.pts[this.pts.length - 1].t;
    const n = Math.min(semis.length, Math.floor(T / step) + 1);
    const us = new Array(n).fill(null), ur = new Array(n).fill(0);
    for (const p of this.pts) {
      const i = Math.round(p.t / step);
      if (i < 0 || i >= n) continue;
      if (p.semi != null) us[i] = p.semi + this.offset;
      ur[i] = Math.max(ur[i], p.rms / this.userRmsMax);
    }
    let ps = 0, pn = 0;
    for (let i = 0; i < n; i++) {
      if (semis[i] == null) continue;
      pn++;
      let best = Infinity;
      for (let k = Math.max(0, i - 7); k <= Math.min(n - 1, i + 7); k++) if (us[k] != null) best = Math.min(best, Math.abs(us[k] - semis[i]));
      if (best < Infinity) ps += clamp(1 - Math.max(0, best - 0.75) / 4, 0, 1);
    }
    let es = 0, en = 0;
    for (let i = 0; i < n; i++) {
      if (rms[i] < 0.05 && ur[i] < 0.05) continue;
      let best = 1;
      for (let k = Math.max(0, i - 5); k <= Math.min(n - 1, i + 5); k++) best = Math.min(best, Math.abs(ur[k] - rms[i]));
      es += 1 - best;
      en++;
    }
    const energy = en ? es / en : 0;
    let voicedAll = 0;
    for (let i = 0; i < n; i++) if (semis[i] != null) voicedAll++;
    const wp = pn >= 5 ? 0.75 * clamp(voicedAll / Math.max(1, n * 0.3), 0, 1) : 0;
    const pct = wp * (pn ? ps / pn : 0) + (1 - wp) * energy;
    this.result = { percent: Math.round(clamp(pct, 0, 1) * 100), kind: wp >= 0.3 ? 'pitch' : 'energy' };
    this.recommit(0.6);   // butun iz ko'rinib qoladi
    this.drawReplay();
    this.dirty = true;
    return this.result;
  }
}

// =============================================================
//  PitchTracker — mikrofon ohangini real vaqtda aniqlash
// =============================================================
let pitchyPromise = null;
function loadPitchy() {
  if (!pitchyPromise) pitchyPromise = import('pitchy').then((m) => m.PitchDetector).catch((err) => {
    console.warn('pitchy yuklanmadi, oddiy autokorrelyatsiya ishlatiladi', err);
    return null;
  });
  return pitchyPromise;
}
loadPitchy(); // fonda oldindan yuklab qo'yamiz

/** Zaxira: 3 baravar kichraytirilgan signalda normallangan autokorrelyatsiya. */
function acfPitch(buf, sr) {
  const n = Math.floor(buf.length / 3);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (buf[i * 3] + buf[i * 3 + 1] + buf[i * 3 + 2]) / 3;
  const s = sr / 3;
  const minLag = Math.floor(s / 1000), maxLag = Math.min(n - 2, Math.floor(s / 70));
  let e0 = 0;
  for (let i = 0; i < n; i++) e0 += x[i] * x[i];
  if (e0 < 1e-6) return [0, 0];
  let bestLag = 0, best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0, e1 = 0;
    for (let i = 0; i < n - lag; i++) { c += x[i] * x[i + lag]; e1 += x[i + lag] * x[i + lag]; }
    const r = c / Math.sqrt(e0 * e1 + 1e-12);
    if (r > best) { best = r; bestLag = lag; }
  }
  return bestLag ? [s / bestLag, best] : [0, 0];
}

export class PitchTracker {
  constructor() { this.timer = null; }

  /** ctx — AudioContext, source — mikrofon MediaStreamSource. onSample(t, hz|null, rms) ~50 marta/s. */
  async start(ctx, source, onSample) {
    this.stop();
    const PD = await loadPitchy();
    this.an = ctx.createAnalyser();
    this.an.fftSize = 2048;
    source.connect(this.an);
    this.source = source;
    const buf = new Float32Array(this.an.fftSize);
    const det = PD ? PD.forFloat32Array(buf.length) : null;
    if (det) det.minVolumeDecibels = -45;
    const t0 = performance.now();
    this.timer = setInterval(() => {
      this.an.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      const rms = Math.sqrt(s / buf.length);
      let hz = null;
      if (rms > 0.008) {
        const [f, clarity] = det ? det.findPitch(buf, ctx.sampleRate) : acfPitch(buf, ctx.sampleRate);
        if (clarity >= (det ? 0.8 : 0.85) && f >= 70 && f <= 1400) hz = f;
      }
      onSample((performance.now() - t0) / 1000, hz, rms);
    }, 20);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.an) { try { this.source.disconnect(this.an); } catch { /* */ } this.an = null; }
  }
}
