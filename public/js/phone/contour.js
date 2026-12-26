// =============================================================
//  Telefondagi "ovoz to'lqini ustma-ust" grafigi.
//   • WaveGraph — neon ramkali monitor. Asl ovoz to'lqini (har 40 ms —
//     bitta ustun, balandligi = RMS) xira moviy bo'lib oldindan chizilgan.
//     Yozish paytida o'yinchining ovoz kuchi kursor joyida asl ustun
//     USTIGA chiziladi; rangi moslikni ko'rsatadi (yashil / sariq / qizil).
//     Ramka va asl to'lqin offscreen canvas'larda bir marta chiziladi,
//     har kadrda faqat yangi o'yinchi ustunlari qo'shiladi.
//   • Temp ko'rsatkichi — oxirgi 1 s dagi o'yinchi va asl RMS orasidagi
//     siljish (±400 ms, korrelyatsiya), har 200 ms da.
//   • LevelTracker — mikrofon RMS ini har 20 ms da o'lchaydi.
// =============================================================

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const C = {
  bg: '#120a24',
  pink: '#ff4fa3',
  cyan: '#3de0ff',
  gold: '#ffd24a',
  good: '#3dffb0',   // asl ustunga yaqin (±25%)
  low: '#ffd24a',    // ovoz yetmayapti
  over: '#ff3d6e',   // oshib ketdi / asl jim joyda gapirildi / asl tugagach
};

const FRAME = 0.02;          // RMS qadami (kontur JSON bilan bir xil)
const BAR = 0.04;            // bitta ustun = 40 ms
const PER = BAR / FRAME;     // ustundagi kadrlar soni
const SIL_REF = 0.06;        // asl ovoz "jim" chegarasi (0..1 normallangan)
const SIL_USER = 0.06;       // o'yinchi (normallangandan keyin) jim chegarasi
const SIL_RAW = 0.004;       // mikrofon xom RMS: shovqin chegarasi
const VOICE_RAW = 0.006;     // shundan baland — gapiryapti
const CAL_VOICED = 25;       // o'yinchi ovozining birinchi 0.5 s i (25 kadr) — ovoz darajasini moslash
const TEMPO_WIN = 1.0;       // temp: oxirgi 1 s
const TEMPO_MAX_LAG = 20;    // ±20 kadr = ±400 ms
const TEMPO_THRESH = 6;      // 6 kadr = 120 ms dan katta → orqada / shoshilyapti

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = Array.from(arr).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

function maxOf(arr) {
  let m = 0;
  for (const v of arr) if (v > m) m = v;
  return m;
}

/** Kadrlardan 40 ms ustun: ichidagi kadrlarning RMS i. */
function barFrom(frames, b) {
  let s = 0, n = 0;
  for (let k = 0; k < PER; k++) {
    const v = frames[b * PER + k];
    if (v != null) { s += v * v; n++; }
  }
  return n ? Math.sqrt(s / n) : 0;
}

/** Pearson korrelyatsiyasi: o'yinchi u[j] ↔ asl r[j - lag]. */
function corrAt(u, r, j0, j1, lag) {
  let n = 0, su = 0, sr = 0;
  for (let j = j0; j < j1; j++) { su += u[j] || 0; sr += r[j - lag] || 0; n++; }
  if (n < 5) return null;
  const mu = su / n, mr = sr / n;
  let c = 0, eu = 0, er = 0;
  for (let j = j0; j < j1; j++) {
    const a = (u[j] || 0) - mu, b = (r[j - lag] || 0) - mr;
    c += a * b; eu += a * a; er += b * b;
  }
  if (eu < 1e-12 || er < 1e-9) return null;
  return c / Math.sqrt(eu * er);
}

