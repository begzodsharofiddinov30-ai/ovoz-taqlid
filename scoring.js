// =============================================================
//  scoring.js — asl ovoz va o'yinchi yozuvini solishtirib 0..100 ball beradi
//
//  Kiruvchi ma'lumot: mono PCM (Float32Array yoki Int16Array), config.scoring.sampleRate chastotada.
//  Bosqichlar:
//    1) jimlik tekshiruvi
//    2) boshi va oxiridagi jimlikni kesish, balandlikni normallashtirish
//    3) xususiyatlar: ohang konturi (pitchy), RMS envelope, ritm, spektral profil
//    4) DTW bilan solishtirish, og'irliklar bo'yicha yig'ish (config.js)
// =============================================================

const config = require('./config');

const S = config.scoring;

// ---------- pitchy (ESM paket) — dinamik import ----------
let PitchDetector = null;
const ready = import('pitchy')
  .then((m) => { PitchDetector = m.PitchDetector; })
  .catch((err) => {
    console.warn('[scoring] pitchy yuklanmadi, oddiy autokorrelyatsiya ishlatiladi:', err.message);
  });

// ---------- yordamchi funksiyalar ----------
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

function toFloat32(pcm) {
  if (pcm instanceof Float32Array) return pcm;
  if (pcm instanceof Int16Array) {
    const out = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
    return out;
  }
  // Buffer / ArrayBuffer -> Int16 deb qabul qilamiz
  let ab;
  if (pcm instanceof ArrayBuffer) ab = pcm;
  else if (ArrayBuffer.isView(pcm)) ab = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
  else throw new Error("Noma'lum audio formati");
  return toFloat32(new Int16Array(ab, 0, Math.floor(ab.byteLength / 2)));
}

function median(arr) {
  if (!arr.length) return 0;
  const s = Array.from(arr).sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function mean(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function frameRms(x, frame, hop) {
  const n = Math.max(1, Math.floor((x.length - frame) / hop) + 1);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    const o = f * hop;
    const end = Math.min(x.length, o + frame);
    for (let i = o; i < end; i++) s += x[i] * x[i];
    out[f] = Math.sqrt(s / Math.max(1, end - o));
  }
  return out;
}

function smooth(arr, radius) {
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    let s = 0, c = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < arr.length) { s += arr[j]; c++; }
    }
    out[i] = s / c;
  }
  return out;
}

// Ketma-ketlikni n nuqtaga chiziqli qayta namunalash
function resampleLinear(arr, n) {
  const out = new Float32Array(n);
  if (arr.length === 0) return out;
  if (arr.length === 1) { out.fill(arr[0]); return out; }
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * (arr.length - 1);
    const i0 = Math.floor(t);
    const i1 = Math.min(arr.length - 1, i0 + 1);
    const f = t - i0;
    out[i] = arr[i0] * (1 - f) + arr[i1] * f;
  }
  return out;
}

// Uzun ketma-ketlikni o'rtacha qiymatlar bilan siqish (DTW tezligi uchun)
function shrink(arr, maxLen) {
  if (arr.length <= maxLen) return Float32Array.from(arr);
  const out = new Float32Array(maxLen);
  const step = arr.length / maxLen;
  for (let i = 0; i < maxLen; i++) {
    const a = Math.floor(i * step);
    const b = Math.max(a + 1, Math.floor((i + 1) * step));
    let s = 0;
    for (let j = a; j < b; j++) s += arr[j];
    out[i] = s / (b - a);
  }
  return out;
}

function pearson(a, b) {
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  if (da < 1e-12 || db < 1e-12) return 0;
  return num / Math.sqrt(da * db);
}

