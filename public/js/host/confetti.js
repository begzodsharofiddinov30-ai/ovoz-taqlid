// Konfetti — bitta InstancedMesh (bitta draw call), yengil fizika bilan.
import * as THREE from 'three';

const COUNT = 420;
const COLORS = ['#ff4fa3', '#ffd24a', '#3de0ff', '#ff4fa3', '#ffd24a', '#3de0ff', '#ffffff']; // sahna palitrasi

export class Confetti {
  constructor(scene) {
    const geo = new THREE.PlaneGeometry(0.09, 0.15);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, COUNT);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    const color = new THREE.Color();
    for (let i = 0; i < COUNT; i++) {
      color.set(COLORS[i % COLORS.length]);
      this.mesh.setColorAt(i, color);
    }
    this.parts = Array.from({ length: COUNT }, () => ({
      alive: false, slow: false, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), life: 0,
    }));
    this.dummy = new THREE.Object3D();
    this.next = 0;
    this.activeCount = 0;
    this.hideAll();
    scene.add(this.mesh);
  }

  hideAll() {
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (let i = 0; i < COUNT; i++) this.mesh.setMatrixAt(i, this.dummy.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** origin nuqtasidan yuqoriga konfetti otish. */
  burst(origin, amount = 180, spread = 1) {
    for (let k = 0; k < amount; k++) {
      const part = this.parts[this.next];
      this.next = (this.next + 1) % COUNT;
      part.alive = true;
      part.slow = false;
      part.life = 3.5 + Math.random() * 1.5;
      part.p.set(origin.x + (Math.random() - 0.5) * 0.6, origin.y + Math.random() * 0.3, origin.z + (Math.random() - 0.5) * 0.6);
      const a = Math.random() * Math.PI * 2;
      const sp = (1.5 + Math.random() * 3) * spread;
      part.v.set(Math.cos(a) * sp, 5.5 + Math.random() * 4.5, Math.sin(a) * sp * 0.7 + 0.8);
      part.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      part.w.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
    }
    this.activeCount = COUNT;
  }

  /** Yuqoridan sekin yog'ilib tushadigan konfetti (final): center atrofida, kenglik w. */
  drift(center, amount = 4, w = 5) {
    for (let k = 0; k < amount; k++) {
      const part = this.parts[this.next];
      this.next = (this.next + 1) % COUNT;
      part.alive = true;
      part.slow = true;
      part.life = 6 + Math.random() * 2;
      part.p.set(center.x + (Math.random() - 0.5) * w, 5.2 + Math.random() * 0.8, center.z + (Math.random() - 0.5) * 2.4 + 0.4);
      part.v.set((Math.random() - 0.5) * 0.3, -0.6 - Math.random() * 0.5, 0);
      part.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      part.w.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
    }
    this.activeCount = COUNT;
  }

  update(dt) {
    if (!this.activeCount) return;
    let alive = 0;
    const d = this.dummy;
    for (let i = 0; i < COUNT; i++) {
      const part = this.parts[i];
      if (!part.alive) continue;
      part.life -= dt;
      if (part.slow) {
        // sekin, barg kabi chayqalib tushish
        part.v.y += (-0.75 - part.v.y) * dt * 2;
        part.v.x = Math.sin(part.life * 2.2 + i) * 0.35;
      } else {
        // havo qarshiligi + og'irlik kuchi + yengil tebranish
        part.v.y -= 9.8 * dt * 0.55;
        part.v.multiplyScalar(1 - dt * 1.6);
        part.v.x += Math.sin(part.life * 5 + i) * dt * 1.2;
      }
      part.p.addScaledVector(part.v, dt);
      part.r.x += part.w.x * dt; part.r.y += part.w.y * dt; part.r.z += part.w.z * dt;
      if (part.p.y < 0.02) { part.p.y = 0.02; part.v.set(0, 0, 0); part.w.multiplyScalar(0.9); }
      if (part.life <= 0) {
        part.alive = false;
        d.scale.setScalar(0);
      } else {
        alive++;
        d.position.copy(part.p);
        d.rotation.copy(part.r);
        d.scale.setScalar(Math.min(1, part.life));
      }
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.activeCount = alive;
  }
}
