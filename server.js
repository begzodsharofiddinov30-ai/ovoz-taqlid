// =============================================================
//  Ovoz taqlid — server (Express + Socket.io)
//    /host        — umumiy monitor (3D sahna)
//    /join/:code  — telefon sahifasi
// =============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const { Server } = require('socket.io');
const crypto = require('crypto');
const QRCode = require('qrcode');

const config = require('./config');
const { Room } = require('./src/room');

const PUBLIC = path.join(__dirname, 'public');
const app = express();
app.disable('x-powered-by');
// Render (va boshqa proksilar) orqasida: X-Forwarded-Proto / Host sarlavhalariga ishonamiz
app.set('trust proxy', 1);

// ---------------- HTTP marshrutlar ----------------
app.get('/', (req, res) => res.redirect('/host'));
app.get('/host', (req, res) => res.sendFile(path.join(PUBLIC, 'host.html')));
app.get(['/join', '/join/:code'], (req, res) => res.sendFile(path.join(PUBLIC, 'join.html')));
// Render health check
app.get('/health', (req, res) => res.status(200).type('text/plain').send('OK'));
app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size }));

// Three.js — node_modules'dan (CDN'siz, lokal tarmoqda ham ishlaydi)
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules', 'three'), {
  maxAge: '7d',
  index: false,
}));
// pitchy (telefonda ohangni aniqlash) va uning bog'liqligi fft.js (CommonJS → ES modul o'rami)
app.use('/vendor/pitchy', express.static(path.join(__dirname, 'node_modules', 'pitchy'), { maxAge: '7d', index: false }));
let fftModule = null;
app.get('/vendor/fft.js', (req, res) => {
  if (!fftModule) {
    const src = fs.readFileSync(require.resolve('fft.js'), 'utf8');
    fftModule = `const module = { exports: {} }; const exports = module.exports;\n${src}\nexport default module.exports;\n`;
  }
  res.type('application/javascript').set('Cache-Control', 'public, max-age=604800').send(fftModule);
});
app.use('/vendor/three-vrm', express.static(path.join(__dirname, 'node_modules', '@pixiv', 'three-vrm', 'lib'), {
  maxAge: '7d',
  index: false,
}));
// VRM modellar (~15 MB) va ularning rasmlari: uzoq muddatli kesh — har biri bir marta yuklanadi.
// Fayl almashtirilsa, public/js/common/characterMeta.js dagi MODEL_VERSION ni oshiring.
app.use('/models', express.static(path.join(PUBLIC, 'models'), {
  index: false,
  setHeaders: (res, file) => {
    if (/\.(vrm|png)$/i.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', 'no-cache');
    if (/\.vrm$/i.test(file)) res.setHeader('Content-Type', 'model/gltf-binary');
  },
}));
app.use('/sounds', express.static(path.join(PUBLIC, 'sounds'), {
  setHeaders: (res, file) => {
    if (file.endsWith('.json')) res.setHeader('Cache-Control', 'no-store');
    // ?v=<xesh> bilan so'ralgan audio o'zgarmaydi (fayl almashsa xesh ham almashadi);
    // versiyasiz so'rov esa har safar serverdan tekshiriladi — eski ovoz keshda qolmaydi
    else if (res.req && res.req.query && res.req.query.v) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    else res.setHeader('Cache-Control', 'no-cache');
  },
}));
// G'olib musiqasi (~3.5 MB): uzoq muddatli kesh — fayl almashsa audio.js dagi MUSIC_URL versiyasini oshiring
app.use('/music', express.static(path.join(PUBLIC, 'music'), {
  index: false,
  setHeaders: (res) => res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'),
}));
app.use(express.static(PUBLIC, { index: false }));

// ---------------- server (HTTP yoki HTTPS) ----------------
function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return null;
}

/**
 * Lokal HTTPS uchun sertifikat: certs/key.pem + certs/cert.pem.
 * Fayllar bo'lmasa — avtomatik yaratishga urinadi; bo'lmasa null (server HTTP'da ishlaydi).
 */
