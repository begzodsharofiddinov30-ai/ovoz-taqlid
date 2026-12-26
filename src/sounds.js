// =============================================================
//  Ovozlar ro'yxati: public/sounds/sounds.json
//  Har o'yin boshida qayta o'qiladi — serverni qayta ishga tushirish shart emas.
//  Ro'yxatda yaroqli ovoz bo'lmasa — TEST REJIMI (sun'iy ovozlar).
// =============================================================
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const config = require('../config');
const { fileDuration } = require('./audioDuration');

const SOUNDS_DIR = path.join(__dirname, '..', 'public', 'sounds');
const LIST_FILE = path.join(SOUNDS_DIR, 'sounds.json');
// telefondagi "ohang chizig'i" uchun oldindan hisoblangan konturlar (scripts/build-contours.js)
const CONTOURS_DIR = path.join(SOUNDS_DIR, 'contours');
const CONTOUR_VERSION = 1; // hisoblash usuli o'zgarsa oshiring — barcha konturlar qayta hisoblanadi

/** Kontur imzosi: fayl mazmuni + kesish chegaralari + usul versiyasi. O'zgarsa — kontur eskirgan. */
function contourSignature(fileVersion, start, end) {
  return crypto.createHash('md5').update(`${CONTOUR_VERSION}|${fileVersion}|${start || 0}|${end || ''}`).digest('hex').slice(0, 10);
}
const SUPPORTED = ['.mp3', '.wav', '.ogg', '.m4a'];

/** Yozish vaqti: ovoz uzunligi + 2 s, 4..10 s oralig'ida (config.game). */
function recordSecondsFor(duration) {
  const G = config.game;
  if (!(duration > 0)) return G.recordSeconds;
  const v = Math.max(G.minRecordSeconds, Math.min(G.maxRecordSeconds, duration + G.recordPadSeconds));
  return Math.round(v * 10) / 10;
}

let testSoundsMeta = null;
async function loadTestSounds() {
  if (testSoundsMeta) return testSoundsMeta;
  const mod = await import(path.join(__dirname, '..', 'public', 'js', 'common', 'testSounds.js'));
  testSoundsMeta = mod.TEST_SOUNDS.map((s) => {
    const duration = Math.max(...s.notes.map((n) => n.t1));
    return { id: s.id, title: s.title, test: true, duration, recordSeconds: recordSecondsFor(duration) };
  });
  return testSoundsMeta;
}

// fayl ma'lumotlari keshi (fayl o'zgarmaguncha qayta o'qilmaydi):
// uzunlik va kesh uchun versiya (mazmun xeshi) — fayl almashsa URL ham o'zgaradi
const fileInfoCache = new Map();
function fileInfo(full) {
  let st;
  try { st = fs.statSync(full); } catch { return { duration: null, version: '0' }; }
  const key = `${full}|${st.size}|${st.mtimeMs}`;
  if (!fileInfoCache.has(key)) {
    const version = crypto.createHash('md5').update(fs.readFileSync(full)).digest('hex').slice(0, 10);
    fileInfoCache.set(key, { version, duration: undefined });
  }
  const info = fileInfoCache.get(key);
  if (info.duration === undefined) info.duration = fileDuration(full);
  return info;
}
const cachedFileDuration = (full) => fileInfo(full).duration;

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
    const s0 = Number.isFinite(start) && start > 0 ? start : 0;
    const s1 = Number.isFinite(end) && end > s0 ? end : null;
    // uzunlik: sounds.json'dagi "duration", bo'lmasa — fayldan aniqlanadi
    let full = Number(item.duration);
    let durationSource = 'json';
    if (!(full > 0)) {
      full = cachedFileDuration(path.join(SOUNDS_DIR, file));
      durationSource = full ? 'file' : 'unknown';
    }
    // start/end berilgan bo'lsa — faqat kesilgan qism hisobga olinadi
    let duration = null;
    if (s1 != null) duration = s1 - s0;
    else if (full > 0) duration = Math.max(0, full - s0);
    if (duration != null) duration = Math.min(duration, config.scoring.maxReferenceSeconds);
    const fver = fileInfo(path.join(SOUNDS_DIR, file)).version;
    const contourSig = contourSignature(fver, s0, s1);
    out.push({
      id,
      title: String(item.title || id),
      file,
      contourSig,
      contourUrl: `/sounds/contours/${encodeURIComponent(id)}.json?v=${contourSig}`,
      url: '/sounds/' + encodeURIComponent(file) + `?v=${config.game.soundsVersion}-` + fileInfo(path.join(SOUNDS_DIR, file)).version,
      start: s0,
      end: s1,
      duration: duration > 0 ? Math.round(duration * 100) / 100 : null, // null => host yuborgan asl ovozdan olinadi
      durationSource,
      recordSeconds: recordSecondsFor(duration),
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

/** Ishga tushishda: sounds.json'dagi fayllar borligini tekshirib, logga yozadi. */
function checkSounds() {
  let raw = [];
  try { raw = JSON.parse(fs.readFileSync(LIST_FILE, 'utf8') || '[]'); } catch (err) {
    console.warn("[sounds] sounds.json o'qilmadi:", err.message);
  }
  const ok = readUserSounds(); // yo'q/yaroqsiz fayllar uchun ogohlantirish shu yerda chiqadi
  const total = Array.isArray(raw) ? raw.length : 0;
  if (ok.length) {
    console.log(`   Ovozlar:         ${ok.length}/${total} ta yaroqli` + (ok.length < total ? `  ⚠️  ${total - ok.length} tasi o'tkazib yuboriladi (yuqoridagi ogohlantirishlarga qarang)` : ''));
  } else {
    console.log("   Ovozlar:         yaroqli ovoz yo'q → TEST REJIMI (5 ta sun'iy ovoz)");
  }
  // sounds.json'da yo'q ortiqcha audio fayllar (eski ovozlar qolib ketmasin)
  const listed = new Set(ok.map((x) => x.file));
  let extra = [];
  try { extra = fs.readdirSync(SOUNDS_DIR).filter((f) => SUPPORTED.includes(path.extname(f).toLowerCase()) && !listed.has(f)); } catch {}
  if (extra.length) console.warn(`   ⚠️  public/sounds/ da sounds.json'da yo'q ${extra.length} ta ortiqcha audio: ${extra.join(', ')}`);
  else console.log("   Ortiqcha audio:  yo'q");
  return { total, valid: ok.length, extra };
}

/** Lobbida tanlash mumkin bo'lgan raundlar soni (ovozlar soni bilan cheklanadi). */
function soundCount() {
  const n = readUserSounds().length;
  return n > 0 ? n : 5; // test rejimida 5 ta sun'iy ovoz
}

/** Kontur fayli yo'q yoki eskirgan ovozlar ro'yxati. */
function staleContours() {
  return readUserSounds().filter((s) => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(CONTOURS_DIR, `${s.id}.json`), 'utf8'));
      return j.src !== s.contourSig;
    } catch {
      return true;
    }
  });
}

module.exports = { getSoundPool, soundCount, recordSecondsFor, checkSounds, staleContours, readUserSounds, SUPPORTED, SOUNDS_DIR, CONTOURS_DIR };