// ---------- DTW (Sakoe-Chiba oynasi bilan) ----------
// Qaytaradi: yo'l bo'ylab o'rtacha masofa
function dtw(a, b, dist = (x, y) => Math.abs(x - y), bandFrac = S.dtwBand) {
  const n = a.length, m = b.length;
  if (!n || !m) return Infinity;
  const band = Math.max(Math.abs(n - m) + 2, Math.ceil(bandFrac * Math.max(n, m)));
  let prevC = new Float64Array(m + 1).fill(Infinity);
  let prevL = new Int32Array(m + 1);
  let curC = new Float64Array(m + 1);
  let curL = new Int32Array(m + 1);
  prevC[0] = 0;
  for (let i = 1; i <= n; i++) {
    curC.fill(Infinity);
    curL.fill(0);
    // i-qatorga mos markaz (uzunliklar har xil bo'lsa diagonal bo'yicha)
    const center = Math.round((i * m) / n);
    const jFrom = Math.max(1, center - band);
    const jTo = Math.min(m, center + band);
    for (let j = jFrom; j <= jTo; j++) {
      const d = dist(a[i - 1], b[j - 1]);
      let best = prevC[j - 1], len = prevL[j - 1];          // diagonal
      if (prevC[j] < best) { best = prevC[j]; len = prevL[j]; }     // yuqoridan
      if (curC[j - 1] < best) { best = curC[j - 1]; len = curL[j - 1]; } // chapdan
      curC[j] = best + d;
      curL[j] = len + 1;
    }
    [prevC, curC] = [curC, prevC];
    [prevL, curL] = [curL, prevL];
  }
  const total = prevC[m];
  if (!isFinite(total)) return Infinity;
  return total / Math.max(1, prevL[m]);
}

