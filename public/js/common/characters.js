// =============================================================
//  Low-poly multfilm personajlar — faqat Three.js geometriyalaridan.
//  ZAXIRA: asosiy personajlar VRM modellar (characterMeta.js, vrmLoader.js).
//  VRM yuklanmasa, host sahnasida shu geometrik personaj chiqadi.
// =============================================================
import * as THREE from 'three';

export const GEO_CHARACTERS = [
  { id: 'cat',   name: 'Mushuk',  color: '#ff5d6c', accent: '#ffd3d8' },
  { id: 'robot', name: 'Robot',   color: '#3d8bff', accent: '#bfe0ff' },
  { id: 'frog',  name: 'Qurbaqa', color: '#3fcf5e', accent: '#d9ffc9' },
  { id: 'chick', name: "Jo'ja",   color: '#ffcf2e', accent: '#ff8a1f' },
  { id: 'ghost', name: 'Arvoh',   color: '#a874ff', accent: '#efe3ff' },
  { id: 'bear',  name: 'Ayiq',    color: '#e08a3c', accent: '#ffd9b0' },
];

const getGeoMeta = (id) => GEO_CHARACTERS.find((c) => c.id === id) || GEO_CHARACTERS[0];

const geoCache = new Map();
function geo(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}

const mat = (color, opts = {}) =>
  new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.55, metalness: 0.05, ...opts });

const WHITE = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3 });
const BLACK = new THREE.MeshStandardMaterial({ color: '#15151c', roughness: 0.25 });
const MOUTH = new THREE.MeshStandardMaterial({ color: '#4a0f1e', roughness: 0.6 });
const TONGUE = new THREE.MeshStandardMaterial({ color: '#ff6f8b', roughness: 0.6 });

function mesh(g, m, shadows = true) {
  const o = new THREE.Mesh(g, m);
  o.castShadow = shadows;
  return o;
}

/** Ko'z: oq soqqa + qora qorachiq + yaltiroq nuqta. */
function makeEye(size) {
  const eye = new THREE.Group();
  const white = mesh(geo('eyeW', () => new THREE.SphereGeometry(1, 12, 10)), WHITE, false);
  white.scale.set(size, size * 1.15, size * 0.7);
  const pupil = mesh(geo('eyeP', () => new THREE.SphereGeometry(1, 10, 8)), BLACK, false);
  pupil.scale.set(size * 0.55, size * 0.65, size * 0.4);
  pupil.position.z = size * 0.45;
  const shine = mesh(geo('eyeS', () => new THREE.SphereGeometry(1, 6, 5)), WHITE, false);
  shine.scale.setScalar(size * 0.16);
  shine.position.set(size * 0.18, size * 0.25, size * 0.72);
  eye.add(white, pupil, shine);
  return eye;
}

/** Og'iz: ochilish darajasi scale.y bilan boshqariladi. */
function makeMouth(w) {
  const g = new THREE.Group();
  const m = mesh(geo('mouth', () => new THREE.SphereGeometry(1, 12, 8)), MOUTH, false);
  m.scale.set(w, w * 0.18, w * 0.35);
  const tongue = mesh(geo('tongue', () => new THREE.SphereGeometry(1, 8, 6)), TONGUE, false);
  tongue.scale.set(w * 0.55, w * 0.3, w * 0.2);
  tongue.position.set(0, -w * 0.25, w * 0.12);
  tongue.visible = false;
  g.add(m, tongue);
  g.userData = { m, tongue, w };
  return g;
}

/**
 * Personaj yaratish.
 * @returns {{root: THREE.Group, pivot: THREE.Group, setMouth(v:number):void, update(dt:number,time:number):void, meta:object, arms:THREE.Object3D[]}}
 */
