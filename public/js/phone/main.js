// =============================================================
//  Telefon (o'yinchi pulti): kirish, mikrofon, navbat, yozish va natijalar.
// =============================================================
import { CHARACTERS, getCharacterMeta } from '../common/characterMeta.js';
import { Recorder } from './recorder.js';
import { WaveGraph, LevelTracker } from './contour.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch { /* */ } };

const socket = io({ transports: ['websocket', 'polling'] });
const recorder = new Recorder();

// Telefon og'ir 3D modelni yuklamaydi — personaj rasmi (VRM ichidan olingan thumbnail) ko'rsatiladi
function setPortrait(slotId, charId) {
  const slot = $(slotId);
  const meta = getCharacterMeta(charId);
  let img = slot.querySelector('img');
  if (!img) { img = document.createElement('img'); img.alt = ''; slot.appendChild(img); }
  if (img.getAttribute('src') !== meta.thumb) {
    img.src = meta.thumb;
    slot.classList.remove('pop');
    void slot.offsetWidth; // animatsiyani qayta boshlash
    slot.classList.add('pop');
  }
  slot.style.setProperty('--c', meta.color);
  slot.dataset.name = meta.name;
}

// ---------------- holat ----------------
let code = ((location.pathname.split('/')[2] || new URLSearchParams(location.search).get('code') || '') + '')
  .toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
const KEY = (c) => 'ovoz-taqlid:' + c;
const NAME_KEY = 'ovoz-taqlid:name';

let me = null;          // { playerId, name, character }
let state = null;       // serverdagi xona holati
let joined = false;
let micOk = false;
let local = null;       // telefonning o'z bosqichi: arming | countdown | recording | uploading
let countNum = 0;
let recStart = 0;
let recTimer = null;
let level = 0;
let selectedChar = null;
let takenChars = [];
let closed = false;
let clockSkew = 0;      // telefon soati - server soati (ms)

// ---------------- ovoz to'lqini ustma-ust (faqat telefonda) ----------------
const TEMPO_TEXT = { behind: '⏪ Orqada qolyapsan', ok: '✅ Tempda', ahead: '⏩ Shoshilyapsan' };
let tempoState = null;
const graph = new WaveGraph($('contourBox'), {
  onTempo: (st) => { tempoState = st; if (local === 'recording') updateGraph(); },
});
const tracker = new LevelTracker();
let contourUrl = null;      // joriy raund ovozining konturi
let contourOk = false;
let graphRound = null;
let graphRaf = null;

async function loadContour(url) {
  contourUrl = url;
  contourOk = false;
  graph.clearReference();
  if (!url) return;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const c = await res.json();
    if (contourUrl !== url) return;
    graph.setReference(c);
    contourOk = true;
  } catch (err) {
    console.warn("Asl ovoz to'lqini yuklanmadi:", err);
  }
  updateGraph();
}

/** Grafik qachon ko'rinadi: tinglash bosqichida hammaga; keyin faqat o'z navbatida va natijasida. */
function graphMode() {
  if (!contourOk || !state) return null;
  if (state.phase === 'listen') return 'listen';
  if (local && state.currentId === me.playerId) return 'mine';
  if (state.phase === 'turn' && state.currentId === me.playerId) return 'mine';
  if (state.phase === 'result' && state.lastResult && state.lastResult.playerId === me.playerId) return 'mine';
  return null;
}

function updateGraph() {
  const mode = joined ? graphMode() : null;
  const show = !!mode;
  $('contourWrap').hidden = !show;
  $('v-game').classList.toggle('with-graph', show);
  if (!show) { stopGraphLoop(); return; }
  if (state.recordSeconds) graph.setSpan(state.recordSeconds);
  graph.setMeta(state.round ? `${state.round}/${state.totalRounds}-raund` : '', state.sound ? state.sound.title : '');
  const r = graph.result;
  // monitor bosqichi: tinglash → 3-2-1 → yozish (ustma-ust) → tugadi
  let phase = 'idle';
  if (mode === 'listen') phase = 'listen';
  else if (local === 'countdown') { phase = 'countdown'; graph.setCountdown(countNum); }
  else if (local === 'recording') phase = 'record';
  else if (r) phase = 'done';
  graph.setPhase(phase);
  const info = $('contourInfo');
  info.className = 'contour-info' + (phase === 'done' ? ' neon' : phase === 'record' && tempoState ? ` tempo ${tempoState}` : '');
  if (phase === 'done') info.innerHTML = `Temp mosligi: <b>${r.percent}%</b>`;
  else if (phase === 'listen') info.textContent = "Moviy to'lqin — asl ovoz kuchi. Tinglang!";
  else if (phase === 'record') info.textContent = tempoState ? TEMPO_TEXT[tempoState] : "🎤 Moviy to'lqinni ovozingiz bilan to'ldiring";
  else if (phase === 'countdown') info.textContent = "Kursor bilan birga gapiring!";
  else info.textContent = '';
  startGraphLoop();
}

