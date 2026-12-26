// =============================================================
//  Host (monitor) — Socket.io hodisalarini 3D sahnaga bog'laydi.
// =============================================================
import { Stage } from './stage.js';
import { Actor } from './actors.js';
import { Confetti } from './confetti.js';
import { HostAudio } from './audio.js';
import { updateTweens, wait } from './tween.js';
import { preloadAll, onProgress } from './vrmLoader.js';
import { PlayerCard } from './playerCard.js';
import { Throwables } from './throwables.js';
import { Finale } from './finale.js';
import * as THREE from 'three';
import { getCharacterMeta } from '../common/characterMeta.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
// ?quality=high|mid|low — sifatni qo'lda tanlash (berilmasa FPS'ga qarab avtomatik)
const QUALITY_PARAM = { high: 0, mid: 1, low: 2 }[params.get('quality')];

const stage = new Stage($('scene'), { quality: QUALITY_PARAM });
const confetti = new Confetti(stage.scene);
const audio = new HostAudio();
const card = new PlayerCard(stage.overlay); // bloom'dan keyin chiziladi
const throwables = new Throwables(stage.scene); // izza: pomidor, tuxum, karam, banan
const finale = new Finale(stage, confetti);     // g'olib: prozhektorlar, konfetti yomg'iri, uchqunlar
stage.spectrum = () => audio.spectrum();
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
  card.update(stage.camera, performance.now());
  throwables.update(dt, stage.camera);
  finale.update(dt, t);
  if (stage.audience.groove > 0.01) stage.audience.beat += (audio.bass() - stage.audience.beat) * Math.min(1, dt * 12);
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
  if (author) $('credits').textContent = `Mualliflar · 3D personajlar: ${author}${lic ? ` (${lic})` : ''} · Effekt ovozlari: Mixkit`;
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
  // o'yin boshlangach xona kodi kartasi kichrayib burchakka o'tadi
  $('hud').classList.toggle('mini', !lobby);
}

// ---------------- katta yozuv (IZZA / PAKOSTLIK / QAYTARILDI) ----------------
let bannerTimer = null;
function banner(text, { sub = '', color = '#ff4fa3', seconds = 3, shake = false } = {}) {
  const el = $('banner');
  clearTimeout(bannerTimer);
  $('bannerText').textContent = text;
  $('bannerSub').textContent = sub;
  el.style.setProperty('--bc', color);
  el.hidden = false;
  el.className = 'banner';
  void el.offsetWidth; // animatsiyani qayta boshlash
  el.className = 'banner show' + (shake ? ' shake' : '');
  bannerTimer = setTimeout(() => {
    el.className = 'banner hide';
    bannerTimer = setTimeout(() => { el.hidden = true; }, 380);
  }, seconds * 1000);
}
function hideBanner() { clearTimeout(bannerTimer); $('banner').hidden = true; }

// ---------------- reyting jadvali (pastki o'ng burchak) ----------------
let boardDelta = null; // raund natijalari: {playerId: +ball}
function renderBoard() {
  const el = $('board');
  if (!state || !state.players.length) { el.hidden = true; return; }
  el.hidden = false;
  const rows = state.players.slice().sort((a, b) => b.total - a.total);
  $('boardRows').innerHTML = rows.map((p, i) => {
    const meta = getCharacterMeta(p.character);
    const d = boardDelta && boardDelta[p.id] !== undefined ? `<span class="delta">+${boardDelta[p.id]}</span>` : '';
    const cls = [p.id === currentTurnId ? 'cur' : '', p.connected ? '' : 'off'].join(' ');
    // 😈 — pakostlik kartasi bor, 🛡 — qalqoni bor (o'yin davomida)
    const ic = state.phase === 'lobby' ? '' : `<span class="ic">${p.card ? '<span title="Pakostlik kartasi">😈</span>' : ''}${p.shield ? '<span title="Qalqon">🛡</span>' : ''}</span>`;
    return `<li class="${cls}" style="--c:${meta.color}"><span class="rk">${i + 1}</span><span class="dot"></span>` +
      `<span class="nm">${p.bot ? '🤖 ' : ''}${esc(p.name)}</span>${ic}${d}<b>${p.total}</b></li>`;
  }).join('');
}

