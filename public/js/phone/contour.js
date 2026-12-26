// =============================================================
//  Telefondagi "ohang chizig'i":
//   • ContourGraph — asl ovozning ohang chizig'i (oltin) va o'yinchi
//     ohangi (neon pushti → yashil/qizil), ohangsiz joylarda RMS ustunlari.
//     Uch qatlamli canvas: fon+asl chiziq (bir marta), o'yinchi chizig'i
//     (faqat yangi qism qo'shiladi), kursor (har kadrda faqat o'zi).
//   • PitchTracker — mikrofon ohangini telefonning o'zida ~50 marta/s
//     aniqlaydi (pitchy; bo'lmasa — oddiy autokorrelyatsiya).
// =============================================================

const hzToSemi = (hz) => 69 + 12 * Math.log2(hz / 440);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const NOTE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const COL = {
  bg: '#0d0820',
  grid: 'rgba(255,255,255,0.05)',
  octave: 'rgba(255,255,255,0.14)',
  ref: 'rgba(255,210,61,0.55)',
  refBar: 'rgba(200,200,225,0.3)',
  user: '#ff4fd8',
  userBar: 'rgba(255,79,216,0.55)',
  cursor: 'rgba(255,255,255,0.85)',
};

/** Farq (yarim ton) → rang: yaqin — yashil, uzoq — qizil. */
function diffColor(d) {
  const k = clamp((d - 1) / 3, 0, 1); // 1 yarim tongacha — to'liq yashil, 4 dan — qizil
  const r = Math.round(61 + (255 - 61) * k);
  const g = Math.round(255 - (255 - 84) * k);
  const b = Math.round(139 - (139 - 112) * k);
  return `rgb(${r},${g},${b})`;
}

export class ContourGraph {
  /** root — #contourBox (ichida canvaslar va kichik yozuvlar yaratiladi). */
  constructor(root) {
    this.root = root;
    root.innerHTML = `
      <canvas class="c-base"></canvas><canvas class="c-user"></canvas><canvas class="c-top"></canvas><canvas class="c-cur"></canvas>
      <div class="c-oct" hidden></div>
      <div class="c-hint" hidden></div>
      <div class="c-legend"><i class="l-ref"></i>asl ovoz <i class="l-user"></i>siz</div>`;
    [this.base, this.user, this.top, this.cur] = root.querySelectorAll('canvas');
    this.bctx = this.base.getContext('2d');
    this.tctx = this.top.getContext('2d');
    this.uctx = this.user.getContext('2d');
    this.cctx = this.cur.getContext('2d');
    this.octEl = root.querySelector('.c-oct');
    this.hintEl = root.querySelector('.c-hint');
    this.ref = null;
    this.span = 4;
    this.cursorT = null;
    this.drawnCursorX = null;
    this.resetUser();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
  }

  // ---------------- asl ovoz ----------------
  /** contour: { step, pitch:[Hz|null], rms:[0..1], duration } */
  setReference(contour) {
    const semis = contour.pitch.map((hz) => (hz ? hzToSemi(hz) : null));
    const voiced = semis.filter((v) => v != null);
    let lo = 55, hi = 79; // ohang yo'q bo'lsa: G3..G5 atrofi
    if (voiced.length) {
      const s = voiced.slice().sort((a, b) => a - b);
      lo = s[Math.floor(s.length * 0.03)] - 6;
      hi = s[Math.floor(s.length * 0.97)] + 6;
      const mid = (lo + hi) / 2;
      if (hi - lo < 24) { lo = mid - 12; hi = mid + 12; }
    }
    this.ref = { ...contour, semis, voicedCount: voiced.length, lo, hi };
    this.span = Math.max(this.span, contour.duration || contour.pitch.length * contour.step);
    this.drawBase();
    this.redrawUser();
  }

  clearReference() { this.ref = null; this.resetUser(); this.drawBase(); this.redrawUser(); }

