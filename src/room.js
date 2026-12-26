// =============================================================
//  Room — bitta o'yin xonasi: o'yinchilar, raundlar, navbat va ballar.
//  Server — yagona haqiqat manbai; host va telefonlar faqat ko'rsatadi.
// =============================================================
const crypto = require('crypto');
const config = require('../config');
const scoring = require('../scoring');
const { getSoundPool, soundCount, recordSecondsFor } = require('./sounds');
const bots = require('./bots');

const G = config.game;
// Pakostlikda o'yinchi yozuvi hostda shu effektlardan biri bilan buziladi (public/js/host/audio.js)
const PRANK_EFFECTS = ['chipmunk', 'robot', 'giant', 'cave'];
// effekt ijro vaqtini qanchaga o'zgartiradi (server javobni shuncha kutadi)
const PRANK_TIME = { chipmunk: (s) => s / 1.5, robot: (s) => s, giant: (s) => s / 0.63, cave: (s) => s + 2.5 };
// public/js/common/characterMeta.js dagi VRM personajlar bilan bir xil bo'lishi shart
const CHARACTER_IDS = ['shino', 'bibi', 'vita', 'viktoriya'];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/**
 * Eshittirish uchun yozuvning boshi/oxiridagi jimlikni kesish.
 * Qaytaradi: { pcm: Int16 ArrayBuffer, sampleRate, seconds } yoki null (ovoz yo'q).
 */
function trimForPlayback(pcm, sampleRate, maxSeconds) {
  if (!pcm || !(pcm.byteLength > 1)) return null;
  const x = scoring._internal.toFloat32(pcm);
  const win = Math.floor(sampleRate * 0.02);
  let max = 0;
  for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i]));
  if (max < 0.01) return null; // deyarli jimlik — eshittirishga arzimaydi
  const thr = max * 0.1;
  let a = 0, b = x.length - 1;
  while (a < x.length && Math.abs(x[a]) < thr) a++;
  while (b > a && Math.abs(x[b]) < thr) b--;
  a = Math.max(0, a - win * 5);
  b = Math.min(x.length - 1, b + win * 10);
  const maxLen = Math.floor(sampleRate * (maxSeconds + 1));
  const part = x.subarray(a, Math.min(b + 1, a + maxLen));
  const out = new Int16Array(part.length);
  for (let i = 0; i < part.length; i++) out[i] = Math.max(-1, Math.min(1, part[i])) * 32767;
  return { pcm: out.buffer, sampleRate, seconds: part.length / sampleRate };
}

class Room {
  constructor(io, code, hostSocket) {
    this.io = io;
    this.code = code;
    this.hostSocketId = hostSocket.id;
    this.players = []; // {id, socketId, name, character, total, last, connected, joinedAt}
    this.leaderId = null;
    this.roundLimit = Math.min(G.maxRounds, soundCount()); // ovozlar sonidan ko'p raund bo'lmaydi
    this.totalRounds = Math.min(G.defaultRounds, this.roundLimit);
    this.recordSeconds = G.recordSeconds; // joriy raund ovoziga moslanadi
    this.mode = 'test';
    this.resetGame();
  }

  get channel() { return 'room:' + this.code; }

  resetGame() {
    this.clearTimer();
    this.phase = 'lobby';     // lobby | listen | turn | result | roundResults | gameOver
    this.turnStage = null;    // waiting | countdown | recording | processing
    this.round = 0;
    this.sounds = [];
    this.sound = null;
    this.turnOrder = [];
    this.turnIndex = -1;
    this.currentId = null;
    this.deadline = null;
    this.reference = null;    // {soundId, deferred, features}
    this.roundScores = {};    // playerId -> score (joriy raund)
    this.lastResult = null;
    this.prank = null;        // joriy navbatdagi pakostlik: {by, target, effect}
    this.token = 0;           // eskirgan taymerlarni bekor qilish uchun
    for (const p of this.players) this.resetPlayerGame(p);
  }

