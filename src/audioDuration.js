// =============================================================
//  Audio fayl uzunligini (soniya) serverda aniqlash — dekodlamasdan.
//  MP3: kadr sarlavhalarini sanaydi (CBR va VBR uchun aniq).
//  WAV: RIFF sarlavhasidan (data hajmi / bayt tezligi).
//  Boshqa formatlar (ogg, m4a) — null; u holda uzunlik host yuborgan
//  asl ovozdan olinadi.
// =============================================================
const fs = require('fs');

const MP3_BITRATES = {
  // [versiya][qatlam] -> kbps jadvali (indeks 1..14)
  V1L1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  V1L2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  V1L3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  V2L1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  V2L23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function parseMp3Header(b, i) {
  if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3; // 3=V1, 2=V2, 0=V2.5
  const layer = (b[i + 1] >> 1) & 3; // 3=L1, 2=L2, 1=L3
  const brIdx = (b[i + 2] >> 4) & 15;
  const srIdx = (b[i + 2] >> 2) & 3;
  const pad = (b[i + 2] >> 1) & 1;
  if (ver === 1 || layer === 0 || brIdx === 0 || brIdx === 15 || srIdx === 3) return null;
  const sr = MP3_RATES[ver][srIdx];
  const v1 = ver === 3;
  let table;
  if (v1) table = layer === 3 ? MP3_BITRATES.V1L1 : layer === 2 ? MP3_BITRATES.V1L2 : MP3_BITRATES.V1L3;
  else table = layer === 3 ? MP3_BITRATES.V2L1 : MP3_BITRATES.V2L23;
  const br = table[brIdx] * 1000;
  let samples, size;
  if (layer === 3) { // Layer I
    samples = 384;
    size = (Math.floor((12 * br) / sr) + pad) * 4;
  } else {
    samples = layer === 1 && !v1 ? 576 : 1152;
    size = Math.floor((samples / 8) * br / sr) + pad;
  }
  return size > 4 ? { sr, samples, size } : null;
}

function mp3Duration(b) {
  let i = 0;
  // ID3v2 teglarini o'tkazib yuborish (bir nechta bo'lishi mumkin)
  while (i + 10 <= b.length && b[i] === 0x49 && b[i + 1] === 0x44 && b[i + 2] === 0x33) {
    const size = ((b[i + 6] & 0x7f) << 21) | ((b[i + 7] & 0x7f) << 14) | ((b[i + 8] & 0x7f) << 7) | (b[i + 9] & 0x7f);
    i += 10 + size + ((b[i + 5] & 0x10) ? 10 : 0);
  }
  let samples = 0, sr = 0, frames = 0;
  while (i + 4 <= b.length) {
    const h = parseMp3Header(b, i);
    // ketma-ket ikki kadr tasdiqlanmaguncha birinchisini qabul qilmaymiz (soxta sinxronlardan himoya)
    if (!h || (frames === 0 && i + h.size + 4 <= b.length && !parseMp3Header(b, i + h.size))) {
      i++;
      continue;
    }
    sr = h.sr;
    samples += h.samples;
    frames++;
    i += h.size;
  }
  return frames && sr ? samples / sr : null;
}

function wavDuration(b) {
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return null;
  let i = 12, byteRate = 0;
  while (i + 8 <= b.length) {
    const id = b.toString('ascii', i, i + 4);
    const size = b.readUInt32LE(i + 4);
    if (id === 'fmt ') byteRate = b.readUInt32LE(i + 16);
    if (id === 'data') return byteRate ? Math.min(size, b.length - i - 8) / byteRate : null;
    i += 8 + size + (size & 1);
  }
  return null;
}

/** Fayl uzunligi (soniya) yoki null — aniqlab bo'lmasa. */
function fileDuration(filePath) {
  try {
    const b = fs.readFileSync(filePath);
    const lower = filePath.toLowerCase();
    if (lower.endsWith('.mp3')) return mp3Duration(b);
    if (lower.endsWith('.wav')) return wavDuration(b);
  } catch (err) {
    console.warn('[sounds] uzunlikni aniqlab bo\'lmadi:', filePath, err.message);
  }
  return null;
}

module.exports = { fileDuration, mp3Duration, wavDuration };