  /** Vaqt o'qi uzunligi (soniya): yozish vaqti va asl ovozdan kattasi. */
  setSpan(seconds) {
    const s = Math.max(seconds || 0, this.ref ? this.ref.duration || 0 : 0, 1);
    if (Math.abs(s - this.span) < 0.01) return;
    this.span = s;
    this.drawBase();
    this.redrawUser();
  }

  // ---------------- o'lcham ----------------
  resize() {
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5); // eski telefonlarda ham yengil
    this.w = r.width; this.h = r.height; this.dpr = dpr;
    for (const c of [this.base, this.user, this.top, this.cur]) {
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
    }
    for (const g of [this.bctx, this.uctx, this.tctx, this.cctx]) g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawnCursorX = null;
    this.drawBase();
    this.redrawUser();
  }

  x(t) { return 4 + (t / this.span) * (this.w - 8); }
  y(semi) {
    const lo = this.ref ? this.ref.lo : 55, hi = this.ref ? this.ref.hi : 79;
    return 8 + (1 - (semi - lo) / (hi - lo)) * (this.h - 30);
  }
  barH(v) { return clamp(v, 0, 1) * (this.h - 30) * 0.45; }
  get floor() { return this.h - 22; }

  drawBase() {
    const g = this.bctx;
    if (!this.w) return;
    g.clearRect(0, 0, this.w, this.h);
    this.tctx.clearRect(0, 0, this.w, this.h);
    g.fillStyle = COL.bg;
    g.fillRect(0, 0, this.w, this.h);
    if (!this.ref) return;
    const { lo, hi } = this.ref;
    // gorizontal chiziqlar: har yarim ton (xira), har oktava (C) — yorqinroq va yozuv bilan
    g.font = '600 9px system-ui, sans-serif';
    for (let s = Math.ceil(lo); s <= hi; s++) {
      const y = Math.round(this.y(s)) + 0.5;
      const oct = s % 12 === 0;
      g.strokeStyle = oct ? COL.octave : COL.grid;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(0, y); g.lineTo(this.w, y); g.stroke();
      if (oct) { g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillText(`${NOTE[s % 12]}${Math.floor(s / 12) - 1}`, 4, y - 2); }
    }
    const { step, semis, rms } = this.ref;
    // ohangsiz joylar: asl ovoz kuchi (RMS) to'lqini — xira kulrang maydon; uning chegarasi
    // o'yinchi ustunlari USTIDAN (alohida qatlamda) chiziladi — moslik ko'rinib tursin
    const t = this.tctx;
    t.strokeStyle = 'rgba(235,235,255,0.7)';
    t.lineWidth = 1.5;
    t.lineJoin = 'round';
    for (let i = 0; i < rms.length;) {
      if (semis[i] != null || rms[i] < 0.06) { i++; continue; }
      let e = i;
      while (e < rms.length && semis[e] == null && rms[e] >= 0.06) e++;
      const x0 = this.x(i * step), x1 = this.x(e * step);
      g.fillStyle = COL.refBar;
      g.beginPath(); g.moveTo(x0, this.floor);
      t.beginPath(); t.moveTo(x0, this.floor);
      for (let k = i; k < e; k++) {
        const px = this.x((k + 0.5) * step), py = this.floor - this.barH(rms[k]);
        g.lineTo(px, py); t.lineTo(px, py);
      }
      g.lineTo(x1, this.floor); g.closePath(); g.fill();
      t.lineTo(x1, this.floor); t.stroke();
      i = e;
    }
    // asl ohang chizig'i: qalin, yarim shaffof oltin
    g.strokeStyle = COL.ref;
    g.lineWidth = 7;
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
    // vaqt o'qi
    g.fillStyle = 'rgba(255,255,255,0.3)';
    for (let t = 1; t < this.span; t++) g.fillRect(Math.round(this.x(t)), this.floor + 2, 1, 4);
  }

  // ---------------- kursor ----------------
  /** t — soniya yoki null (yashirish). Faqat kursor qatlami qayta chiziladi. */
  setCursor(t) { this.cursorT = t; }

  drawCursor() {
    const t = this.cursorT;
    const x = t == null || !this.w ? null : Math.round(this.x(clamp(t, 0, this.span)));
    if (x === this.drawnCursorX) return;
    const g = this.cctx;
    if (this.drawnCursorX != null) g.clearRect(this.drawnCursorX - 8, 0, 16, this.h);
    this.drawnCursorX = x;
    if (x == null) return;
    g.fillStyle = COL.cursor;
    g.fillRect(x - 1, 4, 2, this.floor - 2);
    g.beginPath(); g.arc(x, 6, 4, 0, Math.PI * 2); g.fill();
  }

  // ---------------- o'yinchi chizig'i ----------------
  resetUser() {
    this.pts = [];          // { t, semi (silliq, siljitilmagan) | null, rms, bar }
    this.rawWin = [];       // median filtr uchun so'nggi 5 ta xom qiymat
    this.ema = null;
    this.offset = 0;        // oktava siljishi (±12)
    this.octDecided = false;
    this.pairs = [];        // oktava tanlash: [user, ref]
    this.userRmsMax = 0.04;
    this.lastHintAt = 0;
    this.result = null;
    if (this.octEl) this.octEl.hidden = true;
    if (this.hintEl) this.hintEl.hidden = true;
    if (this.uctx && this.w) this.uctx.clearRect(0, 0, this.w, this.h);
  }

  /** Asl ohang (yarim ton) t vaqtda, ±2 kadr ichida eng yaqini. */
  refAt(t) {
    if (!this.ref) return null;
    const i = Math.round(t / this.ref.step);
    for (const d of [0, -1, 1, -2, 2]) {
      const v = this.ref.semis[i + d];
      if (v != null) return v;
    }
    return null;
  }

  /** Yangi o'lchov (har ~20 ms): t — yozish boshidan soniya, hz — ohang yoki null, rms — xom. */
  addUser(t, hz, rms) {
    // 5 nuqtali median filtr (faqat ohangli nuqtalar), keyin yengil silliqlash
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
    const p = { t, semi, rms, bar: semi == null && rms > 0.012 ? rms / this.userRmsMax : 0 };
    this.pts.push(p);

    // oktava: yozuvning boshida (kamida 0.5 s) asl chiziqqa eng yaqin siljish tanlanadi
    if (!this.octDecided && this.ref && this.ref.voicedCount) {
      const r = this.refAt(t);
      if (semi != null && r != null) this.pairs.push([semi, r]);
      if (t >= 0.5 && this.pairs.length >= 4) this.decideOctave();
    }
    this.drawUserPoint(this.pts.length - 1);
    this.updateHint(p);
  }

  decideOctave() {
    let best = 0, bestErr = Infinity;
    for (const off of [-12, 0, 12]) {
      const errs = this.pairs.map(([u, r]) => Math.abs(u + off - r)).sort((a, b) => a - b);
      const med = errs[errs.length >> 1];
      if (med < bestErr - 0.5 || (off === 0 && med <= bestErr + 0.5)) { bestErr = med; best = off; }
    }
    this.octDecided = true;
    if (best !== this.offset) {
      this.offset = best;
      this.redrawUser();
    }
    this.octEl.textContent = best > 0 ? '+1 okt' : best < 0 ? '−1 okt' : '';
    this.octEl.hidden = !best;
  }

  drawUserPoint(i) {
    const g = this.uctx;
    if (!this.w) return;
    const p = this.pts[i], prev = this.pts[i - 1];
    if (p.bar > 0) {
      // ohangsiz ovoz: o'yinchi ovoz kuchi — pushti ustun
      const h = this.barH(p.bar);
      const step = prev ? Math.max(0.012, p.t - prev.t) : 0.02;
      const w = Math.max(1, (this.x(step) - this.x(0)) * 0.8);
      g.fillStyle = COL.userBar;
      g.fillRect(this.x(p.t) - w / 2, this.floor - h, w, h);
    }
    if (p.semi == null || !prev || prev.semi == null || p.t - prev.t > 0.08) return;
    const a = prev.semi + this.offset, b = p.semi + this.offset;
    const r = this.refAt(p.t);
    g.strokeStyle = r == null ? COL.user : diffColor(Math.abs(b - r));
    g.lineWidth = 3.5;
    g.lineCap = 'round';
    g.shadowColor = g.strokeStyle;
    g.shadowBlur = 6;
    g.beginPath();
    g.moveTo(this.x(prev.t), this.y(a));
    g.lineTo(this.x(p.t), this.y(b));
    g.stroke();
    g.shadowBlur = 0;
  }

  redrawUser() {
    if (!this.uctx || !this.w) return;
    this.uctx.clearRect(0, 0, this.w, this.h);
    for (let i = 0; i < this.pts.length; i++) this.drawUserPoint(i);
  }

  updateHint(p) {
    const now = performance.now();
    if (now - this.lastHintAt < 120) return;
    this.lastHintAt = now;
    const r = this.refAt(p.t);
    if (p.semi == null || r == null || !this.octDecided) { this.hintEl.hidden = true; return; }
    const d = r - (p.semi + this.offset);
    if (Math.abs(d) < 2) { this.hintEl.hidden = true; return; }
    this.hintEl.textContent = d > 0 ? '↑ balandroq' : '↓ pastroq';
    this.hintEl.className = 'c-hint ' + (d > 0 ? 'up' : 'down');
    const x = clamp(this.x(p.t) + 10, 0, this.w - 90);
    const y = clamp(this.y(p.semi + this.offset) - 12, 0, this.h - 40);
    this.hintEl.style.transform = `translate(${x}px, ${y}px)`;
    this.hintEl.hidden = false;
  }

  /** Yozish tugadi: kichik "moslik" foizi (faqat ma'lumot uchun). */
  finishUser() {
    this.hintEl.hidden = true;
    if (!this.octDecided && this.pairs.length) this.decideOctave();
    if (!this.ref || !this.pts.length) return (this.result = null);
    const { step, semis, rms } = this.ref;
    const T = this.pts[this.pts.length - 1].t;
    const n = Math.min(semis.length, Math.floor(T / step) + 1);
    // o'yinchi qiymatlarini asl kadrlar to'riga joylash
    const us = new Array(n).fill(null), ur = new Array(n).fill(0);
    for (const p of this.pts) {
      const i = Math.round(p.t / step);
      if (i < 0 || i >= n) continue;
      if (p.semi != null) us[i] = p.semi + this.offset;
      ur[i] = Math.max(ur[i], p.rms / this.userRmsMax);
    }
    // ohang: har ohangli asl kadr uchun ±140 ms ichidagi eng yaqin o'yinchi nuqtasi
    let ps = 0, pn = 0;
    for (let i = 0; i < n; i++) {
      if (semis[i] == null) continue;
      pn++;
      let best = Infinity;
      for (let k = Math.max(0, i - 7); k <= Math.min(n - 1, i + 7); k++) if (us[k] != null) best = Math.min(best, Math.abs(us[k] - semis[i]));
      if (best < Infinity) ps += clamp(1 - Math.max(0, best - 0.75) / 4, 0, 1);
    }
    // ovoz kuchi: to'lqinlar farqi (±60 ms siljishga chidamli)
    let es = 0, en = 0;
    for (let i = 0; i < n; i++) {
      if (rms[i] < 0.05 && ur[i] < 0.05) continue;
      let best = 1;
      for (let k = Math.max(0, i - 5); k <= Math.min(n - 1, i + 5); k++) best = Math.min(best, Math.abs(ur[k] - rms[i]));
      es += 1 - best;
      en++;
    }
    const energy = en ? es / en : 0;
    // ohang og'irligi asl ovozdagi ohangli qism ulushiga bog'liq (baqiriqlarda asosan ovoz kuchi)
    let voicedAll = 0;
    for (let i = 0; i < n; i++) if (semis[i] != null) voicedAll++;
    const wp = pn >= 5 ? 0.75 * clamp(voicedAll / Math.max(1, n * 0.3), 0, 1) : 0;
    const pct = wp * (pn ? ps / pn : 0) + (1 - wp) * energy;
    this.result = { percent: Math.round(clamp(pct, 0, 1) * 100), kind: wp >= 0.3 ? 'pitch' : 'energy' };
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
