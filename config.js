// =============================================================
//  Ovoz taqlid — sozlamalar
//  Bu yerdagi qiymatlarni o'zgartirib, o'yinni sozlashingiz mumkin.
// =============================================================

// ---------- .env fayli (ixtiyoriy, faqat lokal uchun) ----------
// Render'da .env bo'lmaydi — u yerda muhit o'zgaruvchilari panel orqali beriladi.
(function loadDotEnv() {
  const fs = require('fs');
  const path = require('path');
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value; // haqiqiy muhit o'zgaruvchisi ustun
  }
})();

const truthy = (v) => ['1', 'true', 'yes', 'on'].includes(String(v || '').toLowerCase());

module.exports = {
  // ---------- Server ----------
  port: Number(process.env.PORT) || 3000,
  // Lokal HTTPS (self-signed). Faqat USE_LOCAL_HTTPS=true bo'lsa yoqiladi.
  // Render HTTPS'ni o'zi beradi — u yerda bu o'zgaruvchini bermang (server oddiy HTTP'da ishlaydi).
  // (Eski HTTPS=1 ko'rinishi ham qo'llab-quvvatlanadi.)
  useLocalHttps: truthy(process.env.USE_LOCAL_HTTPS) || truthy(process.env.HTTPS),
  // QR kod ichidagi tashqi manzil. Tartib: PUBLIC_URL → RENDER_EXTERNAL_URL → lokal tarmoq IP:port.
  // Masalan: PUBLIC_URL=https://ovoz-taqlid.onrender.com
  publicUrl: process.env.PUBLIC_URL || '',
  renderUrl: process.env.RENDER_EXTERNAL_URL || '',
  // Monitor sahifasi qisqa uzilsa (tarmoq), xona shuncha soniya saqlanib turadi.
  // Sahifa yopilsa — xona darhol o'chiriladi.
  hostReconnectGraceSeconds: 15,

  // ---------- O'yin ----------
  game: {
    maxPlayers: 4,
    minPlayers: 2,
    defaultRounds: 5,
    maxRounds: 18,             // amalda ovozlar soni bilan ham cheklanadi
    listenTimes: 2,            // asl ovoz necha marta qo'yiladi
    longSoundSeconds: 5,       // bundan uzun ovoz faqat 1 marta qo'yiladi
    soundsVersion: 3,          // ovozlar to'plami versiyasi (URL'dagi ?v= — brauzer keshi uchun)
    countdownSeconds: 3,       // 3-2-1 sanog'i
    // Yozish vaqti har ovozga moslanadi: uzunlik + recordPadSeconds,
    // [minRecordSeconds, maxRecordSeconds] oralig'ida.
    recordPadSeconds: 2,
    minRecordSeconds: 4,
    maxRecordSeconds: 10,
    recordSeconds: 5,          // zaxira: ovoz uzunligi noma'lum bo'lsa
    turnTimeoutSeconds: 20,    // shu vaqt ichida "Yozish" bosilmasa — 0 ball
    uploadTimeoutSeconds: 20,  // yozuv serverga kelmasa — 0 ball
    resultShowSeconds: 5,      // ball ko'rsatiladigan vaqt
    playbackRecordings: true,  // o'yinchi yozuvi baholashdan oldin monitorda qayta eshittiriladi
    roundResultsSeconds: 7,    // raund reytingi ko'rsatiladigan vaqt
    lobbyDisconnectGraceSeconds: 45, // kutish zalida uzilgan o'yinchi shuncha kutib turiladi
    botPrankChance: 0.3,       // botlar boshqa o'yinchi navbatida pakostlik kartasini ishlatish ehtimoli
  },

  // ---------- Baholash ----------
  scoring: {
    sampleRate: 16000,         // tahlil chastotasi (telefon va host shunga moslab yuboradi)
    maxReferenceSeconds: 12,   // asl ovozning eng ko'p uzunligi
    frameSize: 1024,           // tahlil oynasi (namuna)
    hopSize: 256,              // oynalar orasidagi qadam (≈16 ms)

    // Og'irliklar (yig'indisi 1 bo'lishi shart emas — avtomatik normallanadi)
    weights: {
      pitch: 0.40,   // ohang konturi (DTW)
      energy: 0.30,  // ovoz kuchi o'zgarishi / RMS envelope (DTW)
      rhythm: 0.20,  // ritm va uzunlik
      timbre: 0.10,  // tembr (spektral xususiyatlar)
    },

    // Jimlikni aniqlash
    silenceRms: 0.008,          // shundan past RMS — jimlik (normallashdan OLDIN)
    trimRelative: 0.08,         // boshi/oxiridagi jimlikni kesish chegarasi (maks. RMS'ga nisbatan)
    minVoicedSeconds: 0.25,     // bundan qisqa ovoz — 0 ball
    quietPenaltyRms: 0.02,      // bundan past o'rtacha ovoz — jarima
    quietPenaltyFactor: 0.6,    // jarima koeffitsienti

    // Ohang
    minPitchHz: 70,
    maxPitchHz: 1400,
    pitchClarity: 0.75,          // pitchy aniqligi chegarasi (0..1)
    pitchToleranceSemitones: 4,  // shuncha yarim ton o'rtacha farq — 0 ball
    pitchKeyInvariant: 0.75,     // 1 = faqat kontur, 0 = mutlaq balandlik ham muhim

    // Ball egri chizig'i: xom ball [min..max] oralig'i 0..100 ga cho'ziladi
    curve: { min: 0.28, max: 0.9 },

    dtwBand: 0.25,               // DTW Sakoe-Chiba oynasi (ketma-ketlik uzunligiga nisbatan)
    dtwMaxLength: 160,           // DTW uchun ketma-ketlik shu uzunlikkacha siqiladi
  },
};