function loadOrCreateCert() {
  const dir = path.join(__dirname, 'certs');
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  try {
    if (fs.existsSync(keyFile) && fs.existsSync(certFile)) {
      return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
    }
    return createCert(dir, keyFile, certFile);
  } catch (err) {
    console.warn(`⚠️  Sertifikatni yuklab/yaratib bo'lmadi (${err.message}). Server oddiy HTTP'da ishlaydi.`);
    return null;
  }
}

function createCert(dir, keyFile, certFile) {
  console.log("🔐 Sertifikat topilmadi — self-signed sertifikat yaratilmoqda (certs/)...");
  const selfsigned = require('selfsigned');
  const ip = lanAddress();
  const altNames = [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }];
  if (ip) altNames.push({ type: 7, ip });
  const pems = selfsigned.generate([{ name: 'commonName', value: ip || 'localhost' }], {
    days: 825, keySize: 2048, algorithm: 'sha256',
    extensions: [{ name: 'subjectAltName', altNames }],
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private);
  fs.writeFileSync(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

const tlsOptions = config.useLocalHttps ? loadOrCreateCert() : null;
const useHttps = !!tlsOptions;
const server = useHttps ? https.createServer(tlsOptions, app) : http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 6 * 1024 * 1024, // ovoz yozuvlari uchun
  pingInterval: 10000,
  pingTimeout: 15000,
});

// ---------------- xonalar ----------------
/** @type {Map<string, Room>} */
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // chalkash belgilar (0/O, 1/I) yo'q