function setCurrent(id) {
  currentTurnId = id;
  for (const [pid, a] of actors) a.setActive(pid === id);
  renderBoard();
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

// ---------------- personajlar ----------------
/** Yarim aylanadagi joylar o'yinchilar soniga qarab qayta taqsimlanadi (podium bilan birga suriladi). */
function layoutHomes(walk = true) {
  if (!state) return;
  state.players.forEach((p, i) => {
    const a = actors.get(p.id);
    if (!a) return;
    const home = stage.homeSlot(i, state.players.length);
    a.setHome(home);
    if (walk && p.id !== currentTurnId) a.settleHome(0.8);
  });
}

function addActor(p, animate) {
  if (actors.has(p.id)) return actors.get(p.id);
  const a = new Actor(stage.scene, p, { lookTarget: stage.camera });
  actors.set(p.id, a);
  const count = state ? state.players.length : actors.size;
  const idx = state ? state.players.findIndex((x) => x.id === p.id) : actors.size - 1;
  const home = stage.homeSlot(idx < 0 ? actors.size - 1 : idx, count);
  a.setHome(home);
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
    a.setShield(!!p.shield && state.phase !== 'lobby'); // 🛡 bosh tepasida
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
  card.hide();
  stage.setMicVisible(false); // lobbida mikrofon yo'q — yorliqlarni to'smaydi
  socket.emit('host:create', { origin: location.origin }, (res) => {
    if (!res || !res.ok) return toast('Xona yaratib bo\'lmadi');
    applyRoom(res);
    stage.shot('lobby', 1.2);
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
  if (s.phase !== 'roundResults') boardDelta = null;
  renderBoard();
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
  endFinale(0.5);
  setCurrent(null);
  card.hide();
  hideBanner();
  throwables.clear();
  stage.setSpot(false);
  stage.setMicVisible(true);
  for (const a of actors.values()) a.returnPodium();
  stage.shot('wide', 1.2);
  stage.screen.set('message', {
    title: "O'yin boshlanmoqda!",
    sub: `${totalRounds} raund${mode === 'test' ? ' · TEST REJIMI (sun\'iy ovozlar)' : ''}`,
    color: '#ffd24a',
  });
  audio.fanfare();
});

socket.on('round:start', async ({ round, totalRounds, sound, listenTimes }) => {
  const token = ++roundToken;
  setCurrent(null);
  card.hide();
  stage.setSpot(false);
  for (const a of actors.values()) if (a.anim === 'idle') a.goHome();
  stage.shot('listen', 1.4);
  const label = `${round}/${totalRounds}-raund`;
  // oxirgi raund: g'olib musiqasini fonda oldindan yuklab qo'yamiz (sahifa ochilishiga ta'sir qilmaydi)
  if (round >= totalRounds) audio.preloadMusic();
  // katta ekranda faqat: raund, ovoz nomi, to'lqin
  stage.screen.set('round', { title: sound.title, roundLabel: label, peaks: null, progress: 0 }, true);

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
  stage.screen.patch({ peaks: item.peaks });
  await wait(1.2);

  for (let i = 0; i < listenTimes; i++) {
    if (token !== roundToken) return;
    stage.screen.patch({ progress: 0 });
    // personajlar mikrofon tomonga qarab tinglaydi
    for (const a of actors.values()) a.listen(stage.micPos);
    // telefonlardagi ohang grafigida kursor shu paytdan yuradi (ekranda hech narsa o'zgarmaydi)
    socket.emit('host:listenPlay', { soundId: sound.id, index: i, duration: item.duration });
    await audio.play(item, (p) => { stage.screen.data.progress = p; });
    await wait(i < listenTimes - 1 ? 0.9 : 0.6);
  }
  for (const a of actors.values()) a.stopListen();
  if (token !== roundToken) return;
  stage.screen.patch({ progress: 1 });
  stage.screen.animated = false;
  await wait(0.8);
  if (token === roundToken) socket.emit('host:listenDone');
});

socket.on('turn:start', async ({ playerId, deadline, timeout }) => {
  roundToken++; // tinglash tugadi
  for (const x of actors.values()) x.stopListen();
  setCurrent(playerId);
  const p = state && state.players.find((x) => x.id === playerId);
  const a = actors.get(playerId);
  stage.screen.animated = false;
  // navbat holati — personaj tepasidagi 3D kartada
  if (a) {
    card.attach(a);
    card.showTurn({ name: p ? p.name : '', color: getCharacterMeta(p ? p.character : null).color, stage: 'waiting', deadline, timeout, clockSkew });
    stage.setMicHeight(a.mouthHeight); // mikrofon shu personaj bo'yiga moslanadi
    if (!stage.mic.visible) stage.setMicVisible(true);
  }
  stage.shot('turn', 1.4);
  stage.setSpot(true);
  // oldingi o'yinchi hali mikrofon yonida qolgan bo'lsa — joyiga qaytaramiz
  for (const [id, other] of actors) {
    if (id !== playerId && other.anim !== 'walk' && other.root.position.distanceTo(other.home) > 0.3) other.goHome();
  }
  if (a) {
    await a.walkTo(stage.speakerPos, 3, 0, { rest: 'sing' }); // mikrofon oldida — "kuylash" pozasi
    if (currentTurnId === playerId) stage.shot('closeup', 1.1);
  }
});

socket.on('turn:countdown', ({ seconds }) => {
  card.patch({ stage: 'countdown', seconds, stageStart: performance.now() });
  for (let i = 0; i < seconds; i++) setTimeout(() => audio.beep(660, 0.12), i * 1000);
  setTimeout(() => audio.beep(1320, 0.25), seconds * 1000);
});

socket.on('turn:recording', ({ seconds }) => {
  card.patch({ stage: 'recording', seconds, stageStart: performance.now(), level: 0 });
});

socket.on('turn:level', ({ v }) => {
  const a = actors.get(currentTurnId);
  if (a) a.setMouth(Math.min(1, v * 1.6));
  card.data.level = v;
  stage.setMicLevel(v);
  stage.eq.setLive(v, stage.time); // yozuv paytida ekvalayzer ovoz kuchiga qarab o'sadi
});

// O'yinchi yozuvi monitorda eshittiriladi, personaj og'zi ovozga mos harakatlanadi
socket.on('turn:playback', async ({ playerId, pcm, sampleRate, effect }, done) => {
  const a = actors.get(playerId);
  card.patch({ stage: 'playback', level: 0 });
  stage.shot('closeup', 1.4);
  // pakostlik bo'lsa — yozuv buzilgan holda (sincap / robot / gigant / g'or)
  await audio.playPcm(pcm, sampleRate, (v) => {
    if (a && currentTurnId === playerId) a.setMouth(Math.min(1, v * 1.5));
    card.data.level = v;
    stage.setMicLevel(v);
  }, effect || null);
  if (a) a.setMouth(0);
  if (currentTurnId === playerId) card.patch({ stage: 'processing' });
  if (typeof done === 'function') done(); // serverga: eshittirish tugadi — ball ko'rsatish mumkin
});

socket.on('turn:processing', () => {
  const a = actors.get(currentTurnId);
  if (a) a.setMouth(0);
  card.patch({ stage: 'processing' });
});

socket.on('turn:result', async (r) => {
  const a = actors.get(r.playerId);
  const p = state && state.players.find((x) => x.id === r.playerId);
  if (a) a.setMouth(0);
  stage.setMicLevel(0);
  // ball — personaj tepasidagi 3D kartada (3 s dan keyin yo'qoladi)
  if (a) card.attach(a);
  const forced = r.pranked || r.reflected; // ball majburan 0 — Kuch/Ritm/Tembr ko'rsatilmaydi
  card.showScore({ ...r, details: forced ? {} : r.details, color: getCharacterMeta(p ? p.character : null).color });
  stage.shot('result', 1.3);
  await wait(1.0); // raqam sakrab chiqadi
  if (!a || currentTurnId !== r.playerId) return;
  if (r.shieldGained) setTimeout(() => toast(`🛡 ${r.name} qalqon oldi! Keyingi pakostlikni qaytaradi`, 3500), 600);
  // ballga qarab: yuz ifodasi (2 s) + animatsiya
  if (r.izza || r.score < 40) {
    await izza(a, r);
  } else if (r.score >= 75) {
    audio.fanfare();
    const pos = a.root.position.clone();
    pos.y += 1;
    confetti.burst(pos, 200);
    stage.audience.applaud(3.5); // tomoshabinlar qo'l ko'tarib qarsak chaladi
    a.setEmotion('happy', 2);
    await a.celebrate(3);
  } else if (r.score >= 40) {
    audio.beep(523, 0.15, 'triangle', 0.2);
    a.setEmotion('relaxed', 2);
    await a.nod(3);
  }
  if (currentTurnId === r.playerId) {
    setCurrent(null);
    stage.setSpot(false);
  }
  if (actors.get(r.playerId) === a && state && state.phase !== 'gameOver') a.goHome();
});

// ---------------- IZZA: o'xshata olmaganda (ball < 40) yoki pakostlikda ----------------
const LAUGHS = ['tomoshabin_kulgisi', 'katta_olomon_kulgisi', 'erkaklar_kulgisi'];
const FAILS = ['trombon_muvaffaqiyatsiz', 'pianino_muvaffaqiyatsiz'];
const SPLATS = ['pomidor_shalop_1', 'pomidor_shalop_2'];
const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)];
const IZZA_SECONDS = 3.5;