/** Eng yaxshi siljish (kadrlarda): musbat → o'yinchi kechikyapti. */
function bestLag(u, r, j0, j1, maxLag, center = 0) {
  let best = null, bestC = -Infinity;
  for (let L = center - maxLag; L <= center + maxLag; L++) {
    const c = corrAt(u, r, j0, j1, L);
    if (c == null) continue;
    if (c > bestC + 1e-9 || (Math.abs(c - bestC) <= 1e-9 && Math.abs(L) < Math.abs(best))) { bestC = c; best = L; }
  }
  return best == null ? null : { lag: best, corr: bestC };
}

export class WaveGraph {
  /** root — #contourBox. onTempo(state): 'behind' | 'ok' | 'ahead' | null. */
  constructor(root, { onTempo } = {}) {
    this.root = root;
    this.onTempo = onTempo || (() => {});
    root.innerHTML = '<canvas class="c-main"></canvas>';
    this.cv = root.querySelector('canvas');
    this.g = this.cv.getContext('2d');
    const off = () => document.createElement('canvas');
    this.stat = off();   // fon, ramka, sarlavha, asl to'lqin (xira), oltin chiziq
    this.lit = off();    // asl to'lqin — yorqin (tinglashda kursor ortida)
    this.user = off();   // o'yinchi ustunlari (faqat yangilari qo'shiladi)
    this.ref = null;
    this.span = 4;
    this.meta = { round: '', title: '' };
    this.phase = 'idle'; // idle | listen | countdown | record | done
    this.count = 0;
    this.cursorT = null;
    this.resetUser();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(root);
  }

  // ---------------- tashqi boshqaruv ----------------
  /** contour: { step, rms:[0..1], duration } — pitch ishlatilmaydi. */
  setReference(contour) {
    const step = contour.step || FRAME;
    const dur = contour.duration || contour.rms.length * step;
    const nF = Math.max(1, Math.round(dur / FRAME));
    const frames = new Float32Array(nF);
    for (let i = 0; i < nF; i++) frames[i] = contour.rms[Math.min(contour.rms.length - 1, Math.round((i * FRAME) / step))] || 0;
    const fm = Math.max(1e-6, maxOf(frames));
    for (let i = 0; i < nF; i++) frames[i] /= fm;
    const bars = new Float32Array(Math.ceil(dur / BAR));
    for (let b = 0; b < bars.length; b++) bars[b] = barFrom(frames, b);
    const bm = Math.max(1e-6, maxOf(bars));
    for (let b = 0; b < bars.length; b++) bars[b] /= bm;
    this.ref = { frames, bars, duration: dur };
    this.span = Math.max(this.span, dur);
    this.drawStatic();
    this.redrawUser();
  }

  clearReference() { this.ref = null; this.resetUser(); this.drawStatic(); }

  setSpan(seconds) {
    const s = Math.max(seconds || 0, this.ref ? this.ref.duration : 0, 1);
    if (Math.abs(s - this.span) < 0.01) return;
    this.span = s;
    this.drawStatic();
    this.redrawUser();
  }

  setMeta(round, title) {
    if (round === this.meta.round && title === this.meta.title) return;
    this.meta = { round: round || '', title: title || '' };
    this.drawStatic();
  }

  setPhase(p) { this.phase = p; }
  setCountdown(n) { this.count = n; }
  setCursor(t) { this.cursorT = t; }