// ---------- FFT (radix-2, joyida) ----------
function fftMag(frame) {
  const n = frame.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  // Hann oynasi
  for (let i = 0; i < n; i++) re[i] = frame[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  // bit-reversal
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

// Mel filtr banki (bir marta hisoblanadi)
const MEL_BANDS = 24;
let melBank = null;
function getMelBank(fftSize, sr) {
  if (melBank) return melBank;
  const hz2mel = (h) => 2595 * Math.log10(1 + h / 700);
  const mel2hz = (m) => 700 * (Math.pow(10, m / 2595) - 1);
  const bins = fftSize / 2;
  const mMin = hz2mel(80), mMax = hz2mel(Math.min(7000, sr / 2));
  const pts = [];
  for (let i = 0; i < MEL_BANDS + 2; i++) pts.push(mel2hz(mMin + ((mMax - mMin) * i) / (MEL_BANDS + 1)));
  const binOf = (hz) => Math.floor((hz / (sr / 2)) * bins);
  melBank = [];
  for (let b = 0; b < MEL_BANDS; b++) {
    const lo = binOf(pts[b]), mid = Math.max(lo + 1, binOf(pts[b + 1])), hi = Math.max(mid + 1, binOf(pts[b + 2]));
    const w = [];
    for (let k = lo; k < hi && k < bins; k++) {
      const v = k < mid ? (k - lo) / (mid - lo) : (hi - k) / (hi - mid);
      w.push([k, v]);
    }
    melBank.push(w);
  }
  return melBank;
}

// ---------- ohangni aniqlash ----------
let detector = null;
let detectorLen = 0;
function detectPitch(frame, sr) {
  if (PitchDetector) {
    if (!detector || detectorLen !== frame.length) {
      detector = PitchDetector.forFloat32Array(frame.length);
      detectorLen = frame.length;
      detector.minVolumeDecibels = -45;
    }
    return detector.findPitch(frame, sr);
  }
  // Zaxira: oddiy normallangan autokorrelyatsiya
  const minLag = Math.floor(sr / S.maxPitchHz), maxLag = Math.floor(sr / S.minPitchHz);
  let e0 = 0;
  for (let i = 0; i < frame.length; i++) e0 += frame[i] * frame[i];
  if (e0 < 1e-6) return [0, 0];
  let bestLag = 0, best = 0;
  for (let lag = minLag; lag <= maxLag && lag < frame.length - 1; lag++) {
    let s = 0, e1 = 0;
    for (let i = 0; i < frame.length - lag; i++) { s += frame[i] * frame[i + lag]; e1 += frame[i + lag] * frame[i + lag]; }
    const r = s / Math.sqrt(e0 * e1 + 1e-12);
    if (r > best) { best = r; bestLag = lag; }
  }
  return bestLag ? [sr / bestLag, best] : [0, 0];
}

const hzToSemi = (hz) => 69 + 12 * Math.log2(hz / 440);

// ---------- xususiyatlarni ajratish ----------
function extractFeatures(pcm, sampleRate = S.sampleRate) {
  const sr = sampleRate;
  let x = toFloat32(pcm);
  const maxLen = Math.floor(S.maxReferenceSeconds * sr * 1.5);
  if (x.length > maxLen) x = x.subarray(0, maxLen);
  const frame = S.frameSize, hop = S.hopSize;

  if (x.length < frame * 2) return { silent: true, reason: 'short' };

  // DC ni olib tashlash
  const dc = mean(x);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] - dc;

  // 1) jimlik
  const rmsRaw = frameRms(y, frame, hop);
  let maxRms = 0;
  for (const v of rmsRaw) if (v > maxRms) maxRms = v;
  if (maxRms < S.silenceRms) return { silent: true, reason: 'silent', maxRms };

  // 2) boshi va oxiridagi jimlikni kesish
  const thr = Math.max(S.silenceRms * 0.6, maxRms * S.trimRelative);
  let f0 = 0, f1 = rmsRaw.length - 1;
  while (f0 < rmsRaw.length && rmsRaw[f0] < thr) f0++;
  while (f1 > f0 && rmsRaw[f1] < thr) f1--;
  const startSample = f0 * hop;
  const endSample = Math.min(y.length, f1 * hop + frame);
  const duration = (endSample - startSample) / sr;
  if (duration < S.minVoicedSeconds) return { silent: true, reason: 'short', maxRms };

  const seg = y.slice(startSample, endSample);

  // o'rtacha ovoz balandligi (normallashdan oldin) — jarima uchun
  let voicedSum = 0, voicedCnt = 0;
  for (let f = f0; f <= f1; f++) if (rmsRaw[f] >= thr) { voicedSum += rmsRaw[f]; voicedCnt++; }
  const loudness = voicedCnt ? voicedSum / voicedCnt : 0;

  // balandlikni normallashtirish (cho'qqi 0.95 ga)
  let peak = 0;
  for (let i = 0; i < seg.length; i++) { const a = Math.abs(seg[i]); if (a > peak) peak = a; }
  const g = peak > 0 ? 0.95 / peak : 1;
  for (let i = 0; i < seg.length; i++) seg[i] *= g;

  // 3) kadrlar bo'yicha xususiyatlar
  const nFrames = Math.max(1, Math.floor((seg.length - frame) / hop) + 1);
  const env = new Float32Array(nFrames);
  const pitch = new Float32Array(nFrames).fill(NaN);
  const mel = new Float64Array(MEL_BANDS);
  let melFrames = 0, centroidSum = 0;
  const bank = getMelBank(frame, sr);
  const buf = new Float32Array(frame);

  for (let f = 0; f < nFrames; f++) {
    const o = f * hop;
    let s = 0;
    for (let i = 0; i < frame; i++) {
      const v = o + i < seg.length ? seg[o + i] : 0;
      buf[i] = v;
      s += v * v;
    }
    env[f] = Math.sqrt(s / frame);
  }
  let envMax = 0;
  for (const v of env) if (v > envMax) envMax = v;

  for (let f = 0; f < nFrames; f++) {
    if (env[f] < envMax * 0.12) continue; // juda past kadrlar — tahlil qilinmaydi
    const o = f * hop;
    for (let i = 0; i < frame; i++) buf[i] = o + i < seg.length ? seg[o + i] : 0;

    const [hz, clarity] = detectPitch(buf, sr);
    if (clarity >= S.pitchClarity && hz >= S.minPitchHz && hz <= S.maxPitchHz) pitch[f] = hzToSemi(hz);

    const mag = fftMag(buf);
    let num = 0, den = 0;
    for (let k = 1; k < mag.length; k++) { num += k * mag[k]; den += mag[k]; }
    if (den > 0) centroidSum += ((num / den) * sr) / frame;
    for (let b = 0; b < MEL_BANDS; b++) {
      let e = 0;
      for (const [k, w] of bank[b]) e += mag[k] * mag[k] * w;
      mel[b] += Math.log(1e-8 + e);
    }
    melFrames++;
  }

  // envelope: 0..1 ga keltirish, siqish (sqrt) va silliqlash
  const envN = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) envN[i] = Math.sqrt(env[i] / (envMax || 1));
  const envS = smooth(envN, 2);

  // ohang: alohida sakrashlarni tozalash (median 5)
  const pitchClean = new Float32Array(nFrames).fill(NaN);
  for (let i = 0; i < nFrames; i++) {
    if (isNaN(pitch[i])) continue;
    const w = [];
    for (let k = -2; k <= 2; k++) if (i + k >= 0 && i + k < nFrames && !isNaN(pitch[i + k])) w.push(pitch[i + k]);
    pitchClean[i] = median(w);
  }
  const voicedPitch = [];
  for (const p of pitchClean) if (!isNaN(p)) voicedPitch.push(p);

  // ritm: ovozli bo'laklar (segmentlar) va ularning boshlanish nuqtalari
  const onThr = 0.45; // sqrt-envelope'da
  const segments = [];
  let inSeg = false, segStart = 0, gap = 0;
  for (let i = 0; i < nFrames; i++) {
    if (envS[i] >= onThr) {
      if (!inSeg) { inSeg = true; segStart = i; }
      gap = 0;
    } else if (inSeg) {
      gap++;
      if (gap >= 4) { // ~64 ms tanaffus
        if (i - gap - segStart >= 2) segments.push([segStart / nFrames, (i - gap) / nFrames]);
        inSeg = false;
      }
    }
  }
  if (inSeg) segments.push([segStart / nFrames, 1]);

  const melMean = melFrames ? Array.from(mel, (v) => v / melFrames) : null;

  return {
    silent: false,
    duration,
    loudness,
    env: envS,
    pitch: Float32Array.from(voicedPitch),
    voicedRatio: voicedPitch.length / nFrames,
    pitchMedian: median(voicedPitch),
    segments,
    mel: melMean,
    centroid: melFrames ? centroidSum / melFrames : 0,
  };
}