/** Tomoshabinlar orasidan otish nuqtasi (siluetlardan biri, qo'li balandligida). */
function throwerPos() {
  const ppl = stage.audience.people;
  const p = ppl[Math.floor(Math.random() * ppl.length)];
  return new THREE.Vector3(p.x, stage.audience.y + 1.35 * p.s, p.z);
}

async function izza(a, r) {
  const token = roundToken;
  const prank = !!r.pranked;
  // katta yozuv
  if (prank) banner('😈 PAKOSTLIK! 0 BALL', { color: '#ff3355', seconds: IZZA_SECONDS, shake: true });
  else if (r.reflected) banner('🍅 IZZA! 🍅', { sub: '🛡 Qalqon pakostlikni qaytardi — 0 ball', color: '#3de0ff', seconds: IZZA_SECONDS, shake: true });
  else banner('🍅 IZZA! 🍅', { color: '#ff4fa3', seconds: IZZA_SECONDS, shake: true });
  // ovozlar: kulgi + muvaffaqiyatsizlik "musiqasi" (+ pakostlikda "buu")
  const sounds = [audio.sfx(pickOne(LAUGHS), { vol: 0.85 }), audio.sfx(pickOne(FAILS), { vol: 0.6 })];
  if (prank) sounds.push(audio.sfx('olomon_buu', { vol: 0.55, delay: 0.2 }));
  // yuz: avval xafa, keyin jahl
  a.setEmotion('sad', 1.5);
  setTimeout(() => { if (!a.disposed) a.setEmotion('angry', IZZA_SECONDS - 1.2); }, 1500);
  // tomoshabinlar barmoq bilan ko'rsatib kuladi
  const head = a.root.position.clone();
  head.y += (a.avatar ? a.avatar.height : 1.6) * 0.85;
  stage.audience.laugh(IZZA_SECONDS, head);
  // pomidorlar va boshqalar (6–10 ta), har tegishda shalop + silkinish
  const count = 6 + Math.floor(Math.random() * 5);
  setTimeout(() => {
    if (token !== roundToken || a.disposed) return;
    throwables.volley(a, {
      count, spread: 2.1, from: throwerPos,
      onHit: () => { audio.sfx(pickOne(SPLATS), { vol: 0.7, rate: 0.9 + Math.random() * 0.25 }); a.hit(); },
    });
  }, 450);
  const shame = a.shame(IZZA_SECONDS);
  await wait(IZZA_SECONDS);
  for (const snd of sounds) snd.stop(0.8);
  await shame;
  // pakostlikni kim qilgani — hamma kulib bo'lgach ochiladi
  if (prank && token === roundToken) {
    banner(`😈 ${r.pranked.byName} → ${r.name}`, { sub: 'pakostlik qildi!', color: '#a874ff', seconds: 2.4 });
    audio.beep(196, 0.25, 'square', 0.12);
    setTimeout(() => audio.beep(147, 0.4, 'square', 0.12), 260);
    await wait(2.5);
  }
}