function newCode() {
  for (let i = 0; i < 1000; i++) {
    let c = '';
    for (let k = 0; k < 4; k++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error("Bo'sh kod topilmadi");
}

const isLocalHost = (h) =>
  /^(localhost|127\.|0\.0\.0\.0|::1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h.endsWith('.local');

/**
 * QR kod va join havolasi uchun tashqi manzil. Tartib:
 *   1) PUBLIC_URL  2) RENDER_EXTERNAL_URL  3) lokal tarmoq IP:port
 * (3-holatda monitor ngrok kabi tashqi domen orqali ochilgan bo'lsa — o'sha domen olinadi.)
 */
function joinBase(origin) {
  if (config.publicUrl) return config.publicUrl.replace(/\/+$/, '');
  if (config.renderUrl) return config.renderUrl.replace(/\/+$/, '');
  try {
    const u = new URL(origin);
    if (!isLocalHost(u.hostname)) return u.origin; // masalan ngrok domeni
  } catch { /* origin yo'q yoki noto'g'ri */ }
  const ip = lanAddress();
  const proto = useHttps ? 'https' : 'http';
  if (ip) return `${proto}://${ip}:${config.port}`;
  try { return new URL(origin).origin; } catch { return ''; }
}

function closeRoom(room) {
  if (rooms.get(room.code) !== room) return;
  if (room.hostTimer) clearTimeout(room.hostTimer);
  console.log(`🛑 Xona yopildi: ${room.code}`);
  rooms.delete(room.code);
  room.destroy();
}

const safe = (fn) => (...args) => {
  try {
    const r = fn(...args);
    if (r && typeof r.catch === 'function') r.catch((e) => console.error('[socket]', e));
  } catch (e) {
    console.error('[socket]', e);
  }
};
const ackOf = (args) => (typeof args[args.length - 1] === 'function' ? args[args.length - 1] : () => {});

io.on('connection', (socket) => {
  let hostRoom = null;   // bu socket host bo'lsa
  let playerRoom = null; // bu socket o'yinchi bo'lsa

  // ======== HOST ========
  socket.on('host:create', safe(async (data = {}, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    if (hostRoom) closeRoom(hostRoom);
    const code = newCode();
    const room = new Room(io, code, socket);
    room.hostToken = crypto.randomUUID();
    rooms.set(code, room);
    hostRoom = room;
    socket.join(room.channel);

    const base = joinBase(data.origin || '');
    const joinUrl = `${base}/join/${code}`;
    const qr = await QRCode.toDataURL(joinUrl, { margin: 1, width: 512, errorCorrectionLevel: 'M' });
    room.joinInfo = { code, joinUrl, qr, game: config.game, roundLimit: room.roundLimit };
    console.log(`🎤 Yangi xona: ${code}  →  ${joinUrl}`);
    ack({ ok: true, ...room.joinInfo, hostToken: room.hostToken });
    room.broadcastState();
  }));

  // Monitor qisqa uzilib qayta ulandi — o'sha xonani davom ettiradi
  socket.on('host:resume', safe((data = {}, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(String(data.code || '').toUpperCase());
    if (!room || !room.hostToken || room.hostToken !== data.hostToken) return ack({ ok: false });
    if (room.hostTimer) { clearTimeout(room.hostTimer); room.hostTimer = null; }
    room.hostSocketId = socket.id;
    hostRoom = room;
    socket.join(room.channel);
    console.log(`🔁 Monitor qayta ulandi: ${room.code}`);
    ack({ ok: true, ...room.joinInfo, hostToken: room.hostToken });
    room.broadcastState();
  }));

  // Monitor sahifasi yopildi — xona darhol o'chiriladi
  socket.on('host:close', safe(() => {
    if (hostRoom) { closeRoom(hostRoom); hostRoom = null; }
  }));

  socket.on('host:rounds', safe((n) => hostRoom && hostRoom.setRounds(n)));
  socket.on('host:start', safe(async (...args) => {
    const ack = ackOf(args);
    if (!hostRoom) return ack({ ok: false });
    ack(await hostRoom.start());
  }));
  socket.on('host:restart', safe(async (...args) => {
    const ack = ackOf(args);
    if (!hostRoom) return ack({ ok: false });
    ack(await hostRoom.restart());
  }));
  socket.on('host:addBot', safe((...args) => ackOf(args)(hostRoom ? hostRoom.addBot() : { ok: false })));
  socket.on('host:removeBot', safe((...args) => ackOf(args)(hostRoom ? hostRoom.removeBot() : { ok: false })));
  socket.on('host:kick', safe((id) => hostRoom && hostRoom.phase === 'lobby' && hostRoom.removePlayer(id)));
  socket.on('host:reference', safe((data = {}) => {
    if (!hostRoom || !data.pcm) return;
    hostRoom.setReference(String(data.soundId), data.pcm, Number(data.sampleRate));
  }));
  socket.on('host:soundError', safe((data = {}) => hostRoom && hostRoom.soundError(String(data.soundId), String(data.message || ''))));
  socket.on('host:listenDone', safe(() => hostRoom && hostRoom.listenDone()));
  socket.on('host:listenPlay', safe((data = {}) => hostRoom && hostRoom.listenPlay(String(data.soundId), data.index, data.duration)));

  // ======== O'YINCHI ========
  socket.on('room:check', safe((data = {}, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(String(data.code || '').toUpperCase());
    if (!room) return ack({ ok: false, error: 'notfound', message: 'Xona topilmadi. Kodni tekshiring.' });
    const known = data.playerId && room.getPlayer(data.playerId);
    ack({
      ok: true,
      code: room.code,
      full: !known && room.players.length >= config.game.maxPlayers,
      started: !known && room.phase !== 'lobby',
      known: !!known,
      taken: room.takenCharacters(),
    });
  }));

  socket.on('player:join', safe((data = {}, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(String(data.code || '').toUpperCase());
    if (!room) return ack({ ok: false, error: 'notfound', message: 'Xona topilmadi' });
    if (playerRoom && playerRoom !== room) playerRoom.onPlayerDisconnect(socket.id);
    const res = room.join(socket, data);
    if (res.ok) playerRoom = room;
    ack({ ...res, state: res.ok ? room.snapshot() : null });
  }));

  socket.on('player:leave', safe(() => { if (playerRoom) { playerRoom.leave(socket.id); playerRoom = null; } }));

  const me = () => (playerRoom ? playerRoom.getBySocket(socket.id) : null);

  socket.on('player:start', safe(async (...args) => {
    const ack = ackOf(args);
    const p = me();
    if (!p) return ack({ ok: false });
    ack(await playerRoom.start(p.id));
  }));
  socket.on('player:restart', safe(async (...args) => {
    const ack = ackOf(args);
    const p = me();
    if (!p) return ack({ ok: false });
    ack(await playerRoom.restart(p.id));
  }));

  // birinchi kirgan o'yinchi (👑) telefonidan ham bot qo'shishi mumkin
  socket.on('player:addBot', safe((...args) => {
    const p = me();
    ackOf(args)(p && p.id === playerRoom.leaderId ? playerRoom.addBot() : { ok: false, message: "Faqat boshlovchi bot qo'sha oladi" });
  }));
  socket.on('player:removeBot', safe((...args) => {
    const p = me();
    ackOf(args)(p && p.id === playerRoom.leaderId ? playerRoom.removeBot() : { ok: false });
  }));

  // 😈 pakostlik kartasi — joriy navbatdagi o'yinchiga (qoidalarni server tekshiradi)
  socket.on('player:prank', safe((...args) => {
    const ack = ackOf(args);
    const p = me();
    if (!p) return ack({ ok: false });
    ack(playerRoom.usePrank(p.id));
  }));

  socket.on('turn:begin', safe((...args) => {
    const ack = ackOf(args);
    ack({ ok: !!playerRoom && playerRoom.beginRecording(socket.id) });
  }));
  socket.on('turn:recStart', safe(() => playerRoom && playerRoom.recordingStarted(socket.id)));
  socket.on('turn:recStop', safe(() => playerRoom && playerRoom.recordingStopped(socket.id)));
  socket.on('rec:level', (v) => playerRoom && playerRoom.level(socket.id, v));
  socket.on('turn:audio', safe(async (data = {}, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    if (!playerRoom) return ack({ ok: false });
    ack(await playerRoom.submitAudio(socket.id, data));
  }));

  // ======== uzilish ========
  socket.on('disconnect', () => {
    if (hostRoom) {
      // monitor uzildi: qisqa tarmoq uzilishi bo'lishi mumkin — biroz kutamiz,
      // qaytmasa xona o'chiriladi (sahifa yopilganda 'host:close' darhol o'chiradi)
      const room = hostRoom;
      hostRoom = null;
      if (room.hostSocketId === socket.id && rooms.get(room.code) === room) {
        room.hostTimer = setTimeout(() => closeRoom(room), config.hostReconnectGraceSeconds * 1000);
      }
    }
    if (playerRoom) playerRoom.onPlayerDisconnect(socket.id);
  });
});

/** Telefondagi ohang chizig'i: kontur fayli yo'q/eskirgan bo'lsa — fonda hisoblash skripti ishga tushadi. */
function checkContours() {
  let stale = [];
  try { stale = require('./src/sounds').staleContours(); } catch (err) { console.warn('   Konturlar:       tekshirib bo\'lmadi —', err.message); return; }
  if (!stale.length) { console.log('   Konturlar:       tayyor'); return; }
  console.log(`   Konturlar:       ${stale.length} tasi yo'q/eskirgan → fonda hisoblanmoqda (scripts/build-contours.js)`);
  const child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'scripts', 'build-contours.js')], { stdio: 'inherit' });
  child.on('error', (err) => console.warn('[contours] skript ishga tushmadi:', err.message));
}

server.listen(config.port, () => {
  const proto = useHttps ? 'https' : 'http';
  const ip = lanAddress();
  console.log('\n🎤 Ovoz taqlid serveri ishga tushdi');
  console.log(`   Rejim:           ${useHttps ? 'HTTPS (lokal, self-signed)' : 'HTTP'}  ·  port ${config.port}`);
  if (config.publicUrl || config.renderUrl) {
    console.log(`   Tashqi manzil:   ${(config.publicUrl || config.renderUrl).replace(/\/+$/, '')}/host`);
  } else {
    console.log(`   Shu kompyuterda: ${proto}://localhost:${config.port}/host`);
    if (ip) console.log(`   Lokal tarmoq:    ${proto}://${ip}:${config.port}/host`);
    if (!useHttps) {
      console.log("   ⚠️  Telefonda mikrofon faqat HTTPS'da ishlaydi. Lokal sinash: USE_LOCAL_HTTPS=true npm start yoki ngrok (README).");
    }
  }
  require('./src/sounds').checkSounds();
  checkContours();
  console.log('');
});