export function createCharacter(id, { shadows = true } = {}) {
  const meta = getGeoMeta(id);
  const root = new THREE.Group();     // dunyo joylashuvi
  const pivot = new THREE.Group();    // chayqalish / yiqilish / sakrash (oyoq ostidan)
  root.add(pivot);
  const body = new THREE.Group();     // asosiy tana
  pivot.add(body);
  const face = new THREE.Group();     // ko'zlar + og'iz
  const main = mat(meta.color);
  const accent = mat(meta.accent);

  let faceY = 1.05, faceZ = 0.47, eyeSize = 0.13, eyeGap = 0.2, mouthW = 0.13, mouthY = -0.2;
  const arms = [];

  const addArms = (y, x, m = main) => {
    for (const s of [-1, 1]) {
      const armPivot = new THREE.Group();
      armPivot.position.set(s * x, y, 0);
      const arm = mesh(geo('arm', () => new THREE.CapsuleGeometry(0.075, 0.28, 3, 6)), m, shadows);
      arm.position.y = -0.17;
      armPivot.add(arm);
      armPivot.rotation.z = s * 0.35;
      armPivot.userData.side = s;
      body.add(armPivot);
      arms.push(armPivot);
    }
  };
  const addFeet = (x = 0.2, m = main) => {
    for (const s of [-1, 1]) {
      const f = mesh(geo('foot', () => new THREE.SphereGeometry(1, 8, 6)), m, shadows);
      f.scale.set(0.15, 0.09, 0.2);
      f.position.set(s * x, 0.08, 0.06);
      body.add(f);
    }
  };

  switch (meta.id) {
    case 'cat': {
      const b = mesh(geo('bean', () => new THREE.CapsuleGeometry(0.48, 0.45, 4, 9)), main, shadows);
      b.position.y = 0.88;
      body.add(b);
      const belly = mesh(geo('belly', () => new THREE.SphereGeometry(1, 9, 7)), accent, false);
      belly.scale.set(0.32, 0.3, 0.15);
      belly.position.set(0, 0.62, 0.38);
      body.add(belly);
      for (const s of [-1, 1]) {
        const ear = mesh(geo('catEar', () => new THREE.ConeGeometry(0.17, 0.32, 4)), main, shadows);
        ear.position.set(s * 0.28, 1.55, 0);
        ear.rotation.z = -s * 0.35;
        body.add(ear);
        const inner = mesh(geo('catEarIn', () => new THREE.ConeGeometry(0.09, 0.2, 4)), accent, false);
        inner.position.set(s * 0.28, 1.53, 0.07);
        inner.rotation.z = -s * 0.35;
        body.add(inner);
        // mo'ylov
        const wh = mesh(geo('whisk', () => new THREE.BoxGeometry(0.26, 0.012, 0.012)), BLACK, false);
        wh.position.set(s * 0.33, faceY - 0.1, 0.42);
        wh.rotation.z = s * 0.12;
        body.add(wh);
      }
      const tail = mesh(geo('tail', () => new THREE.CapsuleGeometry(0.06, 0.5, 3, 6)), main, shadows);
      tail.position.set(0.3, 0.55, -0.42);
      tail.rotation.set(-0.6, 0, -0.6);
      body.add(tail);
      addArms(0.85, 0.5);
      addFeet();
      break;
    }
    case 'robot': {
      const torso = mesh(geo('rTorso', () => new THREE.BoxGeometry(0.8, 0.62, 0.6)), main, shadows);
      torso.position.y = 0.55;
      body.add(torso);
      const panel = mesh(geo('rPanel', () => new THREE.BoxGeometry(0.4, 0.22, 0.04)), accent, false);
      panel.position.set(0, 0.58, 0.31);
      body.add(panel);
      const headB = mesh(geo('rHead', () => new THREE.BoxGeometry(0.86, 0.62, 0.7)), main, shadows);
      headB.position.y = 1.18;
      body.add(headB);
      const screen = mesh(geo('rScreen', () => new THREE.BoxGeometry(0.7, 0.46, 0.04)), mat('#16243d'), false);
      screen.position.set(0, 1.18, 0.35);
      body.add(screen);
      const ant = mesh(geo('rAnt', () => new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5)), BLACK, false);
      ant.position.y = 1.62;
      body.add(ant);
      const ball = mesh(geo('rBall', () => new THREE.IcosahedronGeometry(0.08, 0)),
        new THREE.MeshStandardMaterial({ color: '#ff4f6d', emissive: '#ff2040', emissiveIntensity: 0.8 }), false);
      ball.position.y = 1.8;
      body.add(ball);
      for (const s of [-1, 1]) {
        const leg = mesh(geo('rLeg', () => new THREE.BoxGeometry(0.16, 0.26, 0.2)), accent, shadows);
        leg.position.set(s * 0.2, 0.13, 0);
        body.add(leg);
        const bolt = mesh(geo('rBolt', () => new THREE.CylinderGeometry(0.06, 0.06, 0.08, 6)), accent, false);
        bolt.rotation.z = Math.PI / 2;
        bolt.position.set(s * 0.46, 1.18, 0);
        body.add(bolt);
      }
      faceY = 1.2; faceZ = 0.38; eyeSize = 0.11; eyeGap = 0.18; mouthY = -0.14; mouthW = 0.14;
      addArms(0.8, 0.47, accent);
      break;
    }
    case 'frog': {
      const b = mesh(geo('frogB', () => new THREE.SphereGeometry(1, 10, 8)), main, shadows);
      b.scale.set(0.62, 0.52, 0.52);
      b.position.y = 0.62;
      body.add(b);
      const belly = mesh(geo('belly', () => new THREE.SphereGeometry(1, 9, 7)), accent, false);
      belly.scale.set(0.42, 0.32, 0.2);
      belly.position.set(0, 0.5, 0.36);
      body.add(belly);
      for (const s of [-1, 1]) {
        const bump = mesh(geo('frogBump', () => new THREE.SphereGeometry(1, 9, 7)), main, shadows);
        bump.scale.setScalar(0.22);
        bump.position.set(s * 0.26, 1.08, 0.12);
        body.add(bump);
        const cheek = mesh(geo('cheek', () => new THREE.SphereGeometry(1, 6, 5)), mat('#ff8fa3'), false);
        cheek.scale.set(0.08, 0.05, 0.03);
        cheek.position.set(s * 0.38, 0.75, 0.42);
        body.add(cheek);
      }
      faceY = 1.1; faceZ = 0.3; eyeSize = 0.14; eyeGap = 0.26; mouthY = -0.32; mouthW = 0.22;
      addArms(0.6, 0.55);
      addFeet(0.3);
      break;
    }
    case 'chick': {
      const b = mesh(geo('egg', () => new THREE.SphereGeometry(1, 10, 9)), main, shadows);
      b.scale.set(0.55, 0.68, 0.52);
      b.position.y = 0.72;
      body.add(b);
      const beak = mesh(geo('beak', () => new THREE.ConeGeometry(0.09, 0.2, 5)), accent, false);
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.98, 0.55);
      body.add(beak);
      for (let i = 0; i < 3; i++) {
        const tuft = mesh(geo('tuft', () => new THREE.ConeGeometry(0.05, 0.2, 4)), main, false);
        tuft.position.set((i - 1) * 0.07, 1.45, 0);
        tuft.rotation.z = (i - 1) * 0.5;
        body.add(tuft);
      }
      faceY = 1.1; faceZ = 0.45; eyeSize = 0.11; eyeGap = 0.17; mouthY = -0.27; mouthW = 0.1;
      addArms(0.85, 0.52);
      addFeet(0.18, accent);
      break;
    }
    case 'ghost': {
      const top = mesh(geo('ghostTop', () => new THREE.SphereGeometry(0.52, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2)), main, shadows);
      top.position.y = 1.05;
      body.add(top);
      const skirt = mesh(geo('ghostSkirt', () => new THREE.CylinderGeometry(0.52, 0.58, 0.75, 10, 1, true)), main, shadows);
      skirt.position.y = 0.68;
      body.add(skirt);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const w = mesh(geo('ghostWave', () => new THREE.ConeGeometry(0.13, 0.22, 5)), main, false);
        w.rotation.x = Math.PI;
        w.position.set(Math.sin(a) * 0.48, 0.22, Math.cos(a) * 0.48);
        body.add(w);
      }
      main.emissive = new THREE.Color(meta.color);
      main.emissiveIntensity = 0.18;
      faceY = 1.12; faceZ = 0.5; eyeSize = 0.13;
      addArms(0.9, 0.55);
      body.position.y = 0.1;
      break;
    }
    case 'bear':
    default: {
      const b = mesh(geo('bearB', () => new THREE.SphereGeometry(1, 10, 8)), main, shadows);
      b.scale.set(0.5, 0.42, 0.45);
      b.position.y = 0.48;
      body.add(b);
      const head = mesh(geo('bearH', () => new THREE.SphereGeometry(1, 10, 8)), main, shadows);
      head.scale.set(0.45, 0.42, 0.42);
      head.position.y = 1.08;
      body.add(head);
      const snout = mesh(geo('snout', () => new THREE.SphereGeometry(1, 8, 6)), accent, false);
      snout.scale.set(0.2, 0.15, 0.12);
      snout.position.set(0, 0.97, 0.37);
      body.add(snout);
      const nose = mesh(geo('nose', () => new THREE.SphereGeometry(1, 6, 5)), BLACK, false);
      nose.scale.set(0.06, 0.04, 0.04);
      nose.position.set(0, 1.03, 0.48);
      body.add(nose);
      for (const s of [-1, 1]) {
        const ear = mesh(geo('bearEar', () => new THREE.SphereGeometry(1, 8, 6)), main, shadows);
        ear.scale.set(0.14, 0.14, 0.08);
        ear.position.set(s * 0.32, 1.42, 0);
        body.add(ear);
      }
      faceY = 1.17; faceZ = 0.36; eyeSize = 0.1; eyeGap = 0.17; mouthY = -0.27; mouthW = 0.1;
      addArms(0.65, 0.48);
      addFeet();
      break;
    }
  }

  const eyes = [];
  for (const s of [-1, 1]) {
    const e = makeEye(eyeSize);
    e.position.set(s * eyeGap, 0, 0);
    face.add(e);
    eyes.push(e);
  }
  const mouth = makeMouth(mouthW);
  mouth.position.set(0, mouthY, 0.02);
  face.add(mouth);
  face.position.set(0, faceY, faceZ);
  body.add(face);

  // ---------- ichki holat ----------
  let mouthOpen = 0, mouthTarget = 0;
  let blinkTimer = 1 + Math.random() * 3;
  let blinkT = 0;

  function setMouth(v) { mouthTarget = Math.max(0, Math.min(1, v)); }

  function update(dt) {
    // og'iz silliq ochiladi-yopiladi
    mouthOpen += (mouthTarget - mouthOpen) * Math.min(1, dt * 18);
    const { m, tongue, w } = mouth.userData;
    m.scale.y = w * (0.14 + mouthOpen * 0.95);
    m.scale.x = w * (1 - mouthOpen * 0.15);
    tongue.visible = mouthOpen > 0.35;
    // ko'z qisish
    blinkTimer -= dt;
    if (blinkTimer <= 0) { blinkT = 0.16; blinkTimer = 2 + Math.random() * 4; }
    if (blinkT > 0) blinkT -= dt;
    const s = blinkT > 0 ? 0.12 : 1;
    for (const e of eyes) e.scale.y += (s - e.scale.y) * Math.min(1, dt * 30);
  }

  function dispose() {
    root.traverse((o) => {
      if (o.material && o.material !== WHITE && o.material !== BLACK && o.material !== MOUTH && o.material !== TONGUE) o.material.dispose();
    });
  }

  return { root, pivot, body, face, arms, meta, setMouth, update, dispose };
}