/** 🛡 Qalqon pakostlikni qaytardi: katta yozuv + personaj atrofida kengayuvchi halqa. */
socket.on('prank:reflected', ({ byName, targetId, targetName }) => {
  banner('🛡 QAYTARILDI!', { sub: `${targetName} qalqoni ${byName} pakostligini qaytardi`, color: '#3de0ff', seconds: 2.6, shake: true });
  [880, 1175, 1568].forEach((f, i) => setTimeout(() => audio.beep(f, 0.18, 'triangle', 0.2), i * 90));
  const a = actors.get(targetId);
  if (!a) return;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.5, 0.035, 8, 48),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#3de0ff').multiplyScalar(3), transparent: true, toneMapped: false }),
  );
  ring.position.copy(a.root.position);
  ring.position.y += (a.avatar ? a.avatar.height : 1.6) * 0.55;
  stage.scene.add(ring);
  const t0 = performance.now();
  const step = () => {
    const k = (performance.now() - t0) / 900;
    ring.scale.setScalar(0.5 + k * 3);
    ring.material.opacity = Math.max(0, 1 - k);
    ring.lookAt(stage.camera.position);
    if (k < 1) requestAnimationFrame(step);
    else { stage.scene.remove(ring); ring.geometry.dispose(); ring.material.dispose(); }
  };
  step();
});

