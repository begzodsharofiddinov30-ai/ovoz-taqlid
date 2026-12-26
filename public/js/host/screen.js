// =============================================================
//  BigScreen — sahna orqasidagi katta ekran (CanvasTexture, keng banner).
//    lobby   — QR kod, xona kodi va o'yinchilar (kirish uchun kerak)
//    round   — o'yin davomida FAQAT: raund raqami, ovoz nomi, ovoz to'lqini
//    message — qisqa sarlavha (o'yin boshlanishi, g'olib)
//  Navbat holati va ball — personaj tepasidagi 3D kartada (playerCard.js).
// =============================================================
import * as THREE from 'three';
import { getCharacterMeta } from '../common/characterMeta.js';
import { PALETTE } from './decor.js';

const W = 1600, H = 620;
export const SCREEN_ASPECT = W / H;
const FONT = '"Nunito", "Segoe UI", system-ui, -apple-system, sans-serif';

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
  background() {
    const c = this.ctx;
    const g = c.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0d0a2a');
    g.addColorStop(1, '#170b30');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    c.globalAlpha = 0.05;
    c.fillStyle = '#ffffff';
    for (let y = 0; y < H; y += 6) c.fillRect(0, y, W, 2);
    c.globalAlpha = 1;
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
    this.background();
    const fn = this['draw_' + this.mode];
    if (fn) fn.call(this, now, this.data);
  }

  draw_blank() {
    this.text('🎤 Ovoz taqlid', W / 2, H / 2, 120, PALETTE.gold, 900);
  }

  draw_message(now, d) {
    const y = d.y || H / 2; // y — matn markazi (masalan, g'olib xabari tepada: personaj boshi to'smasin)
    this.text(d.title || '', W / 2, y - (d.sub ? 55 : 0), d.size || 110, d.color || '#fff', 900);
    if (d.sub) this.text(d.sub, W / 2, y + 75, 50, 'rgba(255,255,255,0.8)', 700);
  }

  draw_lobby(now, d) {
    const c = this.ctx;
    // QR (oq fon ustida — skanerlash oson bo'lishi uchun)
    const qs = 500, qx = 70, qy = 60;
    this.roundRect(qx - 20, qy - 20, qs + 40, qs + 40, 26, '#ffffff');
    if (d.qrImg && d.qrImg.complete) {
      c.imageSmoothingEnabled = false;
      c.drawImage(d.qrImg, qx, qy, qs, qs);
      c.imageSmoothingEnabled = true;
    } else {
      this.text('QR...', qx + qs / 2, qy + qs / 2, 60, '#333');
    }

    const rx = 1080;
    this.text('Telefon kamerasi bilan QR kodni skanerlang', rx, 62, 34, 'rgba(255,255,255,0.75)', 700, 'center', 900);
    this.text('Xona kodi', rx, 130, 36, PALETTE.cyan, 800);
    this.roundRect(rx - 210, 165, 420, 130, 28, 'rgba(255,255,255,0.1)');
    this.text(d.code || '····', rx, 232, 120, PALETTE.gold, 900);
    this.text(d.url || '', rx, 330, 28, 'rgba(255,255,255,0.6)', 600, 'center', 880);

    const players = d.players || [];
    const max = d.max || 4;
    const slotW = 215;
    for (let i = 0; i < max; i++) {
      const x = rx - (max * slotW) / 2 + i * slotW + slotW / 2;
      const p = players[i];
      const col = p ? getCharacterMeta(p.character).color : 'rgba(255,255,255,0.08)';
      this.roundRect(x - 98, 380, 196, 92, 22, col);
      this.text(p ? (p.bot ? '🤖 ' : '') + p.name : '?', x, 426, p ? 32 : 46, p ? '#0b0820' : 'rgba(255,255,255,0.3)', 900, 'center', 180);
    }
    const ok = players.length >= (d.min || 2);
    this.text(ok ? '✅ Tayyor! «Boshlash» tugmasini bosing' : `O'yinchilar: ${players.length}/${max} · kamida ${d.min || 2} kishi kerak`,
      rx, 540, 36, ok ? '#5dffa8' : 'rgba(255,255,255,0.7)', 800, 'center', 900);
  }

  /** O'yin davomida: raund raqami, ovoz nomi va ovoz to'lqini. */
  draw_round(now, d) {
    const c = this.ctx;
    if (d.roundLabel) {
      c.font = `900 40px ${FONT}`;
      const w = c.measureText(d.roundLabel).width + 56;
      this.roundRect(W / 2 - w / 2, 30, w, 64, 32, PALETTE.pink);
      this.text(d.roundLabel, W / 2, 63, 40, '#0b0820', 900);
    }
    this.text(d.title || '', W / 2, 160, 92, PALETTE.gold, 900);

    const pk = d.peaks;
    const x0 = 90, x1 = W - 90, yMid = 410, hMax = 150;
    if (pk && pk.length) {
      const bw = (x1 - x0) / pk.length;
      const progress = d.progress ?? 1;
      for (let i = 0; i < pk.length; i++) {
        const h = Math.max(5, pk[i] * hMax);
        const played = i / pk.length <= progress;
        c.fillStyle = played ? (i / pk.length < 0.5 ? PALETTE.pink : PALETTE.cyan) : 'rgba(255,255,255,0.22)';
        c.beginPath();
        c.roundRect(x0 + i * bw + bw * 0.18, yMid - h, bw * 0.64, h * 2, bw * 0.3);
        c.fill();
      }
      if (progress > 0 && progress < 1) {
        c.fillStyle = '#ffffff';
        c.fillRect(x0 + (x1 - x0) * progress - 3, yMid - hMax - 16, 6, hMax * 2 + 32);
      }
    } else {
      for (let i = 0; i < 60; i++) {
        const h = 5 + Math.abs(Math.sin(i * 0.5 + now / 250)) * 30;
        this.roundRect(x0 + i * ((x1 - x0) / 60), yMid - h, 12, h * 2, 6, 'rgba(255,255,255,0.2)');
      }
    }
  }
}
