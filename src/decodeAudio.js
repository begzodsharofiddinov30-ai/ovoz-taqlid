// =============================================================
//  Audio faylni (mp3/wav/ogg/m4a) mono 16-bit PCM ga dekodlash — faqat
//  yordamchi skriptlar uchun (analyze-sounds, build-contours).
//  macOS'da `afconvert`, boshqa tizimlarda `ffmpeg` kerak; o'yinning
//  o'zi bunga muhtoj emas.
// =============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { wavDuration } = require('./audioDuration');

function has(cmd) {
  try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true; } catch { return false; }
}

/** Dekoder bormi (ffmpeg yoki afconvert)? */
function canDecode() { return has('ffmpeg') || has('afconvert'); }

/** Faylni `sr` Hz mono 16-bit WAV ga aylantirib, Int16 PCM qaytaradi (start..end kesilgan). */
function decode(file, start, end, sr = 16000) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ovoz-')), 'a.wav');
  try {
    const ff = has('ffmpeg');
    if (ff) {
      const args = ['-v', 'error', '-y', '-i', file];
      if (start) args.push('-ss', String(start));
      if (end) args.push('-to', String(end));
      execFileSync('ffmpeg', [...args, '-ac', '1', '-ar', String(sr), '-c:a', 'pcm_s16le', tmp]);
    } else if (has('afconvert')) {
      execFileSync('afconvert', ['-f', 'WAVE', '-d', `LEI16@${sr}`, '-c', '1', file, tmp]);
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
        if (!ff && (start || end)) pcm = pcm.slice(Math.floor((start || 0) * sr), end ? Math.floor(end * sr) : undefined);
        return { pcm, wavSeconds: wavDuration(b) };
      }
      i += 8 + size + (size & 1);
    }
    throw new Error('WAV data topilmadi');
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

module.exports = { decode, canDecode, has };