  /** O'yin boshida har bir o'yinchi: 1 ta pakostlik kartasi, qalqonsiz, himoyasiz. */
  resetPlayerGame(p) {
    p.total = 0;
    p.last = null;
    p.prankCard = true;       // butun o'yinga 1 ta karta
    p.shield = false;         // 90+ ball → 🛡 (ko'pi bilan 1 ta)
    p.prankedOnce = false;    // unga allaqachon pakostlik qilingan → "Himoyalangan"
    p.reflectPending = false; // qalqon qaytargan: keyingi navbatdagi bali 0
  }

  // ---------------- yordamchilar ----------------
  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  after(seconds, fn) {
    this.clearTimer();
    const token = ++this.token;
    this.timer = setTimeout(() => {
      if (token === this.token) fn();
    }, seconds * 1000);
  }

  emit(event, data) { this.io.to(this.channel).emit(event, data); }
  emitHost(event, data) { this.io.to(this.hostSocketId).emit(event, data); }

  getPlayer(id) { return this.players.find((p) => p.id === id) || null; }
  getBySocket(socketId) { return this.players.find((p) => p.socketId === socketId) || null; }
  connectedPlayers() { return this.players.filter((p) => p.connected); }

  publicPlayer(p) {
    return {
      id: p.id, name: p.name, character: p.character,
      total: p.total, last: p.last, connected: p.connected, bot: !!p.bot,
      card: !!p.prankCard, shield: !!p.shield, protected: !!p.prankedOnce,
    };
  }

  snapshot() {
    const cur = this.getPlayer(this.currentId);
    return {
      code: this.code,
      phase: this.phase,
      turnStage: this.turnStage,
      round: this.round,
      totalRounds: this.totalRounds,
      mode: this.mode,
      sound: this.sound ? { id: this.sound.id, title: this.sound.title, duration: this.sound.duration, contourUrl: this.sound.contourUrl || null } : null,
      listenPlay: this.phase === 'listen' ? this.listenPlayInfo : null, // telefondagi grafik kursori uchun
      players: this.players.map((p) => this.publicPlayer(p)),
      leaderId: this.leaderId,
      currentId: this.currentId,
      currentName: cur ? cur.name : null,
      turnOrder: this.turnOrder,
      deadline: this.deadline,
      canStart: this.phase === 'lobby' && this.connectedPlayers().length >= G.minPlayers,
      minPlayers: G.minPlayers,
      maxPlayers: G.maxPlayers,
      roundLimit: this.roundLimit,
      recordSeconds: this.recordSeconds,
      countdownSeconds: G.countdownSeconds,
      roundScores: this.roundScores,
      lastResult: this.lastResult,
      prankActive: !!this.prank,   // bu navbatda pakostlik allaqachon ishlatilgan
      prankOpen: this.canPrankNow(), // hozir karta ishlatish mumkinmi (umumiy shartlar)
      serverTime: Date.now(),
    };
  }

  broadcastState() { this.emit('state', this.snapshot()); }

  ranking() {
    return this.players
      .map((p) => ({ id: p.id, name: p.name, character: p.character, total: p.total, round: this.roundScores[p.id] ?? null }))
      .sort((a, b) => b.total - a.total);
  }

  takenCharacters() { return this.players.map((p) => p.character); }

  // ---------------- o'yinchilar ----------------
  join(socket, { name, character, playerId }) {
    // 1) qayta ulanish
    if (playerId) {
      const existing = this.getPlayer(playerId);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        if (existing.removeTimer) { clearTimeout(existing.removeTimer); existing.removeTimer = null; }
        socket.join(this.channel);
        this.emitHost('player:reconnected', { id: existing.id });
        this.broadcastState();
        return { ok: true, player: this.publicPlayer(existing), rejoined: true };
      }
    }

    // 2) yangi o'yinchi
    if (this.phase !== 'lobby') return { ok: false, error: 'started', message: "O'yin allaqachon boshlangan. Keyingi o'yinni kuting." };
    if (this.players.length >= G.maxPlayers) return { ok: false, error: 'full', message: "Xona to'lgan" };