socket.on('round:results', ({ ranking }) => {
  setCurrent(null);
  stage.setSpot(false);
  for (const a of actors.values()) if (a.anim === 'idle') a.goHome();
  stage.shot('wide', 1.2);
  // raund natijasi — reyting jadvalida "+ball" bilan
  boardDelta = {};
  for (const r of ranking) if (r.round !== null && r.round !== undefined) boardDelta[r.id] = r.round;
  renderBoard();
});

// ---------------- final: g'olib e'lon qilinishi ----------------
const APPLAUSE_SFX = ['olqish', 'qarsak', 'applause']; // public/sfx da bo'lsa — musiqa bilan 3 s olqish
let finaleOn = false;
let finaleFallback = null;

function showFinaleCtl(show) {
  $('finaleCtl').hidden = !show;
  if (show) $('muteMusicBtn').textContent = audio.musicMuted ? '🔊 Musiqani yoqish' : "🔇 Musiqani o'chirish";
}

/** Final sahnani yakunlash: musiqa fade-out, prozhektor/konfetti to'xtaydi, personajlar tinchlanadi. */
function endFinale(fade = 1.5) {
  clearTimeout(finaleFallback);
  audio.stopMusic(fade);
  if (!finaleOn) return;
  finaleOn = false;
  finale.stop();
  stage.audience.grooveOn = false;
  stage.setDim(1, 0.4);
  for (const a of actors.values()) a.calm();
  showFinaleCtl(false);
}
audio.onMusicEnd = () => endFinale(0.5); // musiqa oxirigacha chalindi

