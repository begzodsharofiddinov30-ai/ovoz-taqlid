// =============================================================
//  BigScreen — sahna orqasidagi katta 3D ekran (CanvasTexture).
//  Matnlar, QR, to'lqin shakli, sanoq, ball va reytinglar shu yerda chiziladi.
// =============================================================
import * as THREE from 'three';
import { getCharacterMeta } from '../common/characterMeta.js';

const W = 1600, H = 900;
const FONT = '"Nunito", "Segoe UI", system-ui, -apple-system, sans-serif';

const scoreColor = (s) => (s >= 70 ? '#3dff8b' : s >= 40 ? '#ffd23d' : '#ff5470');

export class BigScreen {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.mode = 'blank';
    this.data = {};
    this.dirty = true;
    this.animated = false;
    this.lastDraw = 0;
    this.modeStart = performance.now();
  }

  /**
   * Ekran rejimini o'zgartirish.
   * animated: true — doim ~30 FPS da qayta chiziladi; son — shuncha ms davomida; false — faqat o'zgarganda.
   * (Katta teksturani har kadrda GPU'ga yuklash qimmat, shuning uchun animatsiya faqat kerakli paytda.)
   */
  set(mode, data = {}, animated = false) {
    this.modeStart = performance.now();
    this.mode = mode;
    this.data = data;
    this.animated = animated;
    this.dirty = true;
  }

  patch(data) {
    Object.assign(this.data, data);
    this.dirty = true;
  }

  update(now) {
    const anim = this.animated === true || (typeof this.animated === 'number' && now - this.modeStart < this.animated);
    if (!this.dirty && !(anim && now - this.lastDraw > 33)) return;
    this.dirty = false;
    this.lastDraw = now;
    this.draw(now);
    this.texture.needsUpdate = true;
  }

  // ---------------- chizish ----------------
  background(now) {
    const c = this.ctx;
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#1a0f3d');
    g.addColorStop(1, '#2b0b3f');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // yengil chiziqlar
    c.globalAlpha = 0.07;
    c.fillStyle = '#ffffff';
    for (let y = 0; y < H; y += 6) c.fillRect(0, y, W, 2);
    c.globalAlpha = 1;
    // pastki qism — sahna nomi
    c.font = `800 28px ${FONT}`;
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillText('🎤 OVOZ TAQLID', 36, H - 30);
    if (this.data.roundLabel) {
      c.textAlign = 'right';
      c.fillText(this.data.roundLabel, W - 36, H - 30);
    }
  }

  text(str, x, y, size, color = '#fff', weight = 800, align = 'center', maxW = W - 80) {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillText(str, x, y, maxW);
  }

  roundRect(x, y, w, h, r, fill) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = fill;
    c.fill();
  }

  draw(now) {
    this.background(now);
    const fn = this['draw_' + this.mode];
    if (fn) fn.call(this, now, this.data);
  }

  draw_blank() {
    this.text('🎤 Ovoz taqlid', W / 2, H / 2, 120);
  }

  draw_message(now, d) {
    this.text(d.title || '', W / 2, H / 2 - (d.sub ? 50 : 0), d.size || 110, d.color || '#fff');
    if (d.sub) this.text(d.sub, W / 2, H / 2 + 80, 52, 'rgba(255,255,255,0.8)', 700);
  }

  draw_lobby(now, d) {
    const c = this.ctx;
    // QR (oq fon ustida — skanerlash oson bo'lishi uchun)
    const qs = 560, qx = 90, qy = 120;
    this.roundRect(qx - 24, qy - 24, qs + 48, qs + 48, 28, '#ffffff');
    if (d.qrImg && d.qrImg.complete) {
      c.imageSmoothingEnabled = false;
      c.drawImage(d.qrImg, qx, qy, qs, qs);
      c.imageSmoothingEnabled = true;
    } else {
      this.text('QR...', qx + qs / 2, qy + qs / 2, 60, '#333');
    }
    this.text('Telefon kamerasi bilan skanerlang', qx + qs / 2, qy + qs + 70, 34, 'rgba(255,255,255,0.85)', 700);

    const rx = 1110;
    this.text('OVOZ TAQLID', rx, 140, 92, '#ffd23d', 900);
    this.text('Xona kodi', rx, 255, 40, 'rgba(255,255,255,0.7)', 700);
    c.save();
    c.translate(rx, 360);
    this.roundRect(-230, -78, 460, 156, 30, 'rgba(255,255,255,0.12)');
    this.text(d.code || '····', 0, 4, 140, '#ffffff', 900);
    c.restore();
    this.text(d.url || '', rx, 480, 30, 'rgba(255,255,255,0.65)', 600, 'center', 820);

    // o'yinchilar
    const players = d.players || [];
    this.text(`O'yinchilar: ${players.length}/${d.max || 4}`, rx, 560, 44, '#fff', 800);
    const slotW = 190;
    for (let i = 0; i < (d.max || 4); i++) {
      const x = rx - ((d.max || 4) * slotW) / 2 + i * slotW + slotW / 2;
      const p = players[i];
      const col = p ? getCharacterMeta(p.character).color : 'rgba(255,255,255,0.08)';
      this.roundRect(x - 82, 610, 164, 110, 22, p ? col : 'rgba(255,255,255,0.08)');
      this.text(p ? (p.bot ? '🤖 ' : '') + p.name : '?', x, 665, p ? 34 : 50, p ? '#1a0f3d' : 'rgba(255,255,255,0.3)', 900, 'center', 150);
      if (p && !p.connected) this.text('uzildi', x, 705, 22, '#1a0f3d', 700);
    }
    const hint = players.length < (d.min || 2)
      ? `Kamida ${d.min || 2} o'yinchi kerak...`
      : '✅ Tayyor! "Boshlash" tugmasini bosing';
    this.text(hint, rx, 790, 38, players.length < (d.min || 2) ? 'rgba(255,255,255,0.7)' : '#3dff8b', 800);
  }

  draw_listen(now, d) {
    this.text(d.title || '', W / 2, 150, 96, '#ffd23d', 900);
    this.text(d.status || '', W / 2, 260, 46, 'rgba(255,255,255,0.85)', 700);
    // to'lqin shakli
    const c = this.ctx;
    const pk = d.peaks;
    const x0 = 120, x1 = W - 120, yMid = 540, hMax = 210;
    if (pk && pk.length) {
      const bw = (x1 - x0) / pk.length;
      const progress = d.progress || 0;
      for (let i = 0; i < pk.length; i++) {
        const h = Math.max(6, pk[i] * hMax);
        const played = i / pk.length <= progress;
        c.fillStyle = played ? '#ff4fd8' : 'rgba(255,255,255,0.28)';
        c.beginPath();
        c.roundRect(x0 + i * bw + bw * 0.18, yMid - h, bw * 0.64, h * 2, bw * 0.3);
        c.fill();
      }
      if (progress > 0 && progress < 1) {
        c.fillStyle = '#ffffff';
        c.fillRect(x0 + (x1 - x0) * progress - 3, yMid - hMax - 20, 6, hMax * 2 + 40);
      }
    } else {
      this.text('Yuklanmoqda...', W / 2, yMid, 60, 'rgba(255,255,255,0.6)');
    }
    // tinglash nuqtalari
    const n = d.times || 2;
    for (let i = 0; i < n; i++) {
      c.beginPath();
      c.arc(W / 2 + (i - (n - 1) / 2) * 60, 820, 16, 0, Math.PI * 2);
      c.fillStyle = i < (d.playIndex || 0) ? '#ff4fd8' : 'rgba(255,255,255,0.25)';
      c.fill();
    }
  }

  draw_turn(now, d) {
    const meta = getCharacterMeta(d.character);
    this.text('NAVBAT', W / 2, 120, 56, 'rgba(255,255,255,0.7)', 800);
    this.text(d.name || '', W / 2, 240, 140, meta.color, 900);
    this.text(d.soundTitle ? `«${d.soundTitle}»` : '', W / 2, 360, 46, 'rgba(255,255,255,0.75)', 700);

    const c = this.ctx;
    if (d.stage === 'waiting') {
      const left = Math.max(0, Math.ceil(((d.deadline || 0) + (d.clockSkew || 0) - Date.now()) / 1000));
      this.text('📱 Telefoningizda "Yozish" tugmasini bosing', W / 2, 520, 52, '#fff', 800);
      // taymer chizig'i
      const total = d.timeout || 20;
      const frac = Math.max(0, Math.min(1, left / total));
      this.roundRect(300, 640, 1000, 34, 17, 'rgba(255,255,255,0.15)');
      this.roundRect(300, 640, Math.max(34, 1000 * frac), 34, 17, left <= 5 ? '#ff5470' : '#3dd6ff');
      this.text(`${left} s`, W / 2, 740, 56, left <= 5 ? '#ff5470' : '#fff', 900);
    } else if (d.stage === 'countdown') {
      const t = (performance.now() - (d.stageStart || 0)) / 1000;
      const n = Math.max(1, (d.seconds || 3) - Math.floor(t));
      const frac = t % 1;
      c.save();
      c.translate(W / 2, 610);
      const s = 1.4 - frac * 0.5;
      c.scale(s, s);
      c.globalAlpha = 1 - frac * 0.6;
      this.text(String(n), 0, 0, 260, '#ffd23d', 900);
      c.restore();
    } else if (d.stage === 'recording') {
      const t = (performance.now() - (d.stageStart || 0)) / 1000;
      const blink = Math.floor(now / 400) % 2 === 0;
      this.text(`${blink ? '🔴' : '⭕'} Yozilmoqda...`, W / 2, 500, 80, '#ff5470', 900);
      // ovoz darajasi
      const lv = d.level || 0;
      const bars = 32;
      for (let i = 0; i < bars; i++) {
        const on = i / bars < lv;
        this.roundRect(300 + i * 31.25, 600, 24, 80, 6, on ? (i > bars * 0.8 ? '#ff5470' : i > bars * 0.55 ? '#ffd23d' : '#3dff8b') : 'rgba(255,255,255,0.12)');
      }
      // qolgan vaqt: progress chizig'i + soniya
      const total = d.seconds || 5;
      const left = Math.max(0, total - t);
      const frac = Math.max(0, Math.min(1, left / total));
      this.roundRect(300, 715, 1000, 26, 13, 'rgba(255,255,255,0.15)');
      this.roundRect(300, 715, Math.max(26, 1000 * frac), 26, 13, left <= 1.5 ? '#ff5470' : '#ffd23d');
      this.text(`${left.toFixed(1)} s`, W / 2, 800, 56, left <= 1.5 ? '#ff5470' : '#fff', 800);
    } else if (d.stage === 'playback') {
      this.text(`🔊 ${d.name || ''}ning ovozi`, W / 2, 500, 76, '#3dd6ff', 900);
      const lv = d.level || 0;
      const bars = 32;
      for (let i = 0; i < bars; i++) {
        const h = 20 + Math.abs(Math.sin(i * 0.7 + now / 120)) * 100 * lv;
        this.roundRect(300 + i * 31.25, 650 - h / 2, 22, h, 6, i / bars < lv + 0.2 ? '#3dd6ff' : 'rgba(255,255,255,0.15)');
      }
    } else if (d.stage === 'processing') {
      const dots = '.'.repeat(1 + (Math.floor(now / 300) % 3));
      this.text(`🤖 Baholanmoqda${dots}`, W / 2, 580, 90, '#3dd6ff', 900);
    }
  }

  draw_score(now, d) {
    const t = Math.min(1, (performance.now() - this.modeStart) / 1300);
    const ease = 1 - Math.pow(1 - t, 3);
    const shown = Math.round((d.score || 0) * ease);
    const col = scoreColor(d.score || 0);
    this.text(d.name || '', W / 2, 110, 70, getCharacterMeta(d.character).color, 900);
    const c = this.ctx;
    c.save();
    c.translate(W / 2, 400);
    const pop = t >= 1 ? 1 + Math.max(0, 0.15 - (performance.now() - this.modeStart - 1300) / 2000) : 1;
    c.scale(pop, pop);
    this.text(String(shown), 0, 0, 360, col, 900);
    c.restore();
    this.text('ball', W / 2, 610, 50, 'rgba(255,255,255,0.75)', 700);

    if (t >= 1) {
      let label = d.score >= 85 ? '🌟 Ajoyib!' : d.score >= 70 ? '🎉 Zo\'r!' : d.score >= 40 ? '👍 Yomon emas' : '😅 Keyingi safar!';
      if (d.reason === 'timeout') label = '⏰ Vaqt tugadi';
      else if (d.reason === 'silent' || d.reason === 'short') label = '🔇 Ovoz eshitilmadi';
      else if (d.reason === 'quiet') label = '🔉 Juda past ovoz';
      this.text(label, W / 2, 700, 62, '#fff', 900);
      const det = d.details || {};
      const items = [['Ohang', det.pitch], ['Kuch', det.energy], ['Ritm', det.rhythm], ['Tembr', det.timbre]]
        .filter(([, v]) => v !== null && v !== undefined);
      items.forEach(([k, v], i) => {
        const x = W / 2 + (i - (items.length - 1) / 2) * 280;
        this.text(`${k}: ${v}%`, x, 800, 36, 'rgba(255,255,255,0.7)', 700);
      });
    }
  }

  draw_ranking(now, d) {
    this.text(d.title || 'Reyting', W / 2, 100, 80, '#ffd23d', 900);
    const rows = d.rows || [];
    const t = (performance.now() - this.modeStart) / 1000;
    const rowH = 150, y0 = 210;
    rows.forEach((r, i) => {
      const appear = Math.max(0, Math.min(1, (t - i * 0.25) * 3));
      if (appear <= 0) return;
      const c = this.ctx;
      c.save();
      c.globalAlpha = appear;
      c.translate((1 - appear) * 200, 0);
      const y = y0 + i * rowH;
      const meta = getCharacterMeta(r.character);
      this.roundRect(220, y, 1160, rowH - 24, 28, i === 0 ? 'rgba(255,210,61,0.25)' : 'rgba(255,255,255,0.08)');
      const medal = ['🥇', '🥈', '🥉', '4'][i] || String(i + 1);
      this.text(medal, 300, y + (rowH - 24) / 2, 70, '#fff', 900);
      c.beginPath();
      c.arc(410, y + (rowH - 24) / 2, 34, 0, Math.PI * 2);
      c.fillStyle = meta.color;
      c.fill();
      this.text(r.name, 470, y + (rowH - 24) / 2, 64, '#fff', 900, 'left', 520);
      if (d.showRound && r.round !== null && r.round !== undefined) {
        this.text(`+${r.round}`, 1080, y + (rowH - 24) / 2, 50, scoreColor(r.round), 800);
      }
      this.text(String(r.total), 1300, y + (rowH - 24) / 2, 72, '#fff', 900, 'right');
      c.restore();
    });
    if (d.footer) this.text(d.footer, W / 2, H - 90, 40, 'rgba(255,255,255,0.75)', 700);
  }
}
