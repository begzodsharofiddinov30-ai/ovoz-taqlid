// =============================================================
//  Telefondagi "ohang chizig'i" uchun asl ovozlarning konturlarini
//  oldindan hisoblaydi: har 20 ms da ohang (Hz, aniqlanmasa null) va
//  ovoz kuchi (RMS, 0..1 ga normallangan).
//
//    npm run build:contours            — faqat yo'q/eskirganlarini
//    npm run build:contours -- --force — hammasini qayta
//
//  Natija: public/sounds/contours/<id>.json
//    { "step": 0.02, "pitch": [..], "rms": [..], "duration": s, "src": imzo }
//  Vaqt o'qi host ijro etadigan qism bilan bir xil (start..end, ko'pi bilan 12 s).
//  MP3 ni dekodlash uchun afconvert (macOS) yoki ffmpeg kerak. Server ishga
//  tushganda kontur yo'q/eskirgan bo'lsa, bu skript avtomatik ishga tushiriladi.
// =============================================================
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { readUserSounds, staleContours, SOUNDS_DIR, CONTOURS_DIR } = require('../src/sounds');
const { decode, canDecode } = require('../src/decodeAudio');

const SR = 16000;
const STEP = 0.02;                 // 20 ms
const WIN = 1024;                  // ohang oynasi (64 ms)
const RMS_WIN = 640;               // ovoz kuchi oynasi (40 ms)
const CLARITY = Number(process.env.CLARITY) || 0.7;               // pitchy aniqligi chegarasi
const MIN_HZ = config.scoring.minPitchHz, MAX_HZ = config.scoring.maxPitchHz;

async function build({ force = false, quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;
  const sounds = force ? readUserSounds() : staleContours();
  if (!sounds.length) { log('[contours] hammasi tayyor'); return { built: 0, failed: 0 }; }
  if (!canDecode()) {
    console.warn(`[contours] ${sounds.length} ta kontur yo'q/eskirgan, lekin afconvert/ffmpeg topilmadi — hisoblab bo'lmaydi`);
    return { built: 0, failed: sounds.length };
  }
  const { PitchDetector } = await import('pitchy');
  const det = PitchDetector.forFloat32Array(WIN);
  det.minVolumeDecibels = -50;
  fs.mkdirSync(CONTOURS_DIR, { recursive: true });
  let built = 0, failed = 0;
  for (const s of sounds) {
    try {
      const t0 = Date.now();
      let { pcm } = decode(path.join(SOUNDS_DIR, s.file), s.start, s.end, SR);
      const maxLen = Math.floor(config.scoring.maxReferenceSeconds * SR); // host ham shuncha ijro etadi
      if (pcm.length > maxLen) pcm = pcm.subarray(0, maxLen);
      const x = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) x[i] = pcm[i] / 32768;
      const n = Math.max(1, Math.round(x.length / SR / STEP));
      const hop = STEP * SR;

      // ovoz kuchi
      const rms = new Float32Array(n);
      let rmsMax = 0;
      for (let f = 0; f < n; f++) {
        const c = Math.round(f * hop + hop / 2);
        let sum = 0, cnt = 0;
        for (let i = Math.max(0, c - RMS_WIN / 2); i < Math.min(x.length, c + RMS_WIN / 2); i++) { sum += x[i] * x[i]; cnt++; }
        rms[f] = cnt ? Math.sqrt(sum / cnt) : 0;
        if (rms[f] > rmsMax) rmsMax = rms[f];
      }

      // ohang
      const pitch = new Array(n).fill(null);
      const buf = new Float32Array(WIN);
      for (let f = 0; f < n; f++) {
        if (rms[f] < rmsMax * 0.1) continue;
        const c = Math.round(f * hop + hop / 2);
        for (let i = 0; i < WIN; i++) { const j = c - WIN / 2 + i; buf[i] = j >= 0 && j < x.length ? x[j] : 0; }
        const [hz, clarity] = det.findPitch(buf, SR);
        if (clarity >= CLARITY && hz >= MIN_HZ && hz <= MAX_HZ) pitch[f] = hz;
      }
      // tozalash: 3 kadrdan qisqa "orolchalar" — tasodifiy, olib tashlanadi; qolganiga 3 nuqtali median
      for (let f = 0; f < n;) {
        if (pitch[f] == null) { f++; continue; }
        let e = f;
        while (e < n && pitch[e] != null) e++;
        if (e - f < 3) for (let k = f; k < e; k++) pitch[k] = null;
        f = e;
      }
      const sm = pitch.map((v, f) => {
        if (v == null) return null;
        const w = [pitch[f - 1], v, pitch[f + 1]].filter((u) => u != null).sort((a, b) => a - b);
        return Math.round(w[w.length >> 1] * 10) / 10;
      });

      const out = {
        step: STEP,
        pitch: sm,
        rms: Array.from(rms, (v) => Math.round((rmsMax > 0 ? v / rmsMax : 0) * 1000) / 1000),
        duration: Math.round((x.length / SR) * 100) / 100,
        src: s.contourSig,
      };
      fs.writeFileSync(path.join(CONTOURS_DIR, `${s.id}.json`), JSON.stringify(out));
      const voiced = sm.filter((v) => v != null).length;
      log(`[contours] ${s.id} "${s.title}": ${n} nuqta, ohangli ${Math.round((voiced / n) * 100)}% (${Date.now() - t0} ms)`);
      built++;
    } catch (err) {
      failed++;
      console.warn(`[contours] ${s.id}: ❌ ${err.message}`);
    }
  }
  // sounds.json'da yo'q eski konturlarni o'chirish
  const ids = new Set(readUserSounds().map((s) => `${s.id}.json`));
  for (const f of fs.readdirSync(CONTOURS_DIR)) if (f.endsWith('.json') && !ids.has(f)) fs.rmSync(path.join(CONTOURS_DIR, f));
  return { built, failed };
}

if (require.main === module) {
  build({ force: process.argv.includes('--force') }).then((r) => {
    console.log(`[contours] tayyor: ${r.built} ta hisoblandi${r.failed ? `, ${r.failed} ta xato` : ''}`);
    process.exitCode = r.failed ? 1 : 0;
  });
}

module.exports = { build };