socket.on('game:over', async ({ ranking }) => {
  const token = ++roundToken;
  endFinale(0.3);
  setCurrent(null);
  card.hide();
  hideBanner();
  throwables.clear();
  stage.setSpot(false);
  stage.setMicVisible(false);
  audio.preloadMusic(); // oxirgi raund boshida yuklanmagan bo'lsa (masalan, o'yin erta tugadi)
  const winner = ranking[0];
  const w = winner && actors.get(winner.id);

  // 1) ekran qorong'ilashadi, baraban (2 s); shu orada hamma o'z shohsupasiga chiqadi
  const t0 = performance.now();
  stage.screen.set('message', { title: winner ? '🥁 G\'olib...' : "O'yin tugadi", color: '#ffd24a', size: 100, y: 105 });
  stage.shot('podium', 1.0);
  stage.setDim(0.3, 0.6);
  if (winner) audio.drumRoll(2);
  const rides = [];
  ranking.forEach((r, i) => {
    const a = actors.get(r.id);
    if (!a) return;
    const spot = stage.rankSpot(i + 1);
    rides.push(a.ridePodium(spot.pos, spot.height, 1.5 + i * 0.12));
  });
  await Promise.race([Promise.all(rides), wait(2.2)]);
  await wait(Math.max(0, 2.05 - (performance.now() - t0) / 1000));
  if (token !== roundToken) return;
  stage.setDim(1, 0.35);
  if (!winner) return;

  // 2) "🏆 G'OLIB" + musiqa (fade-in 1 s, 0.8), boshqa ovozlar pasayadi
  stage.screen.set('message', { title: `🏆 G'olib: ${winner.name}!`, color: '#ffd24a', size: 100, y: 105 });
  banner(`🏆 G'OLIB: ${winner.name}!`, { color: '#ffd24a', seconds: 6.5 });
  finaleOn = true;
  showFinaleCtl(true);
  audio.playMusic({ fadeIn: 1, vol: 0.8 }).then((ok) => {
    if (token !== roundToken || !finaleOn) return;
    // musiqa yuklanmasa/bloklansa — xatosiz: sahna biroz davom etib, o'zi tugaydi
    if (!ok) { audio.fanfare(); finaleFallback = setTimeout(() => endFinale(0.3), 12000); showFinaleCtl(false); }
  });
  // 5) olqish effekti (agar public/sfx da bo'lsa — hozircha yo'q, o'tkazib yuboriladi)
  const clapName = APPLAUSE_SFX.find((n) => audio.sfxBuffers.has(n));
  if (clapName) { const h = audio.sfx(clapName, { vol: 0.8 }); setTimeout(() => h.stop(0.8), 3000); }

  // 3-4) g'olib raqsga tushadi, qolganlar qarsak chaladi; konfetti, uchqunlar, prozhektorlar, tomoshabinlar ritmda
  stage.audience.applaud(3);
  stage.audience.grooveOn = true;
  for (const r of ranking) {
    const a = actors.get(r.id);
    if (!a) continue;
    if (a === w) continue;
    a.setEmotion?.('happy', 4);
    a.clap(600);
  }
  if (w) {
    finale.start(w);
    const pos = w.root.position.clone();
    pos.y += 1.4;
    confetti.burst(pos, 220, 1.3);
    setTimeout(() => token === roundToken && confetti.burst(pos, 140, 1.6), 900);
    w.setEmotion('happy', 600);
    w.dance(600);
  }
});

socket.on('game:lobby', () => {
  roundToken++;
  endFinale(1.5);
  card.hide();
  hideBanner();
  throwables.clear();
  stage.setMicVisible(false);
  for (const a of actors.values()) a.returnPodium();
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
  endFinale(1.5);
  socket.emit('host:restart', (res) => {
    if (res && !res.ok && res.message) toast(res.message);
  });
});

$('muteMusicBtn').addEventListener('click', () => {
  audio.toggleMusicMute();
  showFinaleCtl(true);
});
$('skipFinaleBtn').addEventListener('click', () => endFinale(1.5));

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
  window.__card = card;
  window.__audio = audio;
  window.__throw = throwables;
  window.__izza = izza;
  window.__socket = socket;
  // FPS va sifat darajasi
  const fpsEl = document.createElement('div');
  fpsEl.className = 'fps';
  document.body.appendChild(fpsEl);
  setInterval(() => { fpsEl.textContent = `${stage.fps.toFixed(0)} FPS · ${stage.quality}`; }, 500);
}