// ---------- alohida ko'rsatkichlar ----------
function pitchScore(ref, usr) {
  if (ref.pitch.length < 6) return null; // asl ovozda aniq ohang yo'q (shovqin) — hisobga olinmaydi
  if (usr.pitch.length < 4) return 0.05;

  // kontur (kalitdan mustaqil): mediana ayiriladi
  const a = shrink(Float32Array.from(ref.pitch, (v) => v - ref.pitchMedian), S.dtwMaxLength);
  const b = shrink(Float32Array.from(usr.pitch, (v) => v - usr.pitchMedian), S.dtwMaxLength);
  const d = dtw(a, b, (x, y) => Math.min(12, Math.abs(x - y)));
  const dtwSim = clamp01(1 - d / S.pitchToleranceSemitones);
  // DTW juda moslashuvchan — kontur shaklini vaqt bo'yicha to'g'ridan-to'g'ri ham solishtiramiz
  const ra = resampleLinear(a, 64), rb = resampleLinear(b, 64);
  let rangeA = 0;
  for (const v of ra) rangeA = Math.max(rangeA, Math.abs(v));
  const corr = rangeA < 1.5
    ? clamp01(1 - mean(rb.map((v) => Math.abs(v))) / 3) // asl ohang tekis: o'yinchi ham tekis bo'lishi kerak
    : clamp01(pearson(ra, rb));
  const rel = 0.6 * dtwSim + 0.4 * corr;

  // mutlaq balandlik (oktava farqi kechiriladi: erkak ovozi ayolnikidan bir oktava past bo'lishi mumkin)
  const diff = Math.abs(ref.pitchMedian - usr.pitchMedian) % 12;
  const folded = Math.min(diff, 12 - diff); // 0..6
  const abs = 1 - folded / 6;

  // aslida ham tovushli qism nisbati o'xshash bo'lishi kerak
  const voicedSim = 1 - Math.min(1, Math.abs(ref.voicedRatio - usr.voicedRatio) * 1.5);

  const k = S.pitchKeyInvariant;
  return (k * rel + (1 - k) * abs) * (0.8 + 0.2 * voicedSim);
}

