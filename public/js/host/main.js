// =============================================================
//  Host (monitor) — Socket.io hodisalarini 3D sahnaga bog'laydi.
// =============================================================
import { Stage } from './stage.js';
import { Actor } from './actors.js';
import { Confetti } from './confetti.js';
import { HostAudio } from './audio.js';
import { updateTweens, wait } from './tween.js';
import { preloadAll, onProgress } from './vrmLoader.js';

const $ = (id) => document.getElementById(id);

const stage = new Stage($('scene'));
const confetti = new Confetti(stage.scene);
const audio = new HostAudio();
const actors = new Map(); // playerId -> Actor
const socket = io({ autoConnect: false, transports: ['websocket', 'polling'] });

let state = null;
let room = null;            // { code, joinUrl, qrImg, game }
let clockSkew = 0;
let roundToken = 0;         // eskirgan raund jarayonlarini to'xtatish uchun
let currentTurnId = null;

stage.onUpdate((dt, t, rawDt) => {
  updateTweens(rawDt);
  confetti.update(dt);
  for (const a of actors.values()) a.update(dt, t);
});

stage.screen.set('message', { title: '🎤 Ovoz taqlid', sub: 'Boshlash uchun ekranni bosing' });

// ---------------- VRM personajlar: sahifa ochilishi bilan fonda yuklanadi ----------------
onProgress(({ percent, ready, failed, count, done }) => {
  const el = $('modelLoad');
  if (done) {
    el.textContent = failed ? `⚠️ ${failed} ta personaj yuklanmadi — oddiy personaj ishlatiladi` : '✅ Personajlar tayyor';
    setTimeout(() => { el.hidden = true; }, failed ? 8000 : 2500);
  } else {
    el.hidden = false;
    el.textContent = `Personajlar yuklanmoqda: ${percent}% (${ready}/${count})`;
  }
  $('modelBar').style.width = percent + '%';
});
preloadAll();

// Mualliflar: public/models/LITSENZIYA.txt dan
fetch('/models/LITSENZIYA.txt').then((r) => (r.ok ? r.text() : Promise.reject())).then((txt) => {
  const author = ((txt.match(/^Muallif:\s*(.+)$/m) || [])[1] || '').replace(/\s*\(.*?\)\s*$/, '').trim();
  const lic = ((txt.match(/^Litsenziya:\s*(\S+)/m) || [])[1] || '').trim();
  if (author) $('credits').textContent = `Mualliflar · 3D personajlar: ${author}${lic ? ` (${lic})` : ''}`;
}).catch(() => { /* standart matn qoladi */ });

// ---------------- UI yordamchilari ----------------
function toast(msg, ms = 3500) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

function updatePanel() {
  const panel = $('panel');
  if (!state) { panel.className = 'panel hidden'; return; }
  const lobby = state.phase === 'lobby';
  const over = state.phase === 'gameOver';
  panel.className = 'panel' + (lobby || over ? '' : ' hidden');
  $('startBtn').hidden = !lobby;
  $('restartBtn').hidden = !over;
  $('roundsWrap').hidden = !(lobby || over);
  const botCount = state.players.filter((p) => p.bot).length;
  $('botRow').hidden = !lobby;
  $('addBotBtn').disabled = state.players.length >= state.maxPlayers;
  $('removeBotBtn').disabled = botCount === 0;
  $('startBtn').disabled = !state.canStart;
  $('panelHint').textContent = lobby
    ? (state.canStart ? `${state.players.length} o'yinchi tayyor` : `Kamida ${state.minPlayers} o'yinchi kerak`)
    : "O'yin tugadi!";
  const sel = $('rounds');
  if (state.roundLimit && sel.options.length !== state.roundLimit) fillRounds(state.roundLimit);
  if (document.activeElement !== sel && Number(sel.value) !== state.totalRounds && (lobby || over)) sel.value = String(state.totalRounds);
  $('modeBadge').hidden = !(state.mode === 'test' && !lobby);
}

