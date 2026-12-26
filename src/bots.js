// =============================================================
//  Botlar — yolg'iz sinash uchun avtomatik o'yinchilar.
//  Bot navbati kelganda telefon kabi harakat qiladi: "Yozish" → 3-2-1 → yozish,
//  so'ng asl ovozni o'z mahorati darajasida buzib "taqlid qiladi".
//  Bu yozuv odamlarniki kabi scoring.js orqali baholanadi.
// =============================================================
const crypto = require('crypto');
const config = require('../config');

const BOT_NAMES = ['Bot Ali', 'Bot Zarina', 'Bot Sardor', 'Bot Malika', 'Bot Jasur', 'Bot Nigora'];
const SR = config.scoring.sampleRate;

const rand = (a, b) => a + Math.random() * (b - a);

/** Yangi bot o'yinchi ob'ekti. skill: 0..1 (1 — juda aniq taqlid). */
function createBot(takenNames, takenCharacters, characterIds) {
  const name = BOT_NAMES.find((n) => !takenNames.includes(n.toLowerCase())) || `Bot ${takenNames.length + 1}`;
  const character = characterIds.find((c) => !takenCharacters.includes(c));
  if (!character) return null;
  const id = crypto.randomUUID();
  return {
    id,
    socketId: 'bot:' + id, // haqiqiy socket yo'q; noyob qiymat
    bot: true,
    skill: rand(0.1, 0.65),
    name,
    character,
    total: 0,
    last: null,
    connected: true,
    joinedAt: Date.now(),
  };
}

/**
 * Asl ovozdan botning "taqlidi"ni yasash.
 * Mahorat qancha past bo'lsa: ohang/tezlik ko'proq siljiydi, shovqin va ovoz kuchidagi xatolar ko'payadi.
 * @param {Float32Array} ref  16 kHz asl ovoz
 * @returns {ArrayBuffer} Int16 PCM
 */
function imitate(ref, skill, maxSeconds = config.game.recordSeconds) {
  const miss = 1 - skill;
  // ba'zan bot butunlay adashadi (past mahoratda ehtimoli yuqori)
  const flop = Math.random() < miss * 0.35;

  // ohang va tezlik birga o'zgaradi (qayta namunalash)
  const semis = rand(-1, 1) * (1 + miss * 5);
  const factor = Math.pow(2, semis / 12);
  const len = Math.min(Math.floor(ref.length / factor), SR * maxSeconds);
  const lead = Math.floor(SR * rand(0.2, 0.6));
  const out = new Float32Array(lead + len + Math.floor(SR * 0.3));

  let peak = 0;
  for (const v of ref) peak = Math.max(peak, Math.abs(v));
  const noise = (peak || 0.3) * (0.04 + miss * (flop ? 0.6 : 0.14));
  const wobRate = rand(2, 6), wobPhase = rand(0, 6.28);
  const wobDepth = 0.15 + miss * (flop ? 0.85 : 0.55);
  const gain = rand(0.5, 1.2);

  for (let i = 0; i < len; i++) {
    const t = i * factor;
    const i0 = Math.floor(t);
    const f = t - i0;
    const v = (ref[i0] || 0) * (1 - f) + (ref[i0 + 1] || 0) * f;
    // ovoz kuchidagi xatolar (tebranish)
    const wob = 1 - wobDepth * (0.5 + 0.5 * Math.sin((2 * Math.PI * wobRate * i) / SR + wobPhase));
    out[lead + i] = v * wob * gain;
  }
  for (let i = 0; i < out.length; i++) out[i] += (Math.random() * 2 - 1) * noise;

  const pcm = new Int16Array(out.length);
  for (let i = 0; i < out.length; i++) pcm[i] = Math.max(-1, Math.min(1, out[i])) * 32767;
  return pcm.buffer;
}

/** Ovoz darajasi (monitorda og'iz harakati uchun) — asl ovoz konturidan. */
function levelAt(ref, sec) {
  if (!ref || !ref.length) return Math.random() * 0.4;
  const i = Math.floor(sec * SR);
  let s = 0, n = 0;
  for (let k = i; k < i + 800 && k < ref.length; k++) { s += ref[k] * ref[k]; n++; }
  const rms = n ? Math.sqrt(s / n) : 0;
  return Math.min(1, rms * 5 * rand(0.7, 1.3));
}

/**
 * Botning navbatini o'ynash. room — Room ob'ekti.
 * Har qadamda navbat hali shu botdami, tekshiriladi.
 */
function playTurn(room, p) {
  const still = (stage) => room.phase === 'turn' && room.currentId === p.id && (!stage || room.turnStage === stage);
  const sleep = (sec) => new Promise((r) => setTimeout(r, sec * 1000));

  (async () => {
    await sleep(rand(1.5, 3.5)); // "o'ylab turadi"
    if (!still('waiting')) return;
    room.beginRecording(p.socketId);

    await sleep(config.game.countdownSeconds);
    if (!still('countdown')) return;
    room.recordingStarted(p.socketId);

    // asl ovoz kerak (baholash ham, og'iz harakati ham shunga asoslanadi)
    await Promise.race([room.reference.promise, sleep(8)]);
    const ref = room.reference && room.reference.pcm;
    const dur = Math.min(room.recordSeconds, ref ? ref.length / SR + 0.8 : 3);

    const t0 = Date.now();
    while ((Date.now() - t0) / 1000 < dur) {
      if (!still('recording')) return;
      room.level(p.socketId, levelAt(ref, (Date.now() - t0) / 1000 - 0.3));
      await sleep(0.08);
    }
    if (!still('recording')) return;
    room.recordingStopped(p.socketId);

    const pcm = ref ? imitate(ref, p.skill, room.recordSeconds) : new Int16Array(SR).buffer;
    await room.submitAudio(p.socketId, { pcm, sampleRate: SR });
  })().catch((err) => console.error(`[bot ${p.name}]`, err));
}

/**
 * Test uchun: boshqa o'yinchi navbati boshlanganda har bir bot (kartasi bo'lsa) 30% ehtimol bilan
 * pakostlik kartasini ishlatadi — o'yinchi yozib bo'lguncha tasodifiy paytda.
 * Qoidalar Room.usePrank'da tekshiriladi (botlar ham aldab o'tolmaydi).
 */
function maybePrank(room, targetId) {
  for (const b of room.players) {
    if (!b.bot || b.id === targetId || !b.prankCard) continue;
    if (Math.random() >= (config.game.botPrankChance ?? 0.3)) continue;
    const delay = rand(1.0, 4.5);
    setTimeout(() => {
      if (room.currentId !== targetId || room.phase !== 'turn') return;
      if (!room.canPrankNow()) return;
      const t = room.getPlayer(targetId);
      if (!t || t.prankedOnce) return;
      room.usePrank(b.id);
    }, delay * 1000);
  }
}

module.exports = { createBot, playTurn, imitate, maybePrank };
