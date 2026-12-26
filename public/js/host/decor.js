// =============================================================
//  Sahna bezaklari ("anime karaoke-shou"):
//    Equalizer — ovoz kuchiga mos o'sadigan neon ustunlar (yon tomonlarda)
//    NeonSign  — orqa devordagi "OVOZ TAQLID 🎤" neon yozuvi (sekin miltillaydi)
//    Audience  — sahna oldidagi tomoshabinlar siluetlari (qarsak chaladi)
//    Petals    — havoda sekin uchadigan sakura yaproqlari
//  Hammasi InstancedMesh / bitta tekstura — draw call'lar kam.
// =============================================================
import * as THREE from 'three';

export const PALETTE = {
  bg: '#0b0820',
  pink: '#ff4fa3',
  cyan: '#3de0ff',
  gold: '#ffd24a',
};

/** Rangni bloom uchun "yorqinroq" qilish (toneMapped:false materiallarda 1 dan oshadi). */
/**
 * Neon yorqinligi koeffitsienti. Bloom yorqinlik (luminance) bo'yicha ajratadi: neon chegaradan
 * yuqori, personajlar esa past bo'lishi kerak — shunda faqat neon porlaydi, personajlar xiralashmaydi.
 */
export const GLOW = 2.4;
const glow = (hex, k) => new THREE.Color(hex).multiplyScalar(k * GLOW);

