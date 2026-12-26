// =============================================================
//  Throwables — "IZZA" sahnasida tomoshabinlar tomondan otiladigan narsalar:
//  pomidor (asosiy), tuxum, karam, banan po'stlog'i. Parabola bo'ylab uchib,
//  personajga tegadi: dog' (pomidor — qizil, tuxum — sariq) 3 s da so'nadi,
//  karam/banan esa urilib pastga tushadi. Hamma narsa oddiy shakllardan;
//  ishlatib bo'lingach sahnadan olinadi (FPS'ga ta'sir qilmasin).
// =============================================================
import * as THREE from 'three';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const SPLAT_SECONDS = 3;
const DROPS = 72; // sharbat tomchilari (bitta InstancedMesh)

/** Dog' teksturasi: markaziy dog', atrofida sachrashlar va oqib tushgan izlar. */
function splatTexture(color, seed) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  g.fillStyle = color;
  g.beginPath(); g.arc(64, 60, 30, 0, Math.PI * 2); g.fill();
  for (let i = 0; i < 11; i++) {
    const a = rnd() * Math.PI * 2, d = 26 + rnd() * 30, r = 4 + rnd() * 11;
    g.beginPath(); g.arc(64 + Math.cos(a) * d, 60 + Math.sin(a) * d, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 3; i++) { // oqib tushgan izlar
    const x = 46 + rnd() * 36, w = 5 + rnd() * 6, h = 24 + rnd() * 34;
    g.fillRect(x, 64, w, h);
    g.beginPath(); g.arc(x + w / 2, 64 + h, w * 0.75, 0, Math.PI * 2); g.fill();
  }
  // yaltiroq dog'
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.beginPath(); g.ellipse(54, 50, 10, 6, -0.5, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeKinds() {
  const lam = (color) => new THREE.MeshLambertMaterial({ color });
  // pomidor: qizil shar + yashil band
  const tomato = () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), lam('#e3241b'));
    body.scale.set(1, 0.85, 1);
    const stem = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.03, 5), lam('#2f9e44'));
    stem.position.y = 0.065;
    g.add(body, stem);
    return g;
  };
  // tuxum: oq ellips
  const egg = () => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), lam('#fbf3e4'));
    m.scale.set(1, 1.3, 1);
    const g = new THREE.Group(); g.add(m); return g;
  };
  // karam: yashil, qirrali shar
  const cabbage = () => {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.1, 1), new THREE.MeshLambertMaterial({ color: '#8fd16a', flatShading: true }));
    const g = new THREE.Group(); g.add(m); return g;
  };
  // banan po'stlog'i: markazdan tarqalgan uchta sariq "yaproq"
  const banana = () => {
    const g = new THREE.Group();
    const mat = lam('#f5d042');
    for (let i = 0; i < 3; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), mat);
      leaf.scale.set(1, 3.2, 0.5);
      leaf.position.y = -0.05;
      const piv = new THREE.Group();
      piv.rotation.z = (i - 1) * 0.7;
      piv.rotation.x = 0.25;
      piv.add(leaf);
      g.add(piv);
    }
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.06, 6), lam('#6b4f1d'));
    top.position.y = 0.03;
    g.add(top);
    return g;
  };
  return [
    { name: 'tomato', make: tomato, weight: 0.6, splat: 'red', stick: true },
    { name: 'egg', make: egg, weight: 0.16, splat: 'yellow', stick: true },
    { name: 'cabbage', make: cabbage, weight: 0.12, splat: null, stick: false },
    { name: 'banana', make: banana, weight: 0.12, splat: null, stick: false },
  ];
}

