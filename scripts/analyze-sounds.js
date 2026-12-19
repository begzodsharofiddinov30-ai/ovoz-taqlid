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
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const scoring = require('../scoring');
const config = require('../config');
const { getSoundPool } = require('../src/sounds');
const { wavDuration } = require('../src/audioDuration');

const SR = config.scoring.sampleRate;
const SOUNDS_DIR = path.join(__dirname, '..', 'public', 'sounds');

function has(cmd) {
  try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true; } catch { return false; }
}

/** Faylni 16 kHz mono 16-bit WAV ga aylantirib, Int16 PCM qaytaradi. */
function decode(file, start, end) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ovoz-')), 'a.wav');
  try {
    if (has('ffmpeg')) {
      const args = ['-v', 'error', '-y', '-i', file];
      if (start) args.push('-ss', String(start));
      if (end) args.push('-to', String(end));
      execFileSync('ffmpeg', [...args, '-ac', '1', '-ar', String(SR), '-c:a', 'pcm_s16le', tmp]);
    } else if (has('afconvert')) {
      execFileSync('afconvert', ['-f', 'WAVE', '-d', `LEI16@${SR}`, '-c', '1', file, tmp]);
    } else {
      throw new Error('afconvert yoki ffmpeg topilmadi');
    }
    const b = fs.readFileSync(tmp);
    // data bo'lagini topish
    let i = 12;
    while (i + 8 <= b.length) {
      const id = b.toString('ascii', i, i + 4);
      const size = b.readUInt32LE(i + 4);
      if (id === 'data') {
        let pcm = new Int16Array(b.buffer.slice(b.byteOffset + i + 8, b.byteOffset + i + 8 + Math.min(size, b.length - i - 8)));
        // afconvert start/end qo'llamaydi — o'zimiz kesamiz
        if (!has('ffmpeg') && (start || end)) pcm = pcm.slice(Math.floor((start || 0) * SR), end ? Math.floor(end * SR) : undefined);
        return { pcm, wavSeconds: wavDuration(b) };
      }
      i += 8 + size + (size & 1);
    }
    throw new Error('WAV data topilmadi');
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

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
