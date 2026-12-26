// =============================================================
//  Final sahna (g'olib e'lon qilingach): g'olib ustida aylanadigan
//  prozhektorlar, sekin yog'iladigan konfetti va oltin uchqunlar.
//  Hammasi yengil: 3 ta konus (additive) + bitta InstancedMesh.
// =============================================================
import * as THREE from 'three';
import { PALETTE, GLOW } from './decor.js';

const SPARKS = 90;

function fadeTex() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, '#000'); gr.addColorStop(0.15, '#fff'); gr.addColorStop(1, '#000');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}

export class Finale {
  constructor(stage, confetti) {
    this.stage = stage;
    this.confetti = confetti;
    this.on = 0;          // 0..1 — ko'rinish
    this.active = false;
    this.center = new THREE.Vector3();
    this.dripAcc = 0;

    // aylanuvchi prozhektor nurlari (dekor, yorug'lik hisoblamaydi)
    const geo = new THREE.ConeGeometry(0.55, 7, 20, 1, true);
    geo.translate(0, -3.5, 0);
    const tex = fadeTex();
    this.beams = [PALETTE.gold, PALETTE.pink, PALETTE.cyan].map((c, i) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
        side: THREE.DoubleSide, alphaMap: tex,
      }));
      m.userData.phase = (i * Math.PI * 2) / 3;
      m.visible = false;
      stage.scene.add(m);
      return m;
    });

    // oltin uchqunlar
    const sg = new THREE.OctahedronGeometry(0.035, 0);
    const sm = new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.gold).multiplyScalar(1.6 * GLOW), toneMapped: false });
    this.sparks = new THREE.InstancedMesh(sg, sm, SPARKS);
    this.sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparks.frustumCulled = false;
    this.sparks.visible = false;
    this.sp = Array.from({ length: SPARKS }, () => ({ p: new THREE.Vector3(), vy: 0, ph: 0 }));
    this.dummy = new THREE.Object3D();
    stage.scene.add(this.sparks);
  }

  /** target — g'olib personaj (Actor). */
  start(target) {
    this.target = target;
    this.active = true;
    this.center.copy(target.root.position);
    for (const s of this.sp) this.spawnSpark(s, true);
    for (const b of this.beams) b.visible = true;
    this.sparks.visible = true;
    // asosiy projektor (haqiqiy yorug'lik) g'olibga qaratiladi
    const st = this.stage;
    st.spot.target.position.copy(this.center);
    st.spot.target.updateMatrixWorld();
    st.setSpot(true);
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    const st = this.stage;
    st.setSpot(false);
    setTimeout(() => {
      if (this.active) return;
      st.spot.target.position.copy(st.speakerPos);
      st.spot.target.updateMatrixWorld();
    }, 600);
  }

  spawnSpark(s, anywhere) {
    s.p.set(this.center.x + (Math.random() - 0.5) * 6, anywhere ? Math.random() * 5.5 : 5.4 + Math.random(), this.center.z + (Math.random() - 0.5) * 2.4 + 0.5);
    s.vy = 0.35 + Math.random() * 0.45;
    s.ph = Math.random() * 6;
  }

  update(dt, t) {
    this.on += ((this.active ? 1 : 0) - this.on) * Math.min(1, dt * 2.5);
    if (this.on < 0.005 && !this.active) {
      if (this.sparks.visible) { this.sparks.visible = false; for (const b of this.beams) b.visible = false; }
      return;
    }
    if (this.target && this.target.root) this.center.lerp(this.target.root.position, Math.min(1, dt * 3));
    const c = this.center;
    // prozhektorlar g'olib ustida aylanadi: tepada aylana bo'ylab, nur g'olibga qaragan holda tebranadi
    const top = new THREE.Vector3();
    const dir = new THREE.Vector3();
    for (const b of this.beams) {
      const a = t * 0.9 + b.userData.phase;
      top.set(c.x + Math.cos(a) * 2.2, 6.4, c.z + 0.6 + Math.sin(a) * 1.2);
      b.position.copy(top);
      dir.set(c.x + Math.cos(a * 1.7) * 0.45, c.y + 0.7, c.z + Math.sin(a * 1.3) * 0.3).sub(top).normalize();
      b.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
      b.material.opacity = this.on * (0.11 + 0.04 * Math.sin(t * 3 + b.userData.phase));
    }
    // konfetti sekin yog'ilib turadi
    if (this.active) {
      this.dripAcc += dt * 14;
      const n = Math.floor(this.dripAcc);
      if (n) { this.dripAcc -= n; this.confetti.drift(c, n, 6); }
    }
    // oltin uchqunlar: sekin tushadi va miltillaydi
    const d = this.dummy;
    for (let i = 0; i < SPARKS; i++) {
      const s = this.sp[i];
      s.p.y -= s.vy * dt;
      s.p.x += Math.sin(t * 1.3 + s.ph) * dt * 0.15;
      if (s.p.y < 0.05) { if (this.active) this.spawnSpark(s, false); else s.p.y = -10; }
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 4 + s.ph * 3));
      d.position.copy(s.p);
      d.rotation.set(t * 2 + s.ph, t * 1.5, 0);
      d.scale.setScalar(tw * this.on);
      d.updateMatrix();
      this.sparks.setMatrixAt(i, d.matrix);
    }
    this.sparks.instanceMatrix.needsUpdate = true;
  }
}
