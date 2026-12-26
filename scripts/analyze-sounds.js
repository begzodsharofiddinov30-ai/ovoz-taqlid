// =============================================================
//  public/sounds/sounds.json dagi har bir ovozni baholash moduli
//  bilan tahlil qiladi: uzunlik, yozish vaqti, ohang (pitch) va
//  balandlik (RMS) konturlari. Oxirida o'z-o'zi bilan va boshqa
//  ovozlar bilan solishtirish jadvali.
//
//  Ishga tushirish:  npm run analyze:sounds
//  MP3 ni dekodlash uchun macOS'da `afconvert`, boshqa tizimlarda
//  `ffmpeg` kerak (faqat shu tekshiruv uchun; o'yinga kerak emas).
// =============================================================
const fs = require('fs');
const path = require('path');
const scoring = require('../scoring');
const config = require('../config');
const { getSoundPool } = require('../src/sounds');
const { decode: decodeAudio } = require('../src/decodeAudio');

const SR = config.scoring.sampleRate;
const SOUNDS_DIR = path.join(__dirname, '..', 'public', 'sounds');

const decode = (file, start, end) => decodeAudio(file, start, end, SR);

const semiToHz = (s) => 440 * Math.pow(2, (s - 69) / 12);
const f1 = (v) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(1));
const f2 = (v) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(2));

function sparkline(arr, width = 40) {
  if (!arr || !arr.length) return '';
  const chars = ' ▁▂▃▄▅▆▇█';
  let max = 0;
  for (const v of arr) max = Math.max(max, v);
  let out = '';
  for (let i = 0; i < width; i++) {
    const v = arr[Math.floor((i / width) * arr.length)] / (max || 1);
    out += chars[Math.min(8, Math.round(v * 8))];
  }
  return out;
}

(async () => {
  await scoring.ready;
  const pool = await getSoundPool();
  console.log(`Rejim: ${pool.mode === 'real' ? 'HAQIQIY OVOZLAR' : 'TEST'} — ${pool.sounds.length} ta ovoz\n`);
  if (pool.mode !== 'real') {
    console.log("sounds.json bo'sh yoki yaroqli fayl yo'q — tahlil qilinadigan haqiqiy ovoz yo'q.");
    return;
  }

  const rows = [];
  let failed = 0;
  for (const s of pool.sounds) {
    const t0 = Date.now();
    try {
      const { pcm } = decode(path.join(SOUNDS_DIR, s.file), s.start, s.end);
      const f = scoring.extractFeatures(pcm, SR);
      const ms = Date.now() - t0;
      rows.push({ s, f, pcm });
      console.log(`■ ${s.id} — "${s.title}" (${s.file})`);
      console.log(`   uzunlik: ${f2(s.duration)} s (${s.durationSource})  dekodlangan: ${f2(pcm.length / SR)} s  ovozli qism: ${f2(f.duration)} s`);
      console.log(`   yozish vaqti: ${s.recordSeconds} s`);
      if (f.silent) {
        console.log(`   ⚠ JIM yoki juda qisqa (${f.reason})`);
        failed++;
        continue;
      }
      const p = f.pitch;
      let lo = Infinity, hi = -Infinity;
      for (const v of p) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      console.log(`   PITCH: kadrlar ${p.length}, ovozli ${(f.voicedRatio * 100).toFixed(0)}%, median ${f1(semiToHz(f.pitchMedian))} Hz, ` +
        (p.length ? `oraliq ${f1(semiToHz(lo))}–${f1(semiToHz(hi))} Hz (${f1(hi - lo)} yarim ton)` : 'aniq ohang yo\'q (shovqinsimon)'));
      console.log(`   RMS:   kadrlar ${f.env.length}, o'rtacha balandlik ${f.loudness.toFixed(3)}, bo'laklar ${f.segments.length}, timbre markazi ${f1(f.centroid)}`);
      console.log(`   kontur: ${sparkline(f.env)}   (${ms} ms)\n`);
    } catch (err) {
      failed++;
      console.log(`■ ${s.id}: ❌ XATO — ${err.message}\n`);
    }
  }

  // o'zaro solishtirish: diagonal ≈ 100 bo'lishi, boshqalari pastroq bo'lishi kerak
  console.log("O'zaro solishtirish (qator = asl ovoz, ustun = 'taqlid'):");
  const ids = rows.map((r) => r.s.id.replace('ovoz_', '#'));
  console.log('        ' + ids.map((i) => i.padStart(5)).join(''));
  for (const a of rows) {
    if (a.f.silent) continue;
    const line = [];
    for (const b of rows) {
      const r = await scoring.compare(a.f, b.pcm, SR);
      line.push(String(r.score).padStart(5));
    }
    console.log(a.s.id.replace('ovoz_', '#').padEnd(8) + line.join(''));
  }

  console.log(`\nNatija: ${rows.length - failed}/${pool.sounds.length} ta ovoz muvaffaqiyatli tahlil qilindi.`);
  process.exitCode = failed ? 1 : 0;
})();