function cursorTime() {
  if (local === 'recording') return (performance.now() - recStart) / 1000;
  if (state && state.phase === 'listen' && state.listenPlay) {
    const lp = state.listenPlay;
    const t = (Date.now() - clockSkew - lp.at) / 1000;
    const dur = lp.duration || (graph.ref && graph.ref.duration) || 0;
    return t >= 0 && t <= dur + 0.05 ? t : null;
  }
  return null;
}

// faqat grafik va sahifa ko'rinib turganda chiziladi
function startGraphLoop() {
  if (graphRaf || document.visibilityState !== 'visible' || $('contourWrap').hidden) return;
  const loop = () => {
    graph.setCursor(cursorTime());
    graph.frame();
    graphRaf = requestAnimationFrame(loop);
  };
  graphRaf = requestAnimationFrame(loop);
}
function stopGraphLoop() { cancelAnimationFrame(graphRaf); graphRaf = null; }
document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? startGraphLoop() : stopGraphLoop()));
if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { __graph: graph, __cursorTime: cursorTime, __graphMode: () => graphMode() });

const loadSaved = (c) => { try { return JSON.parse(localStorage.getItem(KEY(c)) || 'null'); } catch { return null; } };
const save = () => { try { localStorage.setItem(KEY(code), JSON.stringify(me)); localStorage.setItem(NAME_KEY, me.name); } catch { /* */ } };
const forget = (c = code) => { try { localStorage.removeItem(KEY(c)); } catch { /* */ } };

function emitAck(event, data, timeout = 10000) {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve({ ok: false, error: 'timeout', message: 'Server javob bermadi' }); } }, timeout);
    socket.emit(event, data, (res) => { if (!done) { done = true; clearTimeout(t); resolve(res || { ok: false }); } });
  });
}

function toast(msg, ms = 3000) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------------- ko'rinishlar ----------------
function show(view) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  if (view === 'v-join') startTakenPoll();
  else stopTakenPoll();
}

// Forma ochiq turganda band personajlar ro'yxati yangilanib turadi
let takenPoll = null;
function startTakenPoll() {
  if (takenPoll) return;
  takenPoll = setInterval(async () => {
    if (!code || joined || !socket.connected) return;
    const chk = await emitAck('room:check', { code }, 4000);
    if (!chk.ok || joined) return;
    const next = chk.taken || [];
    if (next.join() !== takenChars.join()) {
      takenChars = next;
      if (takenChars.includes(selectedChar)) selectedChar = (CHARACTERS.find((c) => !takenChars.includes(c.id)) || {}).id || null;
      renderCharGrid();
    }
  }, 3000);
}
function stopTakenPoll() { clearInterval(takenPoll); takenPoll = null; }

function showError(emoji, title, text, retry = true) {
  $('errEmoji').textContent = emoji;
  $('errTitle').textContent = title;
  $('errText').textContent = text;
  $('errRetry').hidden = !retry;
  show('v-error');
}

function updateHeader() {
  if (!me || !joined) { $('meBox').hidden = true; return; }
  const p = state && state.players.find((x) => x.id === me.playerId);
  $('meBox').hidden = false;
  $('meDot').style.background = getCharacterMeta(me.character).color;
  $('meName').textContent = me.name;
  $('meScore').textContent = p ? p.total : 0;
  // 😈 — kartam bor, 🛡 — qalqonim bor (o'yin davomida)
  const inGame = state && state.phase !== 'lobby';
  $('meIcons').textContent = p && inGame ? `${p.card ? '😈' : ''}${p.shield ? '🛡' : ''}` : '';
}

// ---------------- 😈 pakostlik kartasi ----------------
let prankConfirm = false;   // "Ishonchingiz komilmi?" ochiqmi
let prankTurnId = null;     // tasdiqlash qaysi navbat uchun ochilgan
let prankSending = false;