function lobbyScreen() {
  if (!room || !state) return;
  stage.screen.set('lobby', {
    code: room.code,
    url: room.joinUrl.replace(/^https?:\/\//, ''),
    qrImg: room.qrImg,
    players: state.players,
    max: state.maxPlayers,
    min: state.minPlayers,
  }, false);
}

const roundLabel = () => (state && state.round ? `${state.round}/${state.totalRounds}-raund` : '');

// ---------------- personajlar ----------------
function layoutHomes(walk = true) {
  if (!state) return;
  state.players.forEach((p, i) => {
    const a = actors.get(p.id);
    if (!a) return;
    const home = stage.homeSlot(i, state.players.length);
    const moved = home.distanceTo(a.home) > 0.01;
    a.home.copy(home);
    if (moved && walk && a.anim === 'idle' && p.id !== currentTurnId) a.goHome();
  });
}

function addActor(p, animate) {
  if (actors.has(p.id)) return actors.get(p.id);
  const a = new Actor(stage.scene, p, { lookTarget: stage.camera });
  actors.set(p.id, a);
  const idx = state ? state.players.findIndex((x) => x.id === p.id) : actors.size - 1;
  const home = stage.homeSlot(idx < 0 ? actors.size - 1 : idx, 4);
  a.home.copy(home);
  if (animate) a.enter(home);
  else a.root.position.copy(home);
  return a;
}

function syncActors() {
  if (!state) return;
  const ids = new Set(state.players.map((p) => p.id));
  for (const [id, a] of actors) {
    if (!ids.has(id)) { actors.delete(id); a.leave(); }
  }
  for (const p of state.players) {
    const a = addActor(p, false);
    a.setConnected(p.connected);
  }
  layoutHomes();
}

function clearActors() {
  for (const a of actors.values()) a.dispose();
  actors.clear();
}

// ---------------- xona yaratish ----------------
function createRoom() {
  clearActors();
  state = null;
  stage.setMicVisible(true);
  stage.showPodium(false);
  socket.emit('host:create', { origin: location.origin }, (res) => {
    if (!res || !res.ok) return toast('Xona yaratib bo\'lmadi');
    applyRoom(res);
    stage.shot('lobby', 1.2);
    stage.showPodium(false);
    checkSoundsMode();
  });
}

/** Xona ma'lumotlarini (kod, QR, havola) UI'ga qo'yish. */
function applyRoom(res) {
  const img = new Image();
  img.onload = () => { stage.screen.dirty = true; };
  img.src = res.qr;
  room = { ...res, qrImg: img };
  $('hudCode').textContent = res.code;
  $('hudUrl').textContent = res.joinUrl.replace(/^https?:\/\//, '');
  $('hud').hidden = false;
  // raundlar tanlovi (ovozlar sonidan ko'p bo'lmaydi)
  fillRounds(res.roundLimit || res.game.maxRounds);
  $('rounds').value = String(Math.min(res.game.defaultRounds, res.roundLimit || res.game.defaultRounds));
}

function fillRounds(limit) {
  const sel = $('rounds');
  const keep = sel.value;
  sel.innerHTML = '';
  for (let i = 1; i <= limit; i++) {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = `${i} raund`;
    sel.appendChild(o);
  }
  if (keep && Number(keep) <= limit) sel.value = keep;
}

async function checkSoundsMode() {
  try {
    const list = await fetch('/sounds/sounds.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.json());
    $('lobbyMode').hidden = Array.isArray(list) && list.length > 0;
  } catch {
    $('lobbyMode').hidden = false;
  }
}

// ---------------- socket hodisalari ----------------
socket.on('connect', () => {
  $('offline').hidden = true;
  // qisqa uzilishdan keyin o'sha xonaga qaytishga urinamiz (o'yinchilar joyida qoladi)
  if (room && room.hostToken) {
    socket.emit('host:resume', { code: room.code, hostToken: room.hostToken }, (res) => {
      if (res && res.ok) {
        const keepSel = $('rounds').value;
        applyRoom(res);
        $('rounds').value = keepSel;
        toast('Server bilan aloqa tiklandi');
      } else {
        toast("Oldingi xona yopilgan — yangi xona ochildi");
        createRoom();
      }
    });
  } else {
    createRoom();
  }
});

// Sahifa yopilsa — xona darhol o'chiriladi va telefonlarda "O'yin tugadi" chiqadi
window.addEventListener('pagehide', () => { if (socket.connected) socket.emit('host:close'); });

socket.on('disconnect', () => {
  $('offline').hidden = false;
  roundToken++;
  audio.stop();
});

socket.on('state', (s) => {
  state = s;
  clockSkew = Date.now() - s.serverTime;
  syncActors();
  updatePanel();
  if (s.phase === 'lobby') lobbyScreen();
});

socket.on('player:joined', ({ player }) => {
  if (!state) return;
  if (!state.players.find((p) => p.id === player.id)) state.players.push(player);
  addActor(player, true);
  audio.pop();
});

socket.on('player:left', ({ id }) => {
  const a = actors.get(id);
  if (a) { actors.delete(id); a.leave(); }
});

socket.on('toast', ({ message }) => toast(message));

socket.on('game:start', ({ totalRounds, mode }) => {
  roundToken++;
  currentTurnId = null;
  stage.setSpot(false);
  stage.showPodium(false);
  stage.setMicVisible(true);
  for (const a of actors.values()) a.goHome();
  stage.shot('wide', 1.2);
  stage.screen.set('message', {
    title: "O'yin boshlanmoqda!",
    sub: `${totalRounds} raund${mode === 'test' ? ' · TEST REJIMI (sun\'iy ovozlar)' : ''}`,
    color: '#ffd23d',
  });
  audio.fanfare();
});

socket.on('round:start', async ({ round, totalRounds, sound, listenTimes }) => {
  const token = ++roundToken;
  currentTurnId = null;
  stage.setSpot(false);
  for (const a of actors.values()) if (a.anim === 'idle') a.goHome();
  stage.shot('listen', 1.4);
  const label = `${round}/${totalRounds}-raund`;
  stage.screen.set('listen', { title: sound.title, status: 'Yuklanmoqda...', times: listenTimes, playIndex: 0, roundLabel: label }, true);

  let item;
  try {
    item = await audio.load(sound);
  } catch (err) {
    console.error(err);
    if (token === roundToken) socket.emit('host:soundError', { soundId: sound.id, message: String(err.message || err) });
    return;
  }
  if (token !== roundToken) return;
  // asl ovozni serverga yuborish (baholash uchun)
  socket.emit('host:reference', { soundId: sound.id, pcm: item.pcm, sampleRate: item.sampleRate });
  stage.screen.patch({ peaks: item.peaks, status: 'Diqqat bilan tinglang!' });
  await wait(1.2);

  for (let i = 0; i < listenTimes; i++) {
    if (token !== roundToken) return;
    stage.screen.patch({ status: `🔊 Tinglang (${i + 1}/${listenTimes})`, playIndex: i + 1, progress: 0 });
    // personajlar mikrofon tomonga qarab tinglaydi
    for (const a of actors.values()) a.listen(stage.micPos);
    await audio.play(item, (p) => { stage.screen.data.progress = p; });
    await wait(i < listenTimes - 1 ? 0.9 : 0.6);
  }
  for (const a of actors.values()) a.stopListen();
  if (token !== roundToken) return;
  stage.screen.patch({ status: 'Endi takrorlash navbati!', progress: 1 });
  await wait(0.8);
  if (token === roundToken) socket.emit('host:listenDone');
});

socket.on('turn:start', async ({ playerId, deadline, timeout }) => {
  roundToken++; // tinglash tugadi
  for (const x of actors.values()) x.stopListen();
  currentTurnId = playerId;
  const p = state && state.players.find((x) => x.id === playerId);
  const a = actors.get(playerId);
  stage.screen.set('turn', {
    name: p ? p.name : '', character: p ? p.character : 'cat', stage: 'waiting',
    deadline, timeout, clockSkew, soundTitle: state && state.sound ? state.sound.title : '', roundLabel: roundLabel(),
  }, true);
  stage.shot('turn', 1.4);
  stage.setSpot(true);
  // oldingi o'yinchi hali mikrofon yonida qolgan bo'lsa — joyiga qaytaramiz
  for (const [id, other] of actors) {
    if (id !== playerId && other.anim !== 'walk' && other.root.position.distanceTo(other.home) > 0.3) other.goHome();
  }
  if (a) {
    await a.walkTo(stage.speakerPos, 3);
    if (currentTurnId === playerId) stage.shot('closeup', 1.1);
  }
});

socket.on('turn:countdown', ({ seconds }) => {
  stage.screen.patch({ stage: 'countdown', seconds, stageStart: performance.now() });
  for (let i = 0; i < seconds; i++) setTimeout(() => audio.beep(660, 0.12), i * 1000);
  setTimeout(() => audio.beep(1320, 0.25), seconds * 1000);
});

socket.on('turn:recording', ({ seconds }) => {
  stage.screen.patch({ stage: 'recording', seconds, stageStart: performance.now(), level: 0 });
});

socket.on('turn:level', ({ v }) => {
  const a = actors.get(currentTurnId);
  if (a) a.setMouth(Math.min(1, v * 1.6));
  stage.screen.data.level = v;
});

// O'yinchi yozuvi monitorda eshittiriladi, personaj og'zi ovozga mos harakatlanadi
socket.on('turn:playback', async ({ playerId, pcm, sampleRate }, done) => {
  const a = actors.get(playerId);
  stage.screen.patch({ stage: 'playback', level: 0 });
  stage.shot('closeup', 1.4);
  await audio.playPcm(pcm, sampleRate, (v) => {
    if (a && currentTurnId === playerId) a.setMouth(Math.min(1, v * 1.5));
    stage.screen.data.level = v;
  });
  if (a) a.setMouth(0);
  if (currentTurnId === playerId) stage.screen.patch({ stage: 'processing' });
  if (typeof done === 'function') done(); // serverga: eshittirish tugadi — ball ko'rsatish mumkin
});

socket.on('turn:processing', () => {
  const a = actors.get(currentTurnId);
  if (a) a.setMouth(0);
  stage.screen.patch({ stage: 'processing' });
});

socket.on('turn:result', async (r) => {
  const a = actors.get(r.playerId);
  const p = state && state.players.find((x) => x.id === r.playerId);
  if (a) a.setMouth(0);
  stage.screen.set('score', { ...r, character: p ? p.character : 'cat', roundLabel: roundLabel() }, 2500);
  stage.shot('result', 1.3);
  await wait(1.3); // ball sanalib chiqadi
  if (!a || currentTurnId !== r.playerId) return;
  // ballga qarab: yuz ifodasi (2 s) + animatsiya
  if (r.score >= 75) {
    audio.fanfare();
    const pos = a.root.position.clone();
    pos.y += 1;
    confetti.burst(pos, 200);
    a.setEmotion('happy', 2);
    await a.celebrate(3);
  } else if (r.score >= 40) {
    audio.beep(523, 0.15, 'triangle', 0.2);
    a.setEmotion('relaxed', 2);
    await a.nod(3);
  } else {
    audio.sad();
    a.setEmotion('sad', 2);
    await a.fall();
  }
  if (currentTurnId === r.playerId) {
    currentTurnId = null;
    stage.setSpot(false);
  }
  if (actors.get(r.playerId) === a && state && state.phase !== 'gameOver') a.goHome();
});

socket.on('round:results', ({ round, totalRounds, ranking }) => {
  currentTurnId = null;
  stage.setSpot(false);
  for (const a of actors.values()) if (a.anim === 'idle') a.goHome();
  stage.shot('wide', 1.2);
  stage.screen.set('ranking', {
    title: `${round}-raund natijalari`,
    rows: ranking,
    showRound: true,
    footer: round < totalRounds ? 'Keyingi ovoz tayyorlanmoqda...' : 'Yakuniy natijalar...',
    roundLabel: `${round}/${totalRounds}-raund`,
  }, 2500);
});

socket.on('game:over', async ({ ranking }) => {
  const token = ++roundToken;
  currentTurnId = null;
  stage.setSpot(false);
  const winner = ranking[0];
  stage.screen.set('ranking', {
    title: winner ? `🏆 G'olib: ${winner.name}!` : 'Yakuniy reyting',
    rows: ranking,
    showRound: false,
    footer: '"Qayta o\'ynash" tugmasini bosing',
  }, 2500);
  stage.shot('podium', 1.0);
  stage.setMicVisible(false);
  await stage.showPodium(true);
  if (token !== roundToken) return;
  // pastki o'rinlardan boshlab, g'olib oxirida chiqadi
  let winnerClimb = Promise.resolve();
  for (let i = ranking.length - 1; i >= 0; i--) {
    const a = actors.get(ranking[i].id);
    if (!a) continue;
    const climb = a.climbPodium(stage.podiumSpot(i + 1));
    if (i === 0) winnerClimb = climb;
    await wait(0.6);
    if (token !== roundToken) return;
  }
  // g'olib shohsupa tepasiga chiqib bo'lgach raqs boshlanadi (aks holda raqs chiqishni bekor qiladi)
  await Promise.race([winnerClimb, wait(6)]);
  await wait(0.4);
  if (token !== roundToken) return;
  audio.fanfare();
  const w = winner && actors.get(winner.id);
  if (w) {
    const pos = stage.podiumSpot(1);
    pos.y += 1.2;
    confetti.burst(pos, 260, 1.3);
    setTimeout(() => confetti.burst(pos, 160, 1.6), 900);
    w.setEmotion('happy', 6);
    await w.dance(6);
  }
});

socket.on('game:lobby', () => {
  roundToken++;
  stage.showPodium(false);
  stage.setMicVisible(true);
  for (const a of actors.values()) a.goHome();
  stage.shot('lobby', 1.2);
  lobbyScreen();
});

// ---------------- tugmalar ----------------
$('startOverlay').addEventListener('click', async () => {
  $('startOverlay').hidden = true;
  await audio.init();
  socket.connect();
});

$('startBtn').addEventListener('click', () => {
  $('startBtn').disabled = true;
  socket.emit('host:start', (res) => {
    if (res && !res.ok && res.message) toast(res.message);
    updatePanel();
  });
});

$('restartBtn').addEventListener('click', () => {
  socket.emit('host:restart', (res) => {
    if (res && !res.ok && res.message) toast(res.message);
  });
});

$('addBotBtn').addEventListener('click', () => {
  socket.emit('host:addBot', (res) => { if (res && !res.ok && res.message) toast(res.message); });
});
$('removeBotBtn').addEventListener('click', () => {
  socket.emit('host:removeBot', (res) => { if (res && !res.ok && res.message) toast(res.message); });
});

$('rounds').addEventListener('change', (e) => socket.emit('host:rounds', Number(e.target.value)));

$('fullscreenBtn').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
});

// Kamera rakursini turli bosqichlarda tekshirish uchun: ?debug=1 va 1-7 tugmalari
if (new URLSearchParams(location.search).has('debug')) {
  const names = ['lobby', 'listen', 'turn', 'closeup', 'result', 'wide', 'podium'];
  window.addEventListener('keydown', (e) => {
    const i = Number(e.key) - 1;
    if (names[i]) stage.shot(names[i]);
  });
  window.__stage = stage;
  window.__actors = actors;
}