export class Throwables {
  constructor(scene) {
    this.scene = scene;
    this.kinds = makeKinds();
    this.flying = [];   // {obj, kind, from, actor, offset, t, dur, arc, spin, onHit, bounce?}
    this.splats = [];   // {mesh, age}
    this.textures = {
      red: [splatTexture('#d4140d', 11), splatTexture('#c9150f', 47)],
      yellow: [splatTexture('#ffc928', 23), splatTexture('#ffd54a', 91)],
    };
    this.splatGeo = new THREE.PlaneGeometry(1, 1);
    // sharbat tomchilari
    this.dropMat = new THREE.MeshBasicMaterial({ color: '#d4140d' });
    this.drops = new THREE.InstancedMesh(new THREE.SphereGeometry(0.012, 6, 4), this.dropMat, DROPS);
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.drops.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(DROPS * 3), 3);
    this.drops.frustumCulled = false;
    this.drops.count = 0;
    this.drops.visible = false;
    scene.add(this.drops);
    this.dropList = [];
    this.dummy = new THREE.Object3D();
    this.tmp = new THREE.Vector3();
    this.q = new THREE.Quaternion();
  }

  get busy() { return this.flying.length > 0 || this.splats.length > 0 || this.dropList.length > 0; }

  pickKind() {
    let r = Math.random();
    for (const k of this.kinds) { if ((r -= k.weight) <= 0) return k; }
    return this.kinds[0];
  }

  /**
   * count ta narsani actor'ga otish, spread soniya ichida taqsimlab.
   * onHit({kind, point}) — har tegishda (ovoz, silkinish uchun).
   */
  volley(actor, { count = 8, spread = 2.0, from = null, onHit } = {}) {
    for (let i = 0; i < count; i++) {
      const kind = i === 0 ? this.kinds[0] : this.pickKind(); // birinchisi doim pomidor
      const delay = (i / Math.max(1, count - 1)) * spread + rand(-0.08, 0.08);
      setTimeout(() => this.launch(actor, kind, from, onHit), Math.max(0, delay) * 1000);
    }
  }

  launch(actor, kind, from, onHit) {
    if (!actor || actor.disposed) return;
    const obj = kind.make();
    // tomoshabinlar orasidan (sahna oldi, pastdan)
    const start = from ? from() : new THREE.Vector3(rand(-2.4, 2.4), rand(0.2, 0.6), rand(3.3, 3.8));
    obj.position.copy(start);
    obj.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6));
    this.scene.add(obj);
    const h = actor.avatar ? actor.avatar.height : 1.6;
    // tegadigan nuqta personajga nisbatan (bosh/ko'krak/qorin), u qimirlasa ham ergashadi
    const offset = new THREE.Vector3(rand(-0.16, 0.16), h * rand(0.5, 0.9), 0.14);
    this.flying.push({
      obj, kind, from: start, actor, offset,
      t: 0, dur: rand(0.6, 0.8), arc: rand(0.9, 1.4),
      spin: new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9)), onHit,
    });
  }

  /** Personajning hozirgi tegish nuqtasi (dunyo koordinatalarida). */
  targetPoint(f, out) {
    const a = f.actor;
    out.copy(f.offset).applyAxisAngle(THREE.Object3D.DEFAULT_UP, a.root.rotation.y);
    return out.add(a.root.position);
  }

  update(dt, camera) {
    // --- uchayotganlar ---
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      f.t += dt;
      if (f.bounce) {
        // urilib qaytgan karam/banan: tortishish bilan pastga
        f.bounce.vel.y -= 9.8 * dt;
        f.obj.position.addScaledVector(f.bounce.vel, dt);
        f.obj.rotation.x += f.spin.x * dt;
        f.obj.rotation.z += f.spin.z * dt;
        if (f.obj.position.y < -0.6 || f.t > 1.4) { this.remove(f.obj); this.flying.splice(i, 1); }
        continue;
      }
      const u = Math.min(1, f.t / f.dur);
      const target = this.targetPoint(f, this.tmp);
      f.obj.position.lerpVectors(f.from, target, u);
      f.obj.position.y += Math.sin(Math.PI * u) * f.arc; // parabola
      f.obj.rotation.x += f.spin.x * dt;
      f.obj.rotation.y += f.spin.y * dt;
      f.obj.rotation.z += f.spin.z * dt;
      if (u >= 1) this.hit(f, i, target.clone());
    }
    // --- dog'lar: 3 s da asta yo'qoladi ---
    for (let i = this.splats.length - 1; i >= 0; i--) {
      const s = this.splats[i];
      s.age += dt;
      const k = s.age / SPLAT_SECONDS;
      s.mesh.material.opacity = Math.max(0, 1 - Math.pow(k, 2.2)) * 0.95;
      // ozgina pastga oqadi
      s.mesh.position.y -= dt * 0.015;
      if (camera && s.root) {
        s.root.getWorldQuaternion(this.q).invert();
        s.mesh.quaternion.copy(this.q).multiply(camera.quaternion);
      }
      if (k >= 1) {
        s.mesh.parent && s.mesh.parent.remove(s.mesh);
        s.mesh.material.dispose();
        this.splats.splice(i, 1);
      }
    }
    // --- tomchilar ---
    if (this.dropList.length) {
      const d = this.dummy;
      let n = 0;
      for (let i = this.dropList.length - 1; i >= 0; i--) {
        const p = this.dropList[i];
        p.life -= dt;
        if (p.life <= 0) { this.dropList.splice(i, 1); continue; }
        p.vel.y -= 9.8 * dt;
        p.pos.addScaledVector(p.vel, dt);
        d.position.copy(p.pos);
        d.scale.setScalar(Math.min(1, p.life * 3));
        d.updateMatrix();
        this.drops.setMatrixAt(n, d.matrix);
        this.drops.setColorAt(n, p.color);
        n++;
      }
      this.drops.count = n;
      this.drops.visible = n > 0;
      this.drops.instanceMatrix.needsUpdate = true;
      if (this.drops.instanceColor) this.drops.instanceColor.needsUpdate = true;
    }
  }

  hit(f, index, point) {
    const { kind, actor } = f;
    if (kind.stick) {
      this.remove(f.obj);
      this.flying.splice(index, 1);
      this.addSplat(actor, point, kind.splat);
      this.burst(point, kind.splat === 'yellow' ? '#ffd23a' : '#d4140d', 10);
    } else {
      // karam/banan: urilib, pastga tushadi
      f.bounce = { vel: new THREE.Vector3(rand(-0.8, 0.8), rand(0.6, 1.4), rand(0.6, 1.2)) };
      f.t = 0;
      this.burst(point, kind.name === 'cabbage' ? '#9be07a' : '#f5d042', 5);
    }
    if (f.onHit) f.onHit({ kind: kind.name, point });
  }

  /** Personajga yopishgan dog' (personaj bilan birga harakatlanadi, kameraga qaragan). */
  addSplat(actor, worldPoint, color) {
    const tex = pick(this.textures[color] || this.textures.red);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.95 });
    const mesh = new THREE.Mesh(this.splatGeo, mat);
    const size = rand(0.15, 0.24);
    mesh.scale.set(size, size, 1);
    mesh.rotation.z = rand(-0.6, 0.6);
    mesh.renderOrder = 20;
    actor.root.updateMatrixWorld();
    const local = actor.root.worldToLocal(worldPoint.clone());
    local.z = Math.max(local.z, 0.16); // tana sirtidan biroz oldinda
    mesh.position.copy(local);
    actor.root.add(mesh);
    this.splats.push({ mesh, age: 0, root: actor.root });
    // cheklov: juda ko'p bo'lsa eng eskisi tezroq so'nadi
    if (this.splats.length > 14) this.splats[0].age = Math.max(this.splats[0].age, SPLAT_SECONDS - 0.3);
  }

  burst(point, color, n) {
    const col = new THREE.Color(color);
    for (let i = 0; i < n && this.dropList.length < DROPS; i++) {
      this.dropList.push({
        pos: point.clone(),
        vel: new THREE.Vector3(rand(-1.2, 1.2), rand(0.3, 1.8), rand(0.2, 1.3)),
        life: rand(0.35, 0.7),
        color: col,
      });
    }
  }

  remove(obj) {
    this.scene.remove(obj);
    obj.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }

  /** Hammasini darhol tozalash (raund/o'yin almashganda). */
  clear() {
    for (const f of this.flying) this.remove(f.obj);
    this.flying.length = 0;
    for (const s of this.splats) { s.mesh.parent && s.mesh.parent.remove(s.mesh); s.mesh.material.dispose(); }
    this.splats.length = 0;
    this.dropList.length = 0;
    this.drops.count = 0;
    this.drops.visible = false;
  }
}