function renderPrank() {
  const bar = $('prankBar');
  const meP = state && me && state.players.find((x) => x.id === me.playerId);
  const target = state && state.players.find((x) => x.id === state.currentId);
  const othersTurn = state && state.phase === 'turn' && target && target.id !== me.playerId;
  if (!meP || !othersTurn) { bar.hidden = true; prankConfirm = false; return; }
  if (prankTurnId !== state.currentId) { prankConfirm = false; prankTurnId = state.currentId; }
  bar.hidden = false;
  const btn = $('prankBtn');
  const note = $('prankNote');
  // karta ishlatilgan — tugma yo'q, faqat yozuv
  if (!meP.card) {
    btn.hidden = true; $('prankConfirm').hidden = true;
    note.hidden = false; note.textContent = '😈 Kartang ishlatildi';
    return;
  }
  note.hidden = true;
  let reason = '';
  if (state.round >= state.totalRounds) reason = 'Oxirgi raundda karta ishlamaydi';
  else if (target.protected) reason = '🛡 Himoyalangan';
  else if (state.prankActive) reason = "Bu navbatda pakostlik bo'ldi";
  else if (!state.prankOpen) reason = "Kech qoldingiz — u yozib bo'ldi";
  const can = !reason && !prankSending;
  if (!can) prankConfirm = false;
  btn.hidden = prankConfirm;
  btn.disabled = !can;
  $('prankSub').textContent = reason || `→ ${target.name}ning bali 0 bo'ladi`;
  $('prankConfirm').hidden = !prankConfirm;
}

$('prankBtn').addEventListener('click', () => {
  prankConfirm = true;
  vibrate(20);
  renderPrank();
});
$('prankNo').addEventListener('click', () => { prankConfirm = false; renderPrank(); });
$('prankYes').addEventListener('click', async () => {
  if (prankSending) return;
  prankSending = true;
  prankConfirm = false;
  renderPrank();
  const r = await emitAck('player:prank', {});
  prankSending = false;
  if (r.ok) {
    vibrate([40, 40, 120]);
    toast(r.reflected ? "🛡 Qalqon! Pakostligingiz o'zingizga qaytdi — keyingi navbatingiz 0 ball" : '😈 Pakostlik qilindi! Monitorga qarang', 4000);
  } else if (r.message) toast(r.message);
  renderPrank();
});

// ---------------- kirish oqimi ----------------
async function enter() {
  if (closed) return;
  if (!code) return showJoinForm([], true);

  const saved = loadSaved(code);
  if (saved && saved.playerId) {
    // qayta ulanish: o'z joyimiz va ballarimizga qaytamiz
    const res = await emitAck('player:join', { code, playerId: saved.playerId });
    if (res.ok) return onJoined(res, saved);
    if (res.error === 'notfound') { forget(); return showError('🔍', 'Xona topilmadi', `"${code}" kodli xona yo'q yoki o'yin tugagan.`); }
    forget();
  }

  const chk = await emitAck('room:check', { code });
  if (!chk.ok) return showError('🔍', 'Xona topilmadi', chk.message || `"${code}" kodli xona yo'q. Monitordagi QR kodni qayta skanerlang.`);
  if (chk.full) return showError('😬', "Xona to'lgan", "Bu xonada allaqachon 4 ta o'yinchi bor. Keyingi o'yinni kuting.");
  if (chk.started) return showError('⏳', "O'yin boshlangan", "Bu o'yin allaqachon ketmoqda. Keyingi o'yinda qatnashishingiz mumkin.");
  showJoinForm(chk.taken || [], false);
}

function showJoinForm(taken, askCode) {
  takenChars = taken;
  $('codeField').hidden = !askCode;
  if (askCode) $('codeInput').value = code;
  $('nameInput').value = $('nameInput').value || localStorage.getItem(NAME_KEY) || '';
  if (!selectedChar || takenChars.includes(selectedChar)) {
    selectedChar = (CHARACTERS.find((c) => !takenChars.includes(c.id)) || {}).id || null;
  }
  renderCharGrid();
  $('joinError').textContent = '';
  show('v-join');
}

function renderCharGrid() {
  const grid = $('charGrid');
  grid.innerHTML = '';
  for (const c of CHARACTERS) {
    const taken = takenChars.includes(c.id);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'char' + (c.id === selectedChar ? ' sel' : '') + (taken ? ' taken' : '');
    b.disabled = taken;
    b.style.setProperty('--c', c.color);
    b.innerHTML = `<img src="${c.thumb}" alt="" loading="eager" /><span class="nm">${esc(c.name)}</span>${taken ? '<span class="band">Band</span>' : ''}`;
    b.addEventListener('click', () => {
      selectedChar = c.id;
      renderCharGrid();
      vibrate(15);
    });
    grid.appendChild(b);
  }
  if (selectedChar) setPortrait('slotJoin', selectedChar);
  $('slotJoin').hidden = !selectedChar;
}