function energyScore(ref, usr) {
  const a = shrink(ref.env, S.dtwMaxLength);
  const b = shrink(usr.env, S.dtwMaxLength);
  const d = dtw(a, b);
  return clamp01(1 - d / 0.32);
}

function rhythmScore(ref, usr) {
  // uzunlik farqi (logarifmik)
  const lr = Math.abs(Math.log2(usr.duration / ref.duration));
  const dur = clamp01(1 - lr / 1.2);

  // bo'laklar soni
  const n1 = Math.max(1, ref.segments.length), n2 = Math.max(1, usr.segments.length);
  const count = 1 - Math.abs(n1 - n2) / Math.max(n1, n2);

  // vaqt bo'yicha chiziqli moslashtirilgan envelope korrelyatsiyasi (ritm naqshi)
  const r = pearson(resampleLinear(ref.env, 120), resampleLinear(usr.env, 120));
  const corr = clamp01((r + 0.1) / 1.0);

  return 0.4 * dur + 0.3 * count + 0.3 * corr;
}

function timbreScore(ref, usr) {
  if (!ref.mel || !usr.mel) return 0;
  const a = ref.mel, b = usr.mel;
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  const cos = da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
  const shape = clamp01((cos - 0.2) / 0.7);
  const cr = ref.centroid > 0 && usr.centroid > 0
    ? Math.min(ref.centroid, usr.centroid) / Math.max(ref.centroid, usr.centroid) : 0;
  return 0.7 * shape + 0.3 * cr;
}

// ---------- asosiy API ----------

/** Asl ovozdan xususiyatlarni tayyorlash (raund boshida bir marta). */
async function prepareReference(pcm, sampleRate = S.sampleRate) {
  await ready;
  const f = extractFeatures(pcm, sampleRate);
  return f;
}

/**
 * O'yinchi yozuvini asl ovoz bilan solishtirish.
 * @returns {{score:number, details:object, reason?:string}}
 */
async function compare(refFeatures, userPcm, sampleRate = S.sampleRate) {
  await ready;
  if (!refFeatures || refFeatures.silent) {
    return { score: 0, details: {}, reason: 'no-reference' };
  }
  const usr = extractFeatures(userPcm, sampleRate);
  if (usr.silent) {
    return { score: 0, details: { pitch: 0, energy: 0, rhythm: 0, timbre: 0 }, reason: usr.reason || 'silent' };
  }

  const parts = {
    pitch: pitchScore(refFeatures, usr),
    energy: energyScore(refFeatures, usr),
    rhythm: rhythmScore(refFeatures, usr),
    timbre: timbreScore(refFeatures, usr),
  };

  let wsum = 0, sum = 0;
  for (const key of Object.keys(parts)) {
    const w = S.weights[key] || 0;
    if (parts[key] === null) continue; // bu ko'rsatkich hisobga olinmaydi
    wsum += w;
    sum += w * parts[key];
  }
  let raw = wsum > 0 ? sum / wsum : 0;

  let reason;
  if (usr.loudness < S.quietPenaltyRms) {
    raw *= S.quietPenaltyFactor;
    reason = 'quiet';
  }

  const score = Math.round(100 * clamp01((raw - S.curve.min) / (S.curve.max - S.curve.min)));
  const details = {};
  for (const k of Object.keys(parts)) details[k] = parts[k] === null ? null : Math.round(parts[k] * 100);

  return { score, details, raw: Math.round(raw * 1000) / 1000, reason };
}

module.exports = {
  ready,
  prepareReference,
  compare,
  extractFeatures,
  // test uchun ichki funksiyalar
  _internal: { dtw, fftMag, toFloat32 },
};
