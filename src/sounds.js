// =============================================================
//  Ovozlar ro'yxati: public/sounds/sounds.json
//  Har o'yin boshida qayta o'qiladi — serverni qayta ishga tushirish shart emas.
//  Ro'yxatda yaroqli ovoz bo'lmasa — TEST REJIMI (sun'iy ovozlar).
// =============================================================
const fs = require('fs');
const path = require('path');

const SOUNDS_DIR = path.join(__dirname, '..', 'public', 'sounds');
const LIST_FILE = path.join(SOUNDS_DIR, 'sounds.json');
const SUPPORTED = ['.mp3', '.wav', '.ogg', '.m4a'];

let testSoundsMeta = null;
async function loadTestSounds() {
  if (testSoundsMeta) return testSoundsMeta;
  const mod = await import(path.join(__dirname, '..', 'public', 'js', 'common', 'testSounds.js'));
  testSoundsMeta = mod.TEST_SOUNDS.map((s) => ({ id: s.id, title: s.title, test: true }));
  return testSoundsMeta;
}

function readUserSounds() {
  let list;
  try {
    const raw = fs.readFileSync(LIST_FILE, 'utf8').trim();
    list = raw ? JSON.parse(raw) : [];
  } catch (err) {
    console.warn("[sounds] sounds.json o'qilmadi:", err.message);
    return [];
  }
  if (!Array.isArray(list)) return [];

  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item.file !== 'string') continue;
    const file = path.basename(item.file); // papkadan tashqariga chiqib ketmaslik uchun
    const ext = path.extname(file).toLowerCase();
    if (!SUPPORTED.includes(ext)) {
      console.warn(`[sounds] qo'llab-quvvatlanmaydigan format: ${file}`);
      continue;
    }
    if (!fs.existsSync(path.join(SOUNDS_DIR, file))) {
      console.warn(`[sounds] fayl topilmadi: public/sounds/${file}`);
      continue;
    }
    const id = String(item.id || path.basename(file, ext));
    if (seen.has(id)) continue;
    seen.add(id);
    const start = Number(item.start);
    const end = Number(item.end);
    out.push({
      id,
      title: String(item.title || id),
      file,
      url: '/sounds/' + encodeURIComponent(file),
      start: Number.isFinite(start) && start > 0 ? start : 0,
      end: Number.isFinite(end) && end > 0 ? end : null,
      test: false,
    });
  }
  return out;
}

/** O'yin uchun ovozlar ro'yxati va rejim. */
async function getSoundPool() {
  const user = readUserSounds();
  if (user.length > 0) return { mode: 'real', sounds: user };
  return { mode: 'test', sounds: await loadTestSounds() };
}

module.exports = { getSoundPool, SUPPORTED };
