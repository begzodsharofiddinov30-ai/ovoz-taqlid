// =============================================================
//  PlayerCard — navbatdagi personaj tepasida suzib turuvchi 3D karta.
//    turn  — navbat holati: kutish (taymer), 3-2-1, yozish, eshittirish, baholash
//    score — ball: katta raqam pastdan "sakrab" chiqadi, ostida baho yozuvi
//            va Kuch / Ritm / Tembr chiziqlari; 3 soniyadan keyin yo'qoladi.
//  Karta har doim kameraga qaragan, chuqurlik testisiz chiziladi —
//  projektor nurlari va boshqa narsalar uning ustiga tushmaydi.
// =============================================================
import * as THREE from 'three';
import { PALETTE } from './decor.js';

const W = 1024, H = 680;
const FONT = '"Nunito", "Segoe UI", system-ui, -apple-system, sans-serif';
export const SCORE_SECONDS = 3;

const scoreColor = (s) => (s >= 75 ? PALETTE.gold : s >= 40 ? PALETTE.cyan : PALETTE.pink);
const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export class PlayerCard {
  constructor(scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    // 0.9 — oq matn bloom chegarasidan pastda qoladi (karta "porlab" xiralashmasin)
    this.mat = new THREE.MeshBasicMaterial({
      map: this.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, color: new THREE.Color(0.9, 0.9, 0.9),
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1 * (H / W)), this.mat);
    this.mesh.renderOrder = 1000;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.mode = null;
    this.data = {};
    this.shownAt = 0;
    this.lastDraw = 0;
    this.anchor = new THREE.Vector3();
    this.target = null; // Actor
  }

  /** Karta qaysi personaj tepasida tursin. */
  attach(actor) { this.target = actor; }

  showTurn(data) {
    const fresh = this.mode !== 'turn';
    this.mode = 'turn';
    this.data = { ...this.data, ...data };
    if (fresh) this.shownAt = performance.now();
    this.mesh.visible = true;
    this.lastDraw = 0;
  }

  patch(data) { Object.assign(this.data, data); this.lastDraw = 0; }

  showScore(r) {
    this.mode = 'score';
    this.data = { ...r };
    this.shownAt = performance.now();
    this.mesh.visible = true;
    this.lastDraw = 0;
  }

  hide() { this.mode = null; this.mesh.visible = false; this.target = null; }

  update(camera, now) {
    if (!this.mode) return;
    const age = (now - this.shownAt) / 1000;
    if (this.mode === 'score' && age > SCORE_SECONDS) { this.hide(); return; }
    // joylashuv: personaj boshi tepasida, yengil suzadi
    if (this.target && this.target.root) {
      this.anchor.copy(this.target.root.position);
      this.anchor.y += this.target.cardHeight + Math.sin(now / 600) * 0.03;
    }
    this.mesh.position.copy(this.anchor);
    this.mesh.quaternion.copy(camera.quaternion);
    // paydo bo'lish / yo'qolish
    const appear = clamp01(age / 0.25);
    const fade = this.mode === 'score' ? clamp01((SCORE_SECONDS - age) / 0.35) : 1;
    this.mesh.scale.setScalar(0.85 + 0.15 * easeOutBack(appear));
    this.mat.opacity = Math.min(appear, fade);
    // teksturani ~30 FPS da qayta chizish (faqat ko'rinib turganda)
    if (now - this.lastDraw < 33) return;
    this.lastDraw = now;
    this.draw(now, age);
    this.texture.needsUpdate = true;
  }

  // ---------------- chizish ----------------
  text(str, x, y, size, color = '#fff', weight = 900, align = 'center', maxW = W - 80) {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillText(str, x, y, maxW);
  }

  bar(x, y, w, h, frac, color) {
    const c = this.ctx;
    c.beginPath(); c.roundRect(x, y, w, h, h / 2); c.fillStyle = 'rgba(255,255,255,0.14)'; c.fill();
    if (frac > 0) {
      c.beginPath(); c.roundRect(x, y, Math.max(h, w * clamp01(frac)), h, h / 2); c.fillStyle = color; c.fill();
    }
  }

  frame(color) {
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    c.beginPath();
    c.roundRect(14, 14, W - 28, H - 28, 46);
    c.fillStyle = '#0b0820'; // to'liq shaffof emas: orqadagi HDR neon ekran va nurlar ball ustiga tushmaydi
    c.fill();
    c.lineWidth = 10;
    c.strokeStyle = color;
    c.shadowColor = color;
    c.shadowBlur = 24;
    c.stroke();
    c.shadowBlur = 0;
  }

  draw(now, age) {
    const d = this.data;
    const color = d.color || PALETTE.pink;
    if (this.mode === 'score') return this.drawScore(age, d, color);
    this.frame(color);
    this.text(d.name || '', W / 2, 100, 86, color, 900);
    const stage = d.stage || 'waiting';
    if (stage === 'waiting') {
      const left = Math.max(0, Math.ceil(((d.deadline || 0) + (d.clockSkew || 0) - Date.now()) / 1000));
      this.text('📱 Telefonda «Yozish» ni bosing', W / 2, 250, 58, '#fff', 800);
      const total = d.timeout || 20;
      this.bar(110, 360, W - 220, 40, left / total, left <= 5 ? PALETTE.pink : PALETTE.cyan);
      this.text(`${left} s`, W / 2, 490, 96, left <= 5 ? PALETTE.pink : '#fff', 900);
    } else if (stage === 'countdown') {
      const t = (now - (d.stageStart || now)) / 1000;
      const n = Math.max(1, (d.seconds || 3) - Math.floor(t));
      const c = this.ctx;
      c.save();
      c.translate(W / 2, 390);
      const k = 1.3 - (t % 1) * 0.4;
      c.scale(k, k);
      c.globalAlpha = 1 - (t % 1) * 0.5;
      this.text(String(n), 0, 0, 300, PALETTE.gold, 900);
      c.restore();
    } else if (stage === 'recording') {
      const t = (now - (d.stageStart || now)) / 1000;
      const total = d.seconds || 5;
      const left = Math.max(0, total - t);
      const blink = Math.floor(now / 400) % 2 === 0;
      this.text(`${blink ? '🔴' : '⭕'} Yozilmoqda`, W / 2, 235, 76, PALETTE.pink, 900);
      this.levelBars(330, d.level || 0, false, now);
      this.bar(110, 470, W - 220, 30, left / total, left <= 1.5 ? PALETTE.pink : PALETTE.gold);
      this.text(`${left.toFixed(1)} s`, W / 2, 570, 64, '#fff', 800);
    } else if (stage === 'playback') {
      this.text('🔊 Ovozi eshittirilmoqda', W / 2, 240, 66, PALETTE.cyan, 900);
      this.levelBars(400, d.level || 0, true, now);
    } else {
      const dots = '.'.repeat(1 + (Math.floor(now / 300) % 3));
      this.text(`🤖 Baholanmoqda${dots}`, W / 2, 360, 72, PALETTE.cyan, 900);
    }
  }

  levelBars(y, lv, wave, now) {
    const n = 24, w = W - 220, bw = w / n;
    for (let i = 0; i < n; i++) {
      const h = wave
        ? 16 + Math.abs(Math.sin(i * 0.7 + now / 120)) * 130 * lv
        : 16 + (i / n < lv ? 130 * (0.4 + 0.6 * (i / n)) : 0);
      const on = wave ? i / n < lv + 0.25 : i / n < lv;
      const col = on ? (i > n * 0.8 ? PALETTE.pink : i > n * 0.5 ? PALETTE.gold : PALETTE.cyan) : 'rgba(255,255,255,0.14)';
      const c = this.ctx;
      c.beginPath();
      c.roundRect(110 + i * bw + bw * 0.15, y - h / 2, bw * 0.7, h, 6);
      c.fillStyle = col;
      c.fill();
    }
  }

  drawScore(age, d, color) {
    const sc = d.score || 0;
    const col = scoreColor(sc);
    this.frame(col);
    this.text(d.name || '', W / 2, 78, 54, color, 900);
    // katta raqam pastdan sakrab chiqadi (+ sanaladi)
    const pop = clamp01(age / 0.55);
    const y = 250 + (1 - easeOutBack(pop)) * 260;
    const shown = Math.round(sc * clamp01(age / 0.7));
    const c = this.ctx;
    c.save();
    c.beginPath(); c.rect(0, 120, W, 300); c.clip(); // pastdan chiqayotgan raqam kartadan tashqariga chiqmasin
    c.shadowColor = col; c.shadowBlur = 30;
    this.text(String(shown), W / 2, y, 250, col, 900);
    c.restore();
    // baho yozuvi
    let label = sc >= 75 ? "🎉 Zo'r!" : sc >= 40 ? '👍 Yomon emas' : "💪 Yana urinib ko'r";
    if (d.reason === 'timeout') label = '⏰ Vaqt tugadi';
    else if (d.reason === 'silent' || d.reason === 'short') label = '🔇 Ovoz eshitilmadi';
    else if (d.reason === 'quiet') label = '🔉 Juda past ovoz';
    if (d.reason === 'prank') label = '😈 Pakostlik!';
    else if (d.reason === 'reflect') label = '🛡 Qalqon qaytardi!';
    const la = clamp01((age - 0.45) / 0.25);
    c.save(); c.globalAlpha = la;
    this.text(label, W / 2, 440, 66, '#fff', 900);
    c.restore();
    // Kuch / Ritm / Tembr — to'ldiriladigan chiziqlar
    const det = d.details || {};
    const items = [['Kuch', det.energy, PALETTE.pink], ['Ritm', det.rhythm, PALETTE.gold], ['Tembr', det.timbre, PALETTE.cyan]];
    const fill = clamp01((age - 0.6) / 0.8);
    const ease = 1 - Math.pow(1 - fill, 3);
    const colW = (W - 160) / 3;
    items.forEach(([k, v, cl], i) => {
      const x = 80 + i * colW;
      this.text(k, x + 16, 540, 38, 'rgba(255,255,255,0.8)', 800, 'left', colW - 30);
      this.bar(x + 16, 575, colW - 40, 30, typeof v === 'number' ? (v / 100) * ease : 0, cl);
    });
  }
}