$('joinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('nameInput').value.trim();
  if (!$('codeField').hidden) code = $('codeInput').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  if (code.length !== 4) return ($('joinError').textContent = '4 belgili xona kodini yozing');
  if (!name) return ($('joinError').textContent = 'Ismingizni yozing');
  if (!selectedChar) return ($('joinError').textContent = "Bo'sh personaj qolmadi — xona to'lgan");
  $('joinBtn').disabled = true;
  requestWakeLock();
  const res = await emitAck('player:join', { code, name, character: selectedChar });
  $('joinBtn').disabled = false;
  if (res.ok) {
    if (!$('codeField').hidden) history.replaceState(null, '', '/join/' + code);
    return onJoined(res, { name, character: selectedChar });
  }
  if (res.error === 'full') return showError('😬', "Xona to'lgan", "Bu xonada allaqachon 4 ta o'yinchi bor.");
  if (res.error === 'started') return showError('⏳', "O'yin boshlangan", res.message);
  if (res.error === 'notfound') { $('joinError').textContent = 'Xona topilmadi. Kodni tekshiring.'; return; }
  $('joinError').textContent = res.message || 'Xatolik';
  if (res.error === 'character') {
    const chk = await emitAck('room:check', { code });
    if (chk.ok) { takenChars = chk.taken || []; selectedChar = null; showJoinForm(takenChars, !$('codeField').hidden); $('joinError').textContent = res.message; }
  }
});

async function onJoined(res, info) {
  me = { playerId: res.player.id, name: res.player.name, character: res.player.character || info.character };
  save();
  joined = true;
  state = res.state;
  if (state) clockSkew = Date.now() - state.serverTime;
  setPortrait('slotLobby', me.character);
  if (res.rejoined) toast("Qayta ulandingiz — o'yin davom etmoqda");

  if (!micOk) {
    const perm = await Recorder.permissionState();
    if (perm === 'granted') {
      try { await recorder.requestPermission(); micOk = true; } catch { /* keyin so'raymiz */ }
    }
  }
  render();
}

// ---------------- mikrofon ----------------
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function micHelpHtml(codeErr) {
  if (codeErr === 'insecure') {
    return `⚠️ Sahifa <b>HTTPS</b> orqali ochilmagan, shuning uchun brauzer mikrofonni bermaydi.<br>
      Monitordagi QR kodni qayta skanerlang yoki manzil <b>https://</b> bilan boshlanganini tekshiring.`;
  }
  if (codeErr === 'unsupported') {
    return `⚠️ Bu brauzer ovoz yozishni qo'llab-quvvatlamaydi. <b>${isIOS ? 'Safari' : 'Google Chrome'}</b> brauzerida oching.`;
  }
  if (codeErr === 'nomic') return '⚠️ Mikrofon topilmadi. Telefon mikrofoni ishlayotganini tekshiring.';
  if (isIOS) {
    return `❌ Mikrofonga ruxsat berilmadi. Nima qilish kerak:<br>
      1) Manzil satridagi <b>«aA»</b> belgisini bosing → <b>Veb-sayt sozlamalari</b> → <b>Mikrofon</b> → <b>Ruxsat berish</b>.<br>
      2) Yoki: <b>Sozlamalar → Safari → Mikrofon</b> → «So'rash» yoki «Ruxsat berish».<br>
      3) Sahifani yangilang va qayta urinib ko'ring.`;
  }
  return `❌ Mikrofonga ruxsat berilmadi. Nima qilish kerak:<br>
    1) Manzil satridagi <b>🔒 qulf</b> (yoki ⓘ) belgisini bosing → <b>Ruxsatlar</b> → <b>Mikrofon</b> → <b>Ruxsat berish</b>.<br>
    2) Telefon <b>Sozlamalar → Ilovalar → Chrome → Ruxsatlar → Mikrofon</b> yoqilganini tekshiring.<br>
    3) Sahifani yangilang va qayta urinib ko'ring.`;
}