// ---------------------------------------------------------------
export class Equalizer {
  /**
   * @param {{bars:number, x0:number, x1:number, y:number, z:number, maxH:number}} opts — bitta tomon;
   *   ikkinchi tomon ko'zgu (x manfiy)
   */
  constructor(scene, { bars = 11, x0 = 3.0, x1 = 5.0, y = 1.0, z = -3.1, maxH = 3.0 } = {}) {
    this.bars = bars;
    this.maxH = maxH;
    const geo = new THREE.BoxGeometry(0.13, 1, 0.06, 1, 6, 1); // gradient uchun bo'laklar
    geo.translate(0, 0.5, 0); // pastdan o'sadi
    // vertikal gradient: pushti (past) → oltin → moviy (tepa)
    const pos = geo.attributes.position;
    const cols = [];
    const c = new THREE.Color();
    const pink = new THREE.Color(PALETTE.pink), gold = new THREE.Color(PALETTE.gold), cyan = new THREE.Color(PALETTE.cyan);
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i); // 0..1
      if (t < 0.5) c.copy(pink).lerp(gold, t * 2); else c.copy(gold).lerp(cyan, (t - 0.5) * 2);
      cols.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, color: glow('#ffffff', 0.8) });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, bars * 2);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.slots = [];
    for (let s = -1; s <= 1; s += 2) {
      for (let i = 0; i < bars; i++) {
        const x = s * (x0 + ((x1 - x0) * i) / (bars - 1));
        this.slots.push({ x, y, z, band: i, h: 0.1, phase: Math.random() * 6 });
      }
    }
    // yupqa asos chizig'i
    const base = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 0.4, 0.04, 0.05), new THREE.MeshBasicMaterial({ color: glow(PALETTE.pink, 1.2), toneMapped: false }));
    for (const s of [-1, 1]) {
      const b = base.clone();
      b.position.set(s * (x0 + x1) / 2, y - 0.04, z);
      scene.add(b);
    }
    this.dummy = new THREE.Object3D();
    this.live = 0;      // telefon yozuvi darajasi (turn:level)
    this.liveAt = -10;
    scene.add(this.mesh);
  }

  setLive(v, t) { this.live = Math.max(0, Math.min(1, v || 0)); this.liveAt = t; }

  /**
   * @param {Float32Array|null} spectrum — 0..1 qiymatlar (ijro etilayotgan ovoz), yoki null
   */
  update(dt, t, spectrum) {
    const d = this.dummy;
    const liveOn = t - this.liveAt < 0.4 ? this.live : 0;
    let energy = 0;
    if (spectrum) for (let i = 0; i < spectrum.length; i++) energy = Math.max(energy, spectrum[i]);
    this.slots.forEach((s, i) => {
      let target;
      if (spectrum && energy > 0.02) {
        const k = Math.floor((s.band / this.bars) * spectrum.length * 0.7);
        target = 0.06 + spectrum[k] * 1.1;
      } else if (liveOn > 0.01) {
        const wob = 0.55 + 0.45 * Math.sin(t * 9 + s.phase * 3 + s.band * 0.9);
        target = 0.06 + liveOn * wob * (1 - s.band / (this.bars * 1.6));
      } else {
        target = 0.05 + 0.04 * (0.5 + 0.5 * Math.sin(t * 1.3 + s.phase + s.band * 0.5)); // tinch "nafas"
      }
      target = Math.min(1, target);
      // tez ko'tariladi, sekin tushadi
      s.h += (target - s.h) * Math.min(1, dt * (target > s.h ? 18 : 4));
      d.position.set(s.x, s.y, s.z);
      d.scale.set(1, Math.max(0.02, s.h * this.maxH), 1);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------
export class NeonSign {
  constructor(scene, { y = 4.3, z = -3.15, width = 4.4 } = {}) {
    const c = document.createElement('canvas');
    c.width = 2048; c.height = 300;
    const x = c.getContext('2d');
    x.textBaseline = 'middle';
    x.font = '900 190px "Nunito", "Segoe UI", system-ui, sans-serif';
    const parts = [['OVOZ ', PALETTE.pink], ['TAQLID ', PALETTE.cyan], ['🎤', '#ffffff']];
    const total = parts.reduce((w, [s]) => w + x.measureText(s).width, 0);
    let px = (c.width - total) / 2;
    for (const [s, col] of parts) {
      // neon: qalin yorug'lik + ingichka oq o'zak
      x.shadowColor = col;
      x.shadowBlur = 40;
      x.fillStyle = col;
      x.fillText(s, px, 160);
      x.shadowBlur = 12;
      x.fillText(s, px, 160);
      if (s !== '🎤') {
        x.shadowBlur = 0;
        x.lineWidth = 4;
        x.strokeStyle = 'rgba(255,255,255,0.85)';
        x.strokeText(s, px, 160);
      }
      px += x.measureText(s).width;
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width * (300 / 2048)), this.mat);
    this.mesh.position.set(0, y, z);
    scene.add(this.mesh);
    this.flicker = 0;
  }

  update(dt, t) {
    // sekin "nafas" + ba'zida qisqa miltillash
    if (this.flicker <= 0 && Math.random() < dt * 0.12) this.flicker = 0.35;
    let k = (0.85 + 0.12 * Math.sin(t * 1.4)) * GLOW;
    if (this.flicker > 0) {
      this.flicker -= dt;
      k *= Math.sin(this.flicker * 60) > 0 ? 1 : 0.45;
    }
    this.mat.color.setScalar(k);
  }
}

// ---------------------------------------------------------------
export class Audience {
  /** Sahna oldida pastda turadigan qora siluetlar. */
  constructor(scene, { count = 11, z = 3.35, x = 2.6, y = -0.92 } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color: '#05030c' });
    const body = new THREE.CapsuleGeometry(0.24, 0.55, 4, 10);
    const head = new THREE.SphereGeometry(0.17, 14, 10);
    const arm = new THREE.CapsuleGeometry(0.055, 0.42, 3, 6);
    arm.translate(0, 0.25, 0); // yelkadan aylanadi
    this.people = [];
    for (let i = 0; i < count; i++) {
      const row = i % 2;
      this.people.push({
        x: -x + ((2 * x) * i) / (count - 1) + (Math.random() - 0.5) * 0.15,
        z: z + row * 0.35,
        s: 0.92 + Math.random() * 0.2 + row * 0.06,
        phase: Math.random() * 6,
        pointer: Math.random() < 0.75, // izza paytida barmoq bilan ko'rsatadi
      });
    }
    this.body = new THREE.InstancedMesh(body, mat, count);
    this.head = new THREE.InstancedMesh(head, mat, count);
    this.arms = new THREE.InstancedMesh(arm, mat, count * 2);
    for (const m of [this.body, this.head, this.arms]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.renderOrder = 5;
      scene.add(m);
    }
    this.y = y;
    this.cheer = 0;     // 0..1
    this.cheerLeft = 0;
    this.laughW = 0;    // 0..1 — izza: ko'rsatib kulish
    this.laughLeft = 0;
    this.laughTarget = new THREE.Vector3();
    this.groove = 0;    // 0..1 — final musiqasi: ritmga silkinish
    this.grooveOn = false;
    this.beat = 0;      // musiqa zarbi (0..1), tashqaridan beriladi
    this.dummy = new THREE.Object3D();
    this.qA = new THREE.Quaternion();
    this.qB = new THREE.Quaternion();
    this.vDir = new THREE.Vector3();
    this.vUp = new THREE.Vector3(0, 1, 0);
    this.update(0, 0);
  }

  /** Qo'l ko'tarib qarsak chalish (seconds davomida). */
  applaud(seconds = 3) { this.cheerLeft = seconds; }

  /** Izza: personajni barmoq bilan ko'rsatib, kulgandek silkinish (target — dunyo nuqtasi). */
  laugh(seconds, target) {
    this.laughLeft = seconds;
    if (target) this.laughTarget.copy(target);
  }

  update(dt, t) {
    if (this.cheerLeft > 0) this.cheerLeft -= dt;
    this.cheer += ((this.cheerLeft > 0 ? 1 : 0) - this.cheer) * Math.min(1, dt * 5);
    if (this.laughLeft > 0) this.laughLeft -= dt;
    this.laughW += ((this.laughLeft > 0 ? 1 : 0) - this.laughW) * Math.min(1, dt * 6);
    const L = this.laughW;
    this.groove += ((this.grooveOn ? 1 : 0) - this.groove) * Math.min(1, dt * 2);
    const G = this.groove;
    const d = this.dummy;
    this.people.forEach((p, i) => {
      // kulgi: yelkalar tez-tez silkinadi, tana orqa-oldinga chayqaladi
      const shake = L * Math.abs(Math.sin(t * 17 + p.phase * 3)) * 0.045;
      const hop = this.cheer * Math.max(0, Math.sin(t * 9 + p.phase)) * 0.12 + shake +
        G * (0.03 + this.beat * 0.14) * (0.7 + 0.3 * Math.sin(p.phase * 5));
      const sway = Math.sin(t * 1.1 + p.phase) * 0.03 + L * Math.sin(t * 6 + p.phase) * 0.09 +
        G * Math.sin(t * 2.4 + (i % 2) * Math.PI) * 0.1;
      // izzada o'rnidan turadi — kadrda ko'rinadi (tinch holatda yorliqlarni to'smaydi)
      const by = this.y + 0.62 * p.s + hop + L * (p.z > 3.5 ? 0.24 : 0.16);
      d.rotation.set(0, 0, sway);
      d.scale.setScalar(p.s);
      d.position.set(p.x, by, p.z);
      d.updateMatrix();
      this.body.setMatrixAt(i, d.matrix);
      d.position.set(p.x, by + 0.62 * p.s, p.z);
      d.updateMatrix();
      this.head.setMatrixAt(i, d.matrix);
      // qo'llar: tinch — pastda; xursand — tepada, kaftlar bir-biriga urilib turadi
      const clap = Math.abs(Math.sin(t * 11 + p.phase)) * this.cheer;
      // izzada ko'rsatuvchi qo'l — personajga yaqin tomondagisi
      const pointSide = this.laughTarget.x > p.x ? 1 : -1;
      for (const side of [-1, 1]) {
        const down = Math.PI - 0.15;                 // pastga osilgan
        const up = side * (0.22 + clap * 0.22);      // tepada, bir-biriga yaqinlashadi
        // finalda qo'llar tepada, ritmga chayqaladi (qarsak bo'lmasa)
        const raise = Math.max(this.cheer, G * 0.85);
        let rz = down + (up + G * (1 - this.cheer) * side * 0.25 * Math.sin(t * 2.4 + (i % 2) * Math.PI) - down) * raise;
        // ikkinchi qo'l kulganda qoringa (biroz ichkariga)
        rz += L * side * -0.35 * (side === pointSide && p.pointer ? 0 : 1);
        d.rotation.set(0, 0, side < 0 ? rz : -rz);
        d.position.set(p.x + side * 0.2 * p.s, by + 0.33 * p.s, p.z);
        if (L > 0.01 && p.pointer && side === pointSide) {
          // qo'l personaj tomonga cho'zilgan (barmoq bilan ko'rsatish), ozgina silkinadi
          this.qA.setFromEuler(d.rotation);
          this.vDir.copy(this.laughTarget).sub(d.position);
          // kameradan qaraganda ko'rinsin: qo'l balandroq ko'tarilgan va uzunroq (barmoq bilan nuqtaydi)
          this.vDir.y += 1.1 + Math.sin(t * 14 + p.phase) * 0.15;
          this.vDir.normalize();
          this.qB.setFromUnitVectors(this.vUp, this.vDir);
          d.quaternion.copy(this.qA).slerp(this.qB, L);
          d.scale.set(p.s, p.s * (1 + 0.6 * L), p.s);
        }
        d.updateMatrix();
        d.scale.setScalar(p.s);
        this.arms.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), d.matrix);
      }
    });
    this.body.instanceMatrix.needsUpdate = true;
    this.head.instanceMatrix.needsUpdate = true;
    this.arms.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------
