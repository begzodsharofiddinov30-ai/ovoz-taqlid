// Audio yordamchilari: qayta namunalash va Int16 ga o'tkazish (host va telefon uchun)

export const ANALYSIS_RATE = 16000; // server (config.scoring.sampleRate) bilan bir xil bo'lishi kerak

/** AudioBuffer'ni mono Float32Array'ga aylantirish. */
export function toMono(audioBuffer, startSec = 0, endSec = null) {
  const sr = audioBuffer.sampleRate;
  const s0 = Math.max(0, Math.floor(startSec * sr));
  const s1 = Math.min(audioBuffer.length, endSec ? Math.floor(endSec * sr) : audioBuffer.length);
  const len = Math.max(0, s1 - s0);
  const out = new Float32Array(len);
  const ch = audioBuffer.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const data = audioBuffer.getChannelData(c);
    for (let i = 0; i < len; i++) out[i] += data[s0 + i] / ch;
  }
  return out;
}

/**
 * Qayta namunalash (pastga — oddiy past chastota filtri bilan).
 * Telefonlarda OfflineAudioContext'ning chastota cheklovlari bor, shuning uchun JS'da.
 */
export function resample(input, fromRate, toRate = ANALYSIS_RATE) {
  if (fromRate === toRate) return Float32Array.from(input);
  const ratio = fromRate / toRate;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  if (ratio > 1) {
    // har bir chiqish namunasi uchun kirish oynasining o'rtachasi (box filter)
    for (let i = 0; i < outLen; i++) {
      const a = i * ratio, b = a + ratio;
      const ia = Math.floor(a), ib = Math.min(input.length, Math.ceil(b));
      let s = 0, n = 0;
      for (let k = ia; k < ib; k++) { s += input[k]; n++; }
      out[i] = n ? s / n : 0;
    }
  } else {
    for (let i = 0; i < outLen; i++) {
      const t = i * ratio, i0 = Math.floor(t), f = t - i0;
      out[i] = input[i0] * (1 - f) + (input[Math.min(input.length - 1, i0 + 1)] || 0) * f;
    }
  }
  return out;
}

/** Float32 [-1..1] -> Int16 ArrayBuffer (serverga yuborish uchun). */
export function floatToInt16(input) {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const v = Math.max(-1, Math.min(1, input[i]));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out.buffer;
}

/** To'lqin shaklini chizish uchun cho'qqilar (n ta ustun). */
export function peaks(samples, n = 120) {
  const out = new Float32Array(n);
  const step = samples.length / n;
  let max = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = Math.floor(i * step), b = Math.floor((i + 1) * step);
    for (let k = a; k < b; k++) { const v = Math.abs(samples[k]); if (v > m) m = v; }
    out[i] = m;
    if (m > max) max = m;
  }
  if (max > 0) for (let i = 0; i < n; i++) out[i] /= max;
  return out;
}