    const cleanName = String(name || '').replace(/[<>]/g, '').trim().slice(0, 16);
    if (!cleanName) return { ok: false, error: 'name', message: 'Ismingizni yozing' };
    if (this.players.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())) {
      return { ok: false, error: 'name', message: 'Bu ism band. Boshqa ism tanlang.' };
    }
    if (!CHARACTER_IDS.includes(character)) return { ok: false, error: 'character', message: 'Personaj tanlang' };
    if (this.takenCharacters().includes(character)) {
      return { ok: false, error: 'character', message: 'Bu personajni boshqa o\'yinchi tanlagan' };
    }

    const p = {
      id: crypto.randomUUID(),
      socketId: socket.id,
      name: cleanName,
      character,
      total: 0,
      last: null,
      connected: true,
      joinedAt: Date.now(),
    };
    this.resetPlayerGame(p);
    this.players.push(p);
    if (!this.leaderId) this.leaderId = p.id;
    socket.join(this.channel);
    this.emitHost('player:joined', { player: this.publicPlayer(p), slot: this.players.length - 1 });
    this.broadcastState();
    return { ok: true, player: this.publicPlayer(p), rejoined: false };
  }

  removePlayer(id) {
    const idx = this.players.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const [p] = this.players.splice(idx, 1);
    if (p.removeTimer) clearTimeout(p.removeTimer);
    if (this.leaderId === id) {
      const human = this.players.find((x) => !x.bot); // botlar boshlovchi bo'lmaydi
      this.leaderId = human ? human.id : null;
    }
    this.emitHost('player:left', { id });
    const s = this.io.sockets.sockets.get(p.socketId);
    if (s) { s.leave(this.channel); s.emit('kicked', { message: "Siz xonadan chiqdingiz" }); }
    this.broadcastState();
  }

  // ---------------- botlar ----------------
  addBot() {
    if (this.phase !== 'lobby') return { ok: false, message: "Botni faqat kutish zalida qo'shish mumkin" };
    if (this.players.length >= G.maxPlayers) return { ok: false, message: "Xona to'lgan" };
    const bot = bots.createBot(
      this.players.map((p) => p.name.toLowerCase()), this.takenCharacters(), CHARACTER_IDS,
    );
    if (!bot) return { ok: false, message: "Bo'sh personaj qolmadi" };
    this.resetPlayerGame(bot);
    this.players.push(bot);
    this.emitHost('player:joined', { player: this.publicPlayer(bot), slot: this.players.length - 1 });
    this.broadcastState();
    return { ok: true };
  }

  removeBot() {
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') return { ok: false };
    const bot = [...this.players].reverse().find((p) => p.bot);
    if (!bot) return { ok: false, message: "Xonada bot yo'q" };
    this.removePlayer(bot.id);
    return { ok: true };
  }

  onPlayerDisconnect(socketId) {
    const p = this.getBySocket(socketId);
    if (!p) return;
    p.connected = false;
    if (this.phase === 'lobby') {
      // kutish zalida — biroz kutamiz, qaytmasa o'chiramiz
      p.removeTimer = setTimeout(() => {
        if (!p.connected && this.phase === 'lobby') this.removePlayer(p.id);
      }, G.lobbyDisconnectGraceSeconds * 1000);
    }
    this.emitHost('player:disconnected', { id: p.id });
    this.broadcastState();
  }

  leave(socketId) {
    const p = this.getBySocket(socketId);
    if (!p) return;
    if (this.phase === 'lobby') this.removePlayer(p.id);
  }

  setRounds(n) {
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') return;
    this.roundLimit = Math.min(G.maxRounds, soundCount());
    const v = Math.max(1, Math.min(this.roundLimit, Math.floor(Number(n) || G.defaultRounds)));
    this.totalRounds = v;
    this.broadcastState();
  }

  // ---------------- o'yin jarayoni ----------------
  async start(byPlayerId = null) {
    if (this.phase !== 'lobby' && this.phase !== 'gameOver') return { ok: false, message: "O'yin allaqachon ketmoqda" };
    if (byPlayerId && byPlayerId !== this.leaderId) return { ok: false, message: "Faqat birinchi kirgan o'yinchi boshlay oladi" };

    // ulanmagan o'yinchilarni kutish zalidan olib tashlaymiz
    if (this.phase === 'lobby') {
      for (const p of this.players.slice()) if (!p.connected) this.removePlayer(p.id);
    }
    if (this.connectedPlayers().length < G.minPlayers) return { ok: false, message: `Kamida ${G.minPlayers} o'yinchi kerak` };

    const wantedRounds = this.totalRounds;
    this.resetGame();
    this.totalRounds = wantedRounds;

    const pool = await getSoundPool();
    this.mode = pool.mode;
    this.sounds = shuffle(pool.sounds).slice(0, this.totalRounds); // bir o'yinda takrorlanmaydi
    this.totalRounds = this.sounds.length;
    this.roundLimit = Math.min(G.maxRounds, pool.sounds.length);
    if (!this.totalRounds) return { ok: false, message: 'Ovozlar topilmadi' };

    this.emit('game:start', { totalRounds: this.totalRounds, mode: this.mode });
    this.after(1.2, () => this.startRound(1));
    this.broadcastState();
    return { ok: true };
  }

  startRound(n) {
    this.round = n;
    this.sound = this.sounds[n - 1];
    this.recordSeconds = this.sound.recordSeconds || G.recordSeconds;
    this.phase = 'listen';
    this.turnStage = null;
    this.currentId = null;
    this.roundScores = {};
    this.lastResult = null;
    this.reference = { soundId: this.sound.id, ...deferred(), features: null };
    this.listenPlayInfo = null;
    // navbat tartibi har raundda tasodifiy
    this.turnOrder = shuffle(this.players.map((p) => p.id));
    this.turnIndex = -1;

    this.emit('round:start', {
      round: n,
      totalRounds: this.totalRounds,
      sound: this.sound,
      recordSeconds: this.recordSeconds,
      listenTimes: this.sound.duration > G.longSoundSeconds ? 1 : G.listenTimes, // uzun ovoz — 1 marta
      turnOrder: this.turnOrder,
    });
    this.broadcastState();
    // host tinglatib bo'lgach 'host:listenDone' yuboradi; javob kelmasa — zaxira taymer
    this.after(40, () => this.listenDone());
  }

  async setReference(soundId, pcm, sampleRate) {
    if (!this.reference || this.reference.soundId !== soundId || this.reference.features) return;
    try {
      const features = await scoring.prepareReference(pcm, sampleRate);
      this.reference.pcm = scoring._internal.toFloat32(pcm); // botlar taqlid qilishi uchun
      this.reference.features = features;
      // sounds.json'da ham, fayldan ham uzunlik aniqlanmagan bo'lsa — haqiqiy asl ovozdan
      if (this.sound && this.sound.id === soundId && !(this.sound.duration > 0)) {
        const sec = this.reference.pcm.length / (Number(sampleRate) || config.scoring.sampleRate);
        this.sound.duration = Math.round(sec * 100) / 100;
        this.sound.recordSeconds = recordSecondsFor(sec);
        this.recordSeconds = this.sound.recordSeconds;
        this.broadcastState();
      }
      this.reference.resolve(features);
      if (features.silent) console.warn(`[${this.code}] asl ovoz juda past yoki jim: ${soundId}`);
    } catch (err) {
      console.error(`[${this.code}] asl ovozni tahlil qilib bo'lmadi:`, err);
      this.reference.resolve(null);
    }
  }

  soundError(soundId, message) {
    if (!this.sound || this.sound.id !== soundId || this.phase !== 'listen') return;
    console.warn(`[${this.code}] ovoz yuklanmadi (${soundId}): ${message}. Raund o'tkazib yuboriladi.`);
    this.emit('toast', { message: `Ovoz yuklanmadi: ${this.sound.title}. Keyingisiga o'tamiz.` });
    // shu ovozni ro'yxatdan olib tashlaymiz
    this.sounds.splice(this.round - 1, 1);
    this.totalRounds = this.sounds.length;
    if (this.round > this.totalRounds) return this.gameOver();
    this.after(1.5, () => this.startRound(this.round));
  }

  /** Host asl ovozni chalishni boshladi (index — nechanchi marta). Vaqt server soati bilan belgilanadi. */
  listenPlay(soundId, index, duration) {
    if (!this.sound || this.sound.id !== soundId || this.phase !== 'listen') return;
    const d = Number(duration);
    this.listenPlayInfo = { at: Date.now(), index: Math.max(0, Math.min(5, Number(index) | 0)), duration: Number.isFinite(d) && d > 0 ? Math.min(d, 15) : null };
    this.broadcastState();
  }

  listenDone() {
    if (this.phase !== 'listen') return;
    this.nextTurn();
  }

  nextTurn() {
    this.turnIndex++;
    if (this.turnIndex >= this.turnOrder.length) return this.endRound();
    const id = this.turnOrder[this.turnIndex];
    const p = this.getPlayer(id);
    if (!p) return this.nextTurn(); // o'yinchi chiqib ketgan

    this.phase = 'turn';
    this.turnStage = 'waiting';
    this.currentId = id;
    this.lastResult = null;
    this.prank = null;
    this.deadline = Date.now() + G.turnTimeoutSeconds * 1000;
    this.emit('turn:start', { playerId: id, name: p.name, deadline: this.deadline, timeout: G.turnTimeoutSeconds });
    this.broadcastState();
    this.after(G.turnTimeoutSeconds, () => this.finishTurn(id, { score: 0, skipped: true, reason: 'timeout' }));
    if (p.bot) bots.playTurn(this, p);
    bots.maybePrank(this, id); // test uchun: botlar boshqa o'yinchi navbatida 30% ehtimol bilan
  }

  // ---------------- pakostlik kartasi ----------------
  /** Umumiy shart: navbat ketmoqda, o'yinchi hali yozib bo'lmagan, oxirgi raund emas, bu navbatda pakostlik yo'q. */
  canPrankNow() {
    return this.phase === 'turn' && ['waiting', 'countdown', 'recording'].includes(this.turnStage) &&
      this.round < this.totalRounds && !this.prank;
  }

  /**
   * O'yinchi (byId) joriy navbatdagi o'yinchiga pakostlik kartasini ishlatadi.
   * Hamma qoidalar shu yerda tekshiriladi — telefon faqat so'rov yuboradi.
   */
  usePrank(byId) {
    const by = this.getPlayer(byId);
    const target = this.getPlayer(this.currentId);
    if (!by || !target) return { ok: false, message: "Hozir navbat yo'q" };
    if (by.id === target.id) return { ok: false, message: "O'zingizga pakostlik qilib bo'lmaydi" };
    if (!by.prankCard) return { ok: false, message: 'Kartangiz allaqachon ishlatilgan' };
    if (this.phase !== 'turn') return { ok: false, message: "Hozir navbat yo'q" };
    if (this.round >= this.totalRounds) return { ok: false, message: "Oxirgi raundda karta ishlatib bo'lmaydi" };
    if (!['waiting', 'countdown', 'recording'].includes(this.turnStage)) return { ok: false, message: "Kech qoldingiz — u yozib bo'ldi" };
    if (this.prank) return { ok: false, message: "Bu navbatda pakostlik qilib bo'lingan" };
    if (target.prankedOnce) return { ok: false, message: `${target.name} himoyalangan` };

    by.prankCard = false;
    target.prankedOnce = true; // bir o'yinchiga butun o'yinda faqat 1 marta
    if (target.shield) {
      // qalqon pakostlikni qaytaradi: pakostlik qilganning keyingi navbatdagi bali 0
      target.shield = false;
      by.reflectPending = true;
      this.prank = { by: by.id, target: target.id, reflected: true };
      console.log(`[${this.code}] 🛡 ${target.name} qalqoni ${by.name} pakostligini qaytardi`);
      this.emit('prank:reflected', { byId: by.id, byName: by.name, targetId: target.id, targetName: target.name });
    } else {
      const effect = PRANK_EFFECTS[crypto.randomInt(PRANK_EFFECTS.length)];
      this.prank = { by: by.id, target: target.id, effect };
      console.log(`[${this.code}] 😈 ${by.name} → ${target.name} (${effect})`);
      // kim qilgani sir: faqat "pakostlik bo'ldi" degan belgi; ism natijadan keyin ochiladi
      this.emitHost('prank:used', { targetId: target.id });
    }
    this.broadcastState();
    return { ok: true, reflected: !!this.prank.reflected };
  }

  /** Joriy navbatdagi o'yinchiga ishlayotgan (qaytarilmagan) pakostlik. */
  activePrankOn(playerId) {
    return this.prank && !this.prank.reflected && this.prank.target === playerId ? this.prank : null;
  }

  // telefon "Yozish" tugmasini bosdi
  beginRecording(socketId) {
    const p = this.getBySocket(socketId);
    if (!p || this.phase !== 'turn' || this.turnStage !== 'waiting' || p.id !== this.currentId) return false;
    this.turnStage = 'countdown';
    this.deadline = null;
    this.emit('turn:countdown', { playerId: p.id, seconds: G.countdownSeconds });
    this.broadcastState();
    // sanoq + yozish + yuklash uchun zaxira taymer
    this.after(G.countdownSeconds + this.recordSeconds + G.uploadTimeoutSeconds,
      () => this.finishTurn(p.id, { score: 0, skipped: true, reason: 'upload-timeout' }));
    return true;
  }

  recordingStarted(socketId) {
    const p = this.getBySocket(socketId);
    if (!p || p.id !== this.currentId || this.turnStage !== 'countdown') return;
    this.turnStage = 'recording';
    this.emit('turn:recording', { playerId: p.id, seconds: this.recordSeconds });
    this.broadcastState();
  }

  recordingStopped(socketId) {
    const p = this.getBySocket(socketId);
    if (!p || p.id !== this.currentId || (this.turnStage !== 'recording' && this.turnStage !== 'countdown')) return;
    this.turnStage = 'processing';
    this.emit('turn:processing', { playerId: p.id });
    this.broadcastState();
  }

  level(socketId, v) {
    const p = this.getBySocket(socketId);
    if (!p || p.id !== this.currentId || this.turnStage !== 'recording') return;
    this.io.to(this.hostSocketId).volatile.emit('turn:level', { v: Math.max(0, Math.min(1, Number(v) || 0)) });
  }

  async submitAudio(socketId, { pcm, sampleRate }) {
    const p = this.getBySocket(socketId);
    if (!p || p.id !== this.currentId || this.phase !== 'turn') return { ok: false };
    if (this.turnStage === 'scoring') return { ok: false };
    if (!['recording', 'processing', 'countdown'].includes(this.turnStage)) return { ok: false };
    this.turnStage = 'scoring';
    this.emit('turn:processing', { playerId: p.id });
    // yuklash taymerini uzaytiramiz: tahlil (va buzilgan sekin ijro) uchun vaqt
    this.after(35, () => this.finishTurn(p.id, { score: 0, skipped: true, reason: 'scoring-timeout' }));

    // Yozuvni monitorda eshittirish (baholash bilan parallel). Ball eshittirish tugagach chiqadi.
    let playbackDone = Promise.resolve();
    const clip = G.playbackRecordings ? trimForPlayback(pcm, Number(sampleRate) || config.scoring.sampleRate, this.recordSeconds) : null;
    if (clip) {
      this.turnStage = 'playback';
      this.emit('turn:playing', { playerId: p.id, seconds: clip.seconds });
      this.broadcastState();
      // pakostlik qilingan bo'lsa — yozuv hostda buzilgan holda ijro etiladi
      const prank = this.activePrankOn(p.id);
      const effect = prank ? prank.effect : null;
      const playSeconds = effect ? PRANK_TIME[effect](clip.seconds) : clip.seconds;
      // monitor eshittirib bo'lgach javob beradi (tarmoq kechikishi hisobga olinadi);
      // javob kelmasa — zaxira taymer
      playbackDone = new Promise((resolve) => {
        this.io.to(this.hostSocketId).timeout((playSeconds + 4) * 1000)
          .emit('turn:playback', { playerId: p.id, pcm: clip.pcm, sampleRate: clip.sampleRate, effect }, () => resolve());
      }).then(() => new Promise((r) => setTimeout(r, 400)));
    }

    let result;
    try {
      const ref = await Promise.race([
        this.reference.promise,
        new Promise((r) => setTimeout(() => r(null), 10000)),
      ]);
      if (!pcm || !(pcm.byteLength > 0)) throw new Error("Bo'sh yozuv");
      result = await scoring.compare(ref, pcm, Number(sampleRate) || config.scoring.sampleRate);
    } catch (err) {
      console.error(`[${this.code}] baholashda xato:`, err.message);
      result = { score: 0, details: {}, reason: 'error' };
    }
    await playbackDone;
    // agar shu orada navbat o'tib ketgan bo'lsa — e'tiborsiz (finishTurn ham tekshiradi)
    if (this.currentId !== p.id) return { ok: false };
    this.finishTurn(p.id, result);
    return { ok: true };
  }

  finishTurn(playerId, result) {
    if (this.phase !== 'turn' || this.currentId !== playerId) return;
    const p = this.getPlayer(playerId);
    let score = Math.max(0, Math.min(100, Math.round(result.score || 0)));
    const realScore = score;
    let reason = result.reason || null;
    // pakostlik: bali aslida qancha bo'lishidan qat'i nazar 0
    const prank = this.activePrankOn(playerId);
    let pranked = null;
    if (prank) {
      const by = this.getPlayer(prank.by);
      pranked = { byId: prank.by, byName: by ? by.name : '?', effect: prank.effect };
      score = 0;
      reason = 'prank';
    }
    // qalqon qaytargan pakostlik: shu o'yinchining navbatdagi bali 0
    let reflected = false;
    if (p && p.reflectPending) {
      p.reflectPending = false;
      reflected = true;
      score = 0;
      if (!prank) reason = 'reflect';
    }
    // 90+ ball → qalqon (ko'pi bilan 1 ta)
    let shieldGained = false;
    if (p && score >= 90 && !p.shield) { p.shield = true; shieldGained = true; }

    if (p) { p.total += score; p.last = score; }
    this.roundScores[playerId] = score;
    this.phase = 'result';
    this.turnStage = null;
    this.deadline = null;
    const izza = score < 40 || !!pranked || reflected;
    this.lastResult = {
      playerId, name: p ? p.name : '', score,
      details: result.details || {}, reason, skipped: !!result.skipped,
      pranked, reflected, shieldGained, izza,
      realScore: pranked || reflected ? realScore : undefined,
    };
    this.emit('turn:result', this.lastResult);
    this.broadcastState();
    // IZZA sahnasi (~3.5 s) va pakostlikda "kim qilgani" ochilishi uchun ko'proq vaqt
    const showFor = pranked ? G.resultShowSeconds + 3.5 : izza ? G.resultShowSeconds + 1.5 : G.resultShowSeconds;
    this.after(showFor, () => this.nextTurn());
  }

  endRound() {
    this.phase = 'roundResults';
    this.currentId = null;
    this.turnStage = null;
    const ranking = this.ranking();
    this.emit('round:results', { round: this.round, totalRounds: this.totalRounds, ranking, sound: this.sound });
    this.broadcastState();
    this.after(G.roundResultsSeconds, () => {
      if (this.round >= this.totalRounds) this.gameOver();
      else this.startRound(this.round + 1);
    });
  }

  gameOver() {
    this.clearTimer();
    this.phase = 'gameOver';
    this.currentId = null;
    this.turnStage = null;
    const ranking = this.ranking();
    this.emit('game:over', { ranking });
    this.broadcastState();
  }

  async restart(byPlayerId = null) {
    if (this.phase !== 'gameOver') return { ok: false };
    if (byPlayerId && byPlayerId !== this.leaderId) return { ok: false, message: "Faqat birinchi kirgan o'yinchi qayta boshlay oladi" };
    // ulanmagan o'yinchilar chiqariladi
    for (const p of this.players.slice()) if (!p.connected) this.removePlayer(p.id);
    if (this.connectedPlayers().length < G.minPlayers) {
      this.resetGame();
      this.broadcastState();
      this.emit('game:lobby', {});
      return { ok: true, lobby: true };
    }
    this.phase = 'lobby';
    return this.start();
  }

  destroy() {
    this.clearTimer();
    for (const p of this.players) if (p.removeTimer) clearTimeout(p.removeTimer);
    this.emit('room:closed', { message: "O'yin tugadi" });
    this.io.in(this.channel).socketsLeave(this.channel);
  }
}

module.exports = { Room, CHARACTER_IDS };