$('micBtn').addEventListener('click', async () => {
  $('micBtn').disabled = true;
  requestWakeLock();
  try {
    await recorder.requestPermission();
    await recorder.ensure();
    micOk = true;
    $('micHelp').hidden = true;
    vibrate(30);
    render();
  } catch (err) {
    $('micHelp').innerHTML = micHelpHtml(err.code);
    $('micHelp').hidden = false;
    $('micBtn').textContent = '🔄 Qayta urinish';
  } finally {
    $('micBtn').disabled = false;
  }
});

// ---------------- asosiy chizish ----------------
function render() {
  if (!joined || !state || closed) return;
  updateGraph();
  updateHeader();
  renderPrank();
  const meId = me.playerId;

  if (state.phase === 'lobby') {
    if (!micOk) return show('v-mic');
    renderLobby();
    return show('v-lobby');
  }

  show('v-game');
  const box = $('gameBox');
  const roundTxt = state.round ? `${state.round}/${state.totalRounds}-raund` : '';
  const cur = state.players.find((p) => p.id === state.currentId);

  // telefonning o'z bosqichlari (navbat bizda)
  if (local && state.currentId === meId) {
    if (local === 'arming') {
      box.innerHTML = `<div class="stage-title">${roundTxt}</div>
        <button class="rec-btn" disabled>⏳<small>Tayyorlanmoqda...</small></button>`;
    } else if (local === 'countdown') {
      box.innerHTML = `<div class="stage-title">Tayyorlaning!</div><div class="count" id="countNum">${countNum}</div>
        <p class="muted">Sanoq tugashi bilan ovozni takrorlang</p>`;
    } else if (local === 'recording') {
      box.innerHTML = `<div class="stage-title">🔴 Yozilmoqda</div>
        <div class="timer" id="recTime">${state.recordSeconds.toFixed(1)}</div>
        <div class="progress"><i id="recProg"></i></div>
        <div class="meter"><i id="recMeter"></i></div>
        <button class="rec-btn stop-btn" id="stopBtn">⏹<small>To'xtatish</small></button>`;
      $('stopBtn').addEventListener('click', () => stopRecording());
    } else if (local === 'uploading') {
      box.innerHTML = state.turnStage === 'playback'
        ? `<div class="big-emoji">🔊</div><h2>Ovozingiz monitorda eshittirilmoqda!</h2><p class="muted">Keyin ball chiqadi</p>`
        : `<div class="spinner" style="margin-top:40px"></div><h2>Baholanmoqda...</h2><p class="muted">Monitorga qarang!</p>`;
    }
    return;
  }

  switch (state.phase) {
    case 'listen':
      box.innerHTML = `<div class="stage-title">${roundTxt}</div>
        <div class="big-emoji">🔊</div>
        <h2>Monitorga quloq soling!</h2>
        <div class="sound-title">${esc(state.sound ? state.sound.title : '')}</div>
        <p class="muted">Asl ovozni diqqat bilan tinglang. Keyin navbat bilan takrorlaysiz.</p>`;
      break;

    case 'turn':
      if (state.currentId === meId && state.turnStage === 'waiting') {
        box.innerHTML = `<div class="stage-title">${roundTxt} · Sizning navbatingiz!</div>
          <div class="sound-title">${esc(state.sound ? state.sound.title : '')}</div>
          <button class="rec-btn" id="recBtn">🎙 Yozish<small>${state.recordSeconds} soniya</small></button>
          <div class="timer" id="turnLeft"></div>
          <p class="muted">Bosilgach 3-2-1 sanog'i bo'ladi. Vaqt tugasa — 0 ball.</p>`;
        $('recBtn').addEventListener('click', pressRecord);
      } else {
        const stageTxt = {
          waiting: 'tayyorlanmoqda...', countdown: '3-2-1...', recording: '🔴 yozmoqda...',
          processing: '🤖 baholanmoqda...', scoring: '🤖 baholanmoqda...', playback: '— 🔊 ovozi monitorda eshittirilmoqda',
        }[state.turnStage] || '';
        box.innerHTML = `<div class="stage-title">${roundTxt}</div>
          <div class="big-emoji">⏳</div>
          <h2>Kuting...</h2>
          <div>Navbat: <span class="wait-name" style="color:${cur ? getCharacterMeta(cur.character).color : '#fff'}">${esc(cur ? cur.name : '')}</span></div>
          <p class="muted">${esc(cur ? cur.name : '')} ${stageTxt}</p>
          ${upcomingHtml()}`;
      }
      break;

    case 'result': {
      const r = state.lastResult;
      if (r && r.playerId === meId) box.innerHTML = myScoreHtml(r);
      else {
        box.innerHTML = `<div class="stage-title">${roundTxt}</div>
          <h2>${esc(r ? r.name : '')}</h2>
          <div class="score-big" style="color:${scoreColor(r ? r.score : 0)}">${r ? r.score : 0}</div>
          <p class="muted">ball</p>
          ${r && r.pranked ? '<div class="pranked-msg">😈 Pakostlik!</div>' : ''}
          ${r && r.reflected ? '<div class="pranked-msg">🛡 Qalqon qaytargan pakostlik</div>' : ''}
          ${upcomingHtml()}`;
      }
      break;
    }

    case 'roundResults':
      box.innerHTML = `<div class="stage-title">${state.round}-raund natijalari</div>${rankingHtml(true)}
        <p class="muted">${state.round < state.totalRounds ? 'Keyingi ovoz tez orada...' : 'Yakuniy natijalar...'}</p>`;
      break;

    case 'gameOver': {
      const ranking = sortedPlayers();
      const place = ranking.findIndex((p) => p.id === meId) + 1;
      const medal = ['🥇', '🥈', '🥉', '🎖️'][place - 1] || '🎖️';
      const leader = state.leaderId === meId;
      box.innerHTML = `<div class="medal">${medal}</div>
        <h2>${place === 1 ? "Siz g'olibsiz! 🎉" : `${place}-o'rin`}</h2>
        ${rankingHtml(false)}
        ${leader ? '<button class="btn primary big" id="restartBtn">🔁 Qayta o\'ynash</button>' : '<p class="muted">Monitor yoki birinchi o\'yinchi qayta boshlashini kuting</p>'}`;
      if (leader) $('restartBtn').addEventListener('click', async () => {
        const r = await emitAck('player:restart');
        if (!r.ok && r.message) toast(r.message);
      });
      break;
    }
    default:
      box.innerHTML = `<div class="big-emoji">🎤</div><h2>O'yin boshlanmoqda...</h2>`;
  }
  tick();
}

function upcomingHtml() {
  if (!state.turnOrder || !state.turnOrder.length) return '';
  const idx = state.turnOrder.indexOf(me.playerId);
  const curIdx = state.turnOrder.indexOf(state.currentId);
  if (idx > curIdx && curIdx >= 0) {
    const n = idx - curIdx;
    return `<p><b>${n === 1 ? 'Keyingi navbat sizniki! 🎙' : `Sizgacha ${n - 1} kishi`}</b></p>`;
  }
  return '';
}

const scoreColor = (s) => (s >= 70 ? '#3dff8b' : s >= 40 ? '#ffd23d' : '#ff5470');

function myScoreHtml(r) {
  let label = r.score >= 85 ? '🌟 Ajoyib!' : r.score >= 70 ? "🎉 Zo'r!" : r.score >= 40 ? '👍 Yomon emas' : '😅 Keyingi safar!';
  if (r.reason === 'timeout') label = '⏰ Vaqt tugadi — navbat o\'tkazib yuborildi';
  else if (r.reason === 'silent' || r.reason === 'short') label = '🔇 Ovoz eshitilmadi';
  else if (r.reason === 'quiet') label = '🔉 Juda past ovoz — balandroq gapiring';
  const d = r.details || {};
  const cell = (k, v) => (v === null || v === undefined ? '' : `<div><span>${k}</span>${v}%</div>`);
  if (r.pranked) label = '😈 Pakostlik — 0 ball';
  else if (r.reflected) label = '🛡 Pakostligingiz qaytdi — 0 ball';
  const extra = (r.pranked ? '<div class="pranked-msg">😈 Senga pakostlik qilishdi!</div>' : '') +
    (r.reflected ? '<div class="pranked-msg">🛡 Qalqon pakostligingizni o\'zingizga qaytardi!</div>' : '') +
    (r.shieldGained ? '<div class="pranked-msg" style="color:#3de0ff">🛡 Qalqon oldingiz! Keyingi pakostlik qaytariladi</div>' : '');
  return `<div class="stage-title">Sizning balingiz</div>
    <div class="score-big" style="color:${scoreColor(r.score)}">${r.score}</div>
    <h2>${label}</h2>${extra}
    <div class="details">${cell('Ohang', d.pitch)}${cell('Ovoz kuchi', d.energy)}${cell('Ritm', d.rhythm)}${cell('Tembr', d.timbre)}</div>`;
}

function sortedPlayers() { return state.players.slice().sort((a, b) => b.total - a.total); }

function rankingHtml(showRound) {
  const rows = sortedPlayers().map((p, i) => {
    const rs = state.roundScores ? state.roundScores[p.id] : undefined;
    return `<li class="${p.id === me.playerId ? 'me' : ''}">
      <span>${['🥇', '🥈', '🥉', '4.'][i] || i + 1}</span>
      <span class="dot" style="background:${getCharacterMeta(p.character).color}"></span>
      ${p.bot ? '🤖 ' : ''}${esc(p.name)}
      <span class="sc">${showRound && rs !== undefined ? `+${rs} · ` : ''}${p.total}</span></li>`;
  }).join('');
  return `<ul class="plist">${rows}</ul>`;
}

function renderLobby() {
  const meId = me.playerId;
  $('lobbyHello').textContent = `Salom, ${me.name}!`;
  $('lobbyPlayers').innerHTML = state.players.map((p) => `
    <li class="${p.id === meId ? 'me' : ''} ${p.connected ? '' : 'off'}">
      <span class="dot" style="background:${getCharacterMeta(p.character).color}"></span>
      ${p.bot ? '🤖 ' : ''}${esc(p.name)} ${p.id === state.leaderId ? '👑' : ''}
      <span class="sc">${p.connected ? getCharacterMeta(p.character).name : 'uzildi'}</span>
    </li>`).join('');
  const leader = state.leaderId === meId;
  $('botRow').hidden = !leader;
  $('addBotBtn').disabled = state.players.length >= state.maxPlayers;
  $('removeBotBtn').disabled = !state.players.some((p) => p.bot);
  $('leaderStart').hidden = !leader;
  $('leaderStart').disabled = !state.canStart;
  $('lobbyWait').textContent = !state.canStart
    ? `Kamida ${state.minPlayers} o'yinchi kerak (${state.players.length}/${state.maxPlayers})`
    : leader ? 'Hamma tayyor bo\'lsa — boshlang!' : "Boshlovchi o'yinni boshlashini kuting...";
  if (leader && state.players.length < state.minPlayers) $('lobbyWait').textContent += ' — yolg\'iz sinash uchun bot qo\'shing 🤖';
}

// ---------------- taymerlar (har 100 ms) ----------------
function tick() {
  if (!state) return;
  const tl = $('turnLeft');
  if (tl && state.deadline) {
    const left = Math.max(0, Math.ceil((state.deadline + clockSkew - Date.now()) / 1000));
    tl.textContent = `${left} s`;
    tl.style.color = left <= 5 ? '#ff5470' : '#fff';
  }
  if (local === 'recording') {
    const t = (performance.now() - recStart) / 1000;
    const total = state.recordSeconds;
    const rt = $('recTime');
    if (rt) rt.textContent = Math.max(0, total - t).toFixed(1);
    const rp = $('recProg');
    if (rp) rp.style.width = Math.min(100, (t / total) * 100) + '%';
    const rm = $('recMeter');
    if (rm) rm.style.width = Math.round(level * 100) + '%';
  }
}
setInterval(tick, 100);

// ---------------- navbat: yozish ----------------
async function pressRecord() {
  if (local) return;
  local = 'arming';
  render();
  vibrate(20);
  try {
    await recorder.ensure(); // tugma bosilganda: AudioContext'ni uyg'otish (iOS uchun muhim)
    micOk = true;
  } catch (err) {
    local = null;
    render();
    $('gameBox').insertAdjacentHTML('beforeend', `<div class="help">${micHelpHtml(err.code)}</div>`);
    return;
  }
  const res = await emitAck('turn:begin', {});
  if (!res.ok) {
    local = null;
    toast("Navbat o'tib ketdi");
    render();
  }
  // endi serverdan 'turn:countdown' keladi
}

async function runCountdown(seconds) {
  local = 'countdown';
  for (let i = seconds; i >= 1; i--) {
    if (local !== 'countdown') return;
    countNum = i;
    render();
    vibrate(40);
    await sleep(1000);
  }
  if (local === 'countdown') startRecording();
}

function startRecording() {
  local = 'recording';
  level = 0;
  recStart = performance.now();
  render();
  vibrate(120);
  let lastSent = 0;
  // ovoz to'lqini: o'yinchi ovoz kuchi telefonning o'zida har 20 ms o'lchanadi
  // (analizator oynasi ~43 ms — uning o'rtasi taxminan 25 ms oldin)
  graph.resetUser();
  if (contourOk && recorder.source) {
    tracker.start(recorder.ctx, recorder.source, (rms) => {
      if (local === 'recording') graph.addUser((performance.now() - recStart) / 1000 - 0.025, rms);
    });
  }
  updateGraph();
  recorder.start((v) => {
    level = v;
    const now = performance.now();
    if (now - lastSent > 50) { // ~20 marta/s — monitorda og'iz harakati uchun
      lastSent = now;
      socket.volatile.emit('rec:level', Math.round(v * 100) / 100);
    }
  });
  socket.emit('turn:recStart');
  recTimer = setTimeout(stopRecording, state.recordSeconds * 1000);
}

async function stopRecording() {
  if (local !== 'recording') return;
  clearTimeout(recTimer);
  tracker.stop();
  graph.finishUser();
  local = 'uploading';
  render();
  vibrate(30);
  socket.emit('turn:recStop');
  try {
    const rec = await recorder.stop();
    const { pcm, sampleRate } = await recorder.toPcm(rec);
    recorder.release(); // yozish tugadi — mikrofon bo'shatiladi
    const res = await emitAck('turn:audio', { pcm, sampleRate }, 30000);
    if (!res.ok && local === 'uploading') {
      // server qabul qilmadi (navbat o'tib ketgan bo'lishi mumkin) — natijani kutamiz
      console.warn('Yozuv qabul qilinmadi', res);
    }
  } catch (err) {
    console.error(err);
    toast('Yozuvni yuborib bo\'lmadi');
  }
}

// ---------------- socket hodisalari ----------------
socket.on('connect', () => {
  $('offline').hidden = true;
  enter();
});

socket.on('disconnect', () => {
  if (!closed) $('offline').hidden = false;
});

socket.on('state', (s) => {
  if (!joined) return;
  state = s;
  clockSkew = Date.now() - s.serverTime;
  // yangi raund: asl ovoz to'lqini yuklanadi, o'yinchi qatlami tozalanadi
  const url = s.sound && s.sound.contourUrl;
  if (s.round !== graphRound) { graphRound = s.round; graph.resetUser(); }
  if (url !== contourUrl) loadContour(url || null);
  // server boshqa bosqichga o'tgan bo'lsa, mahalliy yozish holatini tozalaymiz
  if (local && !(s.phase === 'turn' && s.currentId === me.playerId)) {
    if (local === 'recording') { tracker.stop(); recorder.stop().then(() => recorder.release()); }
    clearTimeout(recTimer);
    local = null;
  }
  render();
});

socket.on('turn:countdown', ({ playerId, seconds }) => {
  if (!me || playerId !== me.playerId) return;
  runCountdown(seconds);
});

socket.on('turn:start', ({ playerId }) => {
  if (me && playerId === me.playerId) { vibrate([80, 60, 80]); toast('🎙 Sizning navbatingiz!'); }
});

socket.on('game:start', () => { local = null; });
socket.on('toast', ({ message }) => toast(message));

socket.on('kicked', ({ message }) => {
  forget();
  joined = false;
  me = null;
  showError('👋', 'Xonadan chiqdingiz', message || '', true);
});

socket.on('room:closed', () => {
  forget();
  closed = true;
  joined = false;
  local = null;
  $('offline').hidden = true;
  $('meBox').hidden = true;
  show('v-closed');
  socket.disconnect();
});

// ---------------- tugmalar ----------------
$('leaderStart').addEventListener('click', async () => {
  $('leaderStart').disabled = true;
  const r = await emitAck('player:start');
  if (!r.ok && r.message) toast(r.message);
  render();
});

$('addBotBtn').addEventListener('click', async () => {
  const r = await emitAck('player:addBot');
  if (!r.ok && r.message) toast(r.message);
});
$('removeBotBtn').addEventListener('click', async () => {
  const r = await emitAck('player:removeBot');
  if (!r.ok && r.message) toast(r.message);
});

$('leaveBtn').addEventListener('click', () => {
  socket.emit('player:leave');
  forget();
  joined = false;
  me = null;
  state = null;
  $('meBox').hidden = true;
  enter();
});

$('errRetry').addEventListener('click', () => {
  show('v-loading');
  if (!socket.connected) socket.connect();
  else enter();
});

// Ekran o'chib qolmasligi uchun (qo'llab-quvvatlansa)
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* qo'llab-quvvatlanmaydi */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && joined) requestWakeLock();
});