  // ---------------- o'lcham va koordinatalar ----------------
  resize() {
    const r = this.root.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.w = r.width; this.h = r.height;
    for (const c of [this.cv, this.stat, this.lit, this.user]) {
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.px0 = 14; this.px1 = this.w - 14;
    this.py0 = 44; this.py1 = this.h - 14;
    this.drawStatic();
    this.redrawUser();
  }

  x(t) { return this.px0 + (clamp(t, 0, this.span) / this.span) * (this.px1 - this.px0); }
  get midY() { return (this.py0 + this.py1) / 2; }
  half(v) { return Math.max(0.75, clamp(v, 0, 1.08) * (this.py1 - this.py0) * 0.46); }

  /** b-ustun: o'rtadan yuqori-pastga simmetrik. */
  bar(g, b, v, color) {
    const x0 = this.x(b * BAR), x1 = this.x((b + 1) * BAR);
    if (x1 <= x0) return;
    const gap = x1 - x0 > 3 ? 1 : 0.4;
    const hh = this.half(v);
    g.fillStyle = color;
    g.fillRect(x0 + gap / 2, this.midY - hh, Math.max(0.6, x1 - x0 - gap), hh * 2);
  }

  // ---------------- statik qatlamlar (bir marta) ----------------
  drawStatic() {
    if (!this.w) return;
    const g = this.stat.getContext('2d');
    const { w, h } = this;
    g.clearRect(0, 0, w, h);
    roundRect(g, 2, 2, w - 4, h - 4, 18);
    g.fillStyle = C.bg;
    g.fill();
    // neon ramka: yonlar — moviy, yuqori/past — pushti
    g.save();
    g.lineWidth = 2.5;
    g.shadowBlur = 8;
    g.shadowColor = C.cyan; g.strokeStyle = C.cyan;
    roundRect(g, 3, 3, w - 6, h - 6, 17);
    g.stroke();
    g.shadowColor = C.pink; g.strokeStyle = C.pink;
    g.beginPath(); g.moveTo(22, 3); g.lineTo(w - 22, 3); g.moveTo(22, h - 3); g.lineTo(w - 22, h - 3);
    g.stroke();
    g.restore();
    // sarlavha: raund (chapda) va ovoz nomi (o'rtada, oltin)
    g.save();
    g.textBaseline = 'middle';
    let left = 14;
    if (this.meta.round) {
      g.font = '800 12px system-ui, sans-serif';
      const tw = g.measureText(this.meta.round).width + 18;
      roundRect(g, 12, 11, tw, 22, 11);
      g.fillStyle = 'rgba(255,79,163,0.16)'; g.fill();
      g.strokeStyle = C.pink; g.lineWidth = 1.5; g.stroke();
      g.fillStyle = '#ffd6ea';
      g.fillText(this.meta.round, 21, 22.5);
      left = 12 + tw + 8;
    }
    if (this.meta.title) {
      g.font = '900 16px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = C.gold;
      // markazda; sig'masa — raund yorlig'idan o'ngdagi joyga qisqartiriladi
      const maxW = w - 14 - left;
      let t = this.meta.title;
      while (t.length > 3 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
      if (t !== this.meta.title) t = t.trimEnd() + '…';
      const tw = g.measureText(t).width;
      const cx = clamp(w / 2, left + tw / 2, w - 14 - tw / 2);
      g.fillText(t, cx, 22.5);
    }
    g.restore();
    // o'rta chiziq
    g.fillStyle = 'rgba(61,224,255,0.14)';
    g.fillRect(this.px0, Math.round(this.midY) - 0.5, this.px1 - this.px0, 1);
    // asl to'lqin: xira (stat) va yorqin (lit)
    const lg = this.lit.getContext('2d');
    lg.clearRect(0, 0, w, h);
    if (this.ref) {
      const { bars } = this.ref;
      for (let b = 0; b < bars.length; b++) {
        this.bar(g, b, bars[b], 'rgba(61,224,255,0.35)');
        this.bar(lg, b, bars[b], 'rgba(61,224,255,0.95)');
      }
    }
  }

  // ---------------- o'yinchi qatlami ----------------
  resetUser() {
    const hadTempo = this.tempoState;
    this.uFrames = [];       // xom RMS, 20 ms kadrlar
    this.uBars = [];         // xom RMS, tugagan 40 ms ustunlar
    this.drawnBars = 0;      // nechta ustun "user" canvas'iga chizilgan
    this.gain = null;        // birinchi 0.5 s dan keyin aniqlanadi
    this.rawMax = 0;
    this.lastT = 0;
    this.tempoLags = [];
    this.tempoState = null;
    this.tempoAt = 0;
    this.result = null;
    if (this.w) this.user.getContext('2d').clearRect(0, 0, this.w, this.h);
    if (hadTempo) this.onTempo(null);
  }

  /** t — yozish boshidan soniyalar, rms — mikrofon xom RMS. */
  addUser(t, rms) {
    if (!this.ref || t < 0) return;
    const fi = Math.round(t / FRAME);
    while (this.uFrames.length < fi) this.uFrames.push(this.uFrames.length ? this.uFrames[this.uFrames.length - 1] : 0);
    this.uFrames[fi] = rms;
    if (rms > this.rawMax) this.rawMax = rms;
    this.lastT = t;
    const done = Math.floor(t / BAR);
    while (this.uBars.length < done) this.uBars.push(barFrom(this.uFrames, this.uBars.length));
    if (this.gain == null) this.calibrate(t);
    this.paintNewBars();
    if (t - this.tempoAt >= 0.2) { this.tempoAt = t; this.updateTempo(); }
  }

  /** Mikrofon sezgirligi har xil: o'yinchi ovoz darajasi asl ovozga moslanadi. */
  calibrate(t, force = false) {
    const voiced = this.uFrames.filter((v) => v >= VOICE_RAW);
    if (!force && voiced.length < CAL_VOICED && t < 2) return;
    if (!voiced.length) {
      this.gain = 1 / Math.max(0.05, this.rawMax);
    } else {
      // o'yinchi gapirgan kadrlar asl ovozning AYNAN o'sha joyi bilan solishtiriladi:
      // avval siljish (±400 ms) topiladi — kechikib boshlasa ham to'g'ri moslanadi
      const { frames } = this.ref;
      const U = this.uFrames;
      const fit = bestLag(U, frames, 0, U.length, TEMPO_MAX_LAG);
      const lag = fit && fit.corr >= 0.3 ? fit.lag : 0;
      const us = [], rs = [];
      for (let j = 0; j < U.length; j++) {
        if (U[j] < VOICE_RAW) continue;
        const r = frames[j - lag] || 0;
        if (r < SIL_REF) continue;   // asl jim joyda gapirgan — moslashga kirmaydi
        us.push(U[j]); rs.push(r);
      }
      let userLoud, refLoud;
      if (us.length >= 8) { userLoud = percentile(us, 0.6); refLoud = percentile(rs, 0.6); }
      else { userLoud = percentile(voiced, 0.85); refLoud = percentile(Array.from(frames).filter((v) => v >= SIL_REF), 0.85) || 0.6; }
      this.gain = clamp(refLoud / Math.max(1e-4, userLoud), 1, 150);
    }
    this.redrawUser(); // vaqtincha pushti ustunlar endi moslik rangida
  }

  /** Ustun rangi: asl ustunga nisbatan. */
  barColor(b, v) {
    if (!this.ref || b * BAR >= this.ref.duration) return C.over; // asl tugagach
    const r = this.ref.bars[b] || 0;
    if (r < SIL_REF) return C.over;                                // asl jim joyda gapirildi
    const k = v / r;
    if (k < 0.75) return C.low;                                    // yetmayapti
    if (k > 1.25) return C.over;                                   // oshib ketdi
    return C.good;
  }

  /** b-ustunning normallangan qiymati (jim bo'lsa null). */
  userVal(b) {
    const raw = this.uBars[b];
    if (raw == null || raw < SIL_RAW) return null;
    if (this.gain == null) return clamp((raw / Math.max(1e-4, this.rawMax)) * 0.8, 0, 1); // vaqtincha
    const v = raw * this.gain;
    return v < SIL_USER ? null : v;
  }

  paintNewBars() {
    if (!this.w) return;
    const g = this.user.getContext('2d');
    for (let b = this.drawnBars; b < this.uBars.length; b++) {
      const v = this.userVal(b);
      if (v == null) continue;
      this.bar(g, b, v, this.gain == null ? C.pink : this.barColor(b, v));
    }
    this.drawnBars = this.uBars.length;
  }

  redrawUser() {
    if (!this.w) return;
    this.user.getContext('2d').clearRect(0, 0, this.w, this.h);
    this.drawnBars = 0;
    this.paintNewBars();
  }

  // ---------------- temp ----------------
  updateTempo() {
    const j1 = this.uFrames.length;
    const j0 = Math.max(0, j1 - Math.round(TEMPO_WIN / FRAME));
    let voiced = 0;
    for (let j = j0; j < j1; j++) if (this.uFrames[j] >= VOICE_RAW) voiced++;
    let recent = 0;   // hozir gapiryaptimi (oxirgi 100 ms)
    for (let j = Math.max(0, j1 - 5); j < j1; j++) if (this.uFrames[j] >= VOICE_RAW) recent++;
    let st = this.tempoState;  // jim paytda oldingi holat qoladi
    if (voiced >= 15 && recent >= 3) {
      // ±400 ms oynasi oldingi siljish atrofida "yuradi" — asta-sekin orqada qolish ham kuzatiladi
      const center = this.tempoLags.length ? clamp(Math.round(percentile(this.tempoLags, 0.5)), -2 * TEMPO_MAX_LAG, 2 * TEMPO_MAX_LAG) : 0;
      const res = bestLag(this.uFrames, this.ref.frames, j0, j1, TEMPO_MAX_LAG, center);
      if (res && res.corr >= 0.3) {
        this.tempoLags.push(res.lag);
        if (this.tempoLags.length > 3) this.tempoLags.shift();
        const lag = percentile(this.tempoLags, 0.5);
        st = lag > TEMPO_THRESH ? 'behind' : lag < -TEMPO_THRESH ? 'ahead' : 'ok';
      }
    }
    // asl ovoz tugagach ham gapirilsa — aniq orqada
    if (this.lastT > this.ref.duration + 0.15 && recent >= 3) st = 'behind';
    if (st !== this.tempoState) { this.tempoState = st; this.onTempo(st); }
  }

  // ---------------- kadr ----------------
  frame() {
    if (!this.w) return;
    const g = this.g;
    g.clearRect(0, 0, this.w, this.h);
    g.drawImage(this.stat, 0, 0, this.w, this.h);
    const t = this.cursorT;
    if (this.phase === 'listen') {
      if (t != null) {
        // tinglash: kursor ortidagi asl ustunlar yorqinlashadi
        const cx = this.x(t);
        g.save();
        g.beginPath(); g.rect(0, 0, cx, this.h); g.clip();
        g.drawImage(this.lit, 0, 0, this.w, this.h);
        g.restore();
        this.drawCursor(cx, C.cyan);
      }
      this.drawEnd();
      return;
    }
    g.drawImage(this.user, 0, 0, this.w, this.h);
    this.drawEnd();
    if (this.phase === 'record' && t != null) this.drawCursor(this.x(t), '#ffffff');
    if (this.phase === 'countdown' && this.count) this.drawCountdown();
  }

  /** Asl ovoz tugagan joy — oltin chiziq (o'yinchi ustunlari ustida). */
  drawEnd() {
    if (!this.ref) return;
    this.g.fillStyle = C.gold;
    this.g.fillRect(Math.round(this.x(this.ref.duration)) - 1, this.py0 - 2, 2, this.py1 - this.py0 + 4);
  }

  drawCursor(cx, color) {
    this.g.fillStyle = color;
    this.g.fillRect(Math.round(cx) - 1, this.py0 - 4, 2, this.py1 - this.py0 + 8);
  }

  drawCountdown() {
    const g = this.g;
    g.save();
    g.fillStyle = 'rgba(18,10,36,0.6)';
    g.fillRect(this.px0, this.py0, this.px1 - this.px0, this.py1 - this.py0);
    g.font = `900 ${Math.round((this.py1 - this.py0) * 0.6)}px system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 4; g.strokeStyle = C.pink;
    g.strokeText(String(this.count), this.w / 2, this.midY + 4);
    g.fillStyle = '#fff';
    g.fillText(String(this.count), this.w / 2, this.midY + 4);
    g.restore();
  }

  // ---------------- natija ----------------
  /** Yozish tugadi: "Temp mosligi" foizi. */
  finishUser() {
    if (!this.ref || !this.uFrames.length) return (this.result = null);
    if (this.gain == null) this.calibrate(this.lastT, true);
    const nb = Math.ceil(this.uFrames.length / PER);     // oxirgi to'liqmas ustun ham
    while (this.uBars.length < nb) this.uBars.push(barFrom(this.uFrames, this.uBars.length));
    this.paintNewBars();

    const R = this.ref.frames, U = this.uFrames;
    const activeLen = (arr, th) => {
      let a = -1, z = -1;
      for (let i = 0; i < arr.length; i++) if (arr[i] >= th) { if (a < 0) a = i; z = i; }
      return a < 0 ? 0 : z - a + 1;
    };
    // 1) shakl: butun yozuv bo'yicha eng yaxshi siljishdagi korrelyatsiya
    const best = bestLag(U, R, 0, Math.max(R.length, U.length), TEMPO_MAX_LAG);
    const shape = best ? clamp(best.corr, 0, 1) : 0;
    // 2) siljish: 120 ms gacha jarimasiz, 520 ms da 0
    const lagMs = best ? Math.abs(best.lag) * FRAME * 1000 : 520;
    const lagScore = clamp(1 - Math.max(0, lagMs - 120) / 400, 0, 1);
    // 3) davomiylik: ovozli qism uzunliklari nisbati
    const ra = activeLen(R, SIL_REF), ua = activeLen(U, VOICE_RAW);
    const durScore = ra && ua ? Math.min(ra, ua) / Math.max(ra, ua) : 0;
    // 4) ustunlar: yashil — 1, sariq/qizil (asl ovozli joyda) — 0.4, yetmay qolgan yoki ortiqcha — 0
    let bs = 0, bn = 0;
    const n = Math.max(this.ref.bars.length, this.uBars.length);
    for (let b = 0; b < n; b++) {
      const r = b * BAR < this.ref.duration ? this.ref.bars[b] || 0 : 0;
      const v = this.userVal(b);
      if (r < SIL_REF && v == null) continue;
      bn++;
      if (v == null) continue;
      bs += this.barColor(b, v) === C.good ? 1 : r >= SIL_REF ? 0.4 : 0;
    }
    const barScore = bn ? bs / bn : 0;
    const pct = 0.35 * shape + 0.25 * barScore + 0.2 * durScore + 0.2 * lagScore;
    this.result = {
      percent: Math.round(clamp(pct, 0, 1) * 100),
      lagMs: best ? best.lag * FRAME * 1000 : null,
      parts: { shape, barScore, durScore, lagScore },
    };
    return this.result;
  }
}

// =============================================================
//  LevelTracker — mikrofon ovoz kuchi (RMS), har 20 ms
// =============================================================
export class LevelTracker {
  constructor() { this.timer = null; }

  /** ctx — AudioContext, source — mikrofon MediaStreamSource. onSample(rms) ~50 marta/s. */
  start(ctx, source, onSample) {
    this.stop();
    this.an = ctx.createAnalyser();
    this.an.fftSize = 2048;
    source.connect(this.an);
    this.source = source;
    const buf = new Float32Array(this.an.fftSize);
    this.timer = setInterval(() => {
      this.an.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      onSample(Math.sqrt(s / buf.length));
    }, 20);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.an) { try { this.source.disconnect(this.an); } catch { /* */ } this.an = null; }
  }
}