export class Petals {
  constructor(scene, { count = 90, box = [5.5, 5.2, 3.2] } = {}) {
    this.max = count;
    const geo = new THREE.PlaneGeometry(0.07, 0.05);
    // yaproq shakli: ozgina egilgan
    geo.attributes.position.setZ(0, 0.01); geo.attributes.position.setZ(3, 0.01);
    const mat = new THREE.MeshBasicMaterial({ color: '#ffb3d6', side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    const tint = new THREE.Color();
    this.box = box;
    this.parts = [];
    for (let i = 0; i < count; i++) {
      tint.set(i % 7 === 0 ? PALETTE.gold : i % 3 === 0 ? '#ffffff' : '#ffb3d6');
      this.mesh.setColorAt(i, tint);
      this.parts.push(this.spawn({}, true));
    }
    this.dummy = new THREE.Object3D();
    this.active = count;
    scene.add(this.mesh);
  }

  spawn(p, anywhere = false) {
    const [bx, by, bz] = this.box;
    p.x = (Math.random() * 2 - 1) * bx;
    p.y = anywhere ? Math.random() * by : by + Math.random() * 0.5;
    p.z = (Math.random() * 2 - 1) * bz;
    p.vy = 0.18 + Math.random() * 0.2;
    p.phase = Math.random() * 6.28;
    p.spin = (Math.random() - 0.5) * 3;
    p.r = Math.random() * 6;
    return p;
  }

  /** Sifat pasayganda zarrachalar sonini kamaytirish (0..max). */
  setCount(n) { this.active = Math.max(0, Math.min(this.max, n)); this.mesh.count = this.active; this.mesh.visible = this.active > 0; }

  update(dt, t) {
    if (!this.active) return;
    const d = this.dummy;
    for (let i = 0; i < this.active; i++) {
      const p = this.parts[i];
      p.y -= p.vy * dt;
      p.x += Math.sin(t * 0.7 + p.phase) * dt * 0.25 + dt * 0.08;
      p.z += Math.cos(t * 0.5 + p.phase) * dt * 0.1;
      p.r += p.spin * dt;
      if (p.y < -0.2 || p.x > this.box[0] + 0.5) this.spawn(p);
      d.position.set(p.x, p.y, p.z);
      d.rotation.set(p.r, p.r * 0.7, Math.sin(t + p.phase));
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
