// =============================================================
//  VRM personajlar uchun kod orqali animatsiyalar.
//  Modellarda tayyor animatsiya yo'q — har kadrda normallashtirilgan suyaklar
//  (vrm.humanoid.getNormalizedBoneNode) burchaklari hisoblanadi.
//
//  Koordinatalar (VRM 1.0 normallashtirilgan rig: personaj +Z ga qaragan, T-poza = 0).
//  VRM 0.x modellarda rig 180° burilgan — Animator x va z burchaklarini o'zi teskari qiladi.
//    • rotation.x > 0  — oldinga egilish (bosh/tana), oyoq/qo'l esa orqaga ketadi
//    • chap qo'l (+X) : z < 0 — pastga, z > 0 — tepaga;  o'ng qo'l (−X): aksincha
//    • tizza/tirsak   : lowerLeg.x > 0 — tizza bukiladi
//  Euler tartibi 'XYZ': avval z (qo'lni tushirish), keyin x (oldinga/orqaga silkitish).
//
//  Holatlar: idle, listen, walk, cheer, jump, nod, fall, shame, clap, win.
//  Holat almashganda joriy pozadan yangisiga BLEND_SECONDS davomida silliq o'tiladi.
// =============================================================
import * as THREE from 'three';

export const BLEND_SECONDS = 0.3;

const BONES = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);

// ---------------- yordamchi pozalar ----------------
/** Bo'sh poza: { bones: {nom: [x,y,z]}, hips: [dx,dy,dz] } */
const pose = () => ({ bones: {}, hips: [0, 0, 0] });

function add(p, bone, x = 0, y = 0, z = 0) {
  const b = p.bones[bone] || (p.bones[bone] = [0, 0, 0]);
  b[0] += x; b[1] += y; b[2] += z;
  return p;
}

/** Qo'l: chap uchun berilgan burchaklar, o'ng uchun ko'zgu (y va z teskari). */
function arm(p, side, { up = 0, x = 0, elbow = 0, elbowZ = 0, hand = 0 }) {
  const s = side === 'left' ? 1 : -1;
  // up: 0 — T-poza, −1.22 — tabiiy pastda, +1.2 — tepada
  add(p, `${side}UpperArm`, x, 0, s * up);
  add(p, `${side}LowerArm`, 0, -s * elbow, s * elbowZ);
  add(p, `${side}Hand`, 0, 0, s * hand);
}

/** Tabiiy turish: qo'llar pastda (T-pozada emas), tirsaklar biroz bukilgan. */
function rest(p) {
  arm(p, 'left', { up: -1.32, x: 0.04, elbow: 0.22, hand: -0.08 });
  arm(p, 'right', { up: -1.32, x: 0.04, elbow: 0.22, hand: -0.08 });
  return p;
}

/** Nafas olish + yengil chayqalish (barcha "turgan" holatlar uchun asos). */
function breathe(p, t, amount = 1) {
  const b = Math.sin((t * TAU) / 3.6);          // nafas ~3.6 s
  const sway = Math.sin(t * 0.75);              // tana chayqalishi
  add(p, 'upperChest', -0.018 * b * amount, 0, 0);
  add(p, 'chest', -0.012 * b * amount, 0, 0);
  add(p, 'leftShoulder', 0, 0, 0.035 * b * amount);
  add(p, 'rightShoulder', 0, 0, -0.035 * b * amount);
  add(p, 'leftUpperArm', 0, 0, -0.03 * b * amount);  // qo'l yelka bilan birga ko'tarilmasin
  add(p, 'rightUpperArm', 0, 0, 0.03 * b * amount);
  add(p, 'hips', 0, 0.02 * Math.sin(t * 0.5), 0.022 * sway * amount);
  add(p, 'spine', 0, 0, -0.018 * sway * amount);
  add(p, 'neck', 0, 0, -0.01 * sway);
  add(p, 'head', 0.02 * Math.sin(t * 0.43), 0.06 * Math.sin(t * 0.31), 0.02 * Math.sin(t * 0.57));
  p.hips[0] += 0.012 * sway * amount;
  p.hips[1] += 0.004 * b * amount;
  return p;
}

// ---------------- holatlar ----------------
// Har biri: (t — holat boshidan soniya, prm — parametrlar, ctx — model o'lchamlari) => poza
const STATES = {
  /** Kutish: nafas, chayqalish, qo'llar pastda. */
  idle(t) {
    return breathe(rest(pose()), t);
  },

  /** Asl ovozni tinglash: bosh mikrofon tomonga burilib, ozgina qiyshayadi. */
  listen(t, prm) {
    const p = breathe(rest(pose()), t, 0.7);
    const yaw = clamp(prm.yaw || 0, -1.15, 1.15);
    const tilt = 0.17 + 0.04 * Math.sin(t * 1.3);
    add(p, 'chest', 0.03, yaw * 0.22, 0);
    add(p, 'neck', 0.04, yaw * 0.3, -Math.sign(yaw || 1) * 0.05);
    add(p, 'head', 0.07, yaw * 0.45, (yaw >= 0 ? -1 : 1) * tilt);
    return p;
  },

  /**
   * Mikrofon oldida: mikrofon tomondagi (chap) qo'l uni ushlagandek ko'tarilgan,
   * lekin stoykaga tegmaydi; bosh ozgina mikrofonga burilgan.
   */
  sing(t, prm) {
    const p = breathe(rest(pose()), t, 0.6);
    p.bones.leftUpperArm = [0, 0, 0];
    p.bones.leftLowerArm = [0, 0, 0];
    p.bones.leftHand = [0, 0, 0];
    const sway = Math.sin(t * 2.2) * 0.04;
    arm(p, 'left', { up: (prm.up ?? -0.95) + sway, x: prm.fwd ?? -0.75, elbow: prm.elbow ?? 1.45, hand: 0.15 });
    add(p, 'head', 0.03, 0.1, 0.03 * Math.sin(t * 1.7));
    add(p, 'spine', 0.02, 0.04, 0);
    return p;
  },

  /** Yurish: oyoq va qo'llar navbat bilan, tana yengil tebranadi. */
  walk(t, prm) {
    const p = pose();
    const ph = t * (prm.cadence || 9);   // rad/s — bir to'liq qadam sikli ≈ 0.7 s
    const s = Math.sin(ph), c = Math.cos(ph);
    const stride = 0.55;
    add(p, 'leftUpperLeg', -s * stride, 0, 0);
    add(p, 'rightUpperLeg', s * stride, 0, 0);
    // oyoq oldinga ketayotganda tizza bukiladi
    add(p, 'leftLowerLeg', 0.12 + 0.75 * Math.max(0, c), 0, 0);
    add(p, 'rightLowerLeg', 0.12 + 0.75 * Math.max(0, -c), 0, 0);
    add(p, 'leftFoot', -0.15 * Math.max(0, c) + 0.1 * s, 0, 0);
    add(p, 'rightFoot', -0.15 * Math.max(0, -c) - 0.1 * s, 0, 0);
    // qo'llar oyoqlarga teskari
    arm(p, 'left', { up: -1.25, x: s * 0.45, elbow: 0.3 + 0.15 * Math.max(0, -s) });
    arm(p, 'right', { up: -1.25, x: -s * 0.45, elbow: 0.3 + 0.15 * Math.max(0, s) });
    // tana: tebranish, bel burilishi
    add(p, 'hips', 0, s * 0.12, c * 0.03);
    add(p, 'spine', 0.04, -s * 0.09, 0);
    add(p, 'chest', 0, -s * 0.04, -c * 0.02);
    add(p, 'head', -0.03, s * 0.03, 0);
    p.hips[1] += 0.035 * Math.abs(c) - 0.03;
    return p;
  },

  /** Havoda: ikki qo'l tepada, oyoqlar yig'ilgan (sahnaga sakrab chiqish). */
  cheer(t) {
    const p = pose();
    const w = Math.sin(t * 9) * 0.12;
    arm(p, 'left', { up: 1.15 + w, elbow: 0.2 });
    arm(p, 'right', { up: 1.15 - w, elbow: 0.2 });
    add(p, 'leftUpperLeg', -0.35, 0, 0);
    add(p, 'rightUpperLeg', -0.2, 0, 0);
    add(p, 'leftLowerLeg', 0.8, 0, 0);
    add(p, 'rightLowerLeg', 0.6, 0, 0);
    add(p, 'spine', -0.08, 0, 0);
    add(p, 'head', -0.1, 0, 0);
    return p;
  },

  /**
   * Sakrash (yuqori ball): ikki qo'l tepada. Sikl = prm.air (havoda) + prm.ground (qo'nish).
   * Personajning o'zi (root) Actor'da ko'tariladi — bu yerda faqat tana harakati.
   */
  jump(t, prm, ctx) {
    const air = prm.air || 0.55, ground = prm.ground || 0.35;
    const u = t % (air + ground);
    const p = pose();
    let crouch = 0, tuck = 0;
    if (u < air) tuck = Math.sin((Math.PI * u) / air);
    else crouch = Math.sin((Math.PI * (u - air)) / ground);
    const wave = Math.sin(t * 14) * 0.1;
    arm(p, 'left', { up: 1.05 + 0.2 * tuck + wave, elbow: 0.15 + 0.25 * crouch });
    arm(p, 'right', { up: 1.05 + 0.2 * tuck - wave, elbow: 0.15 + 0.25 * crouch });
    const thigh = -0.25 * tuck - 0.85 * crouch;
    const knee = 0.55 * tuck + 1.45 * crouch;
    for (const side of ['left', 'right']) {
      add(p, `${side}UpperLeg`, thigh, 0, 0);
      add(p, `${side}LowerLeg`, knee, 0, 0);
      add(p, `${side}Foot`, -(thigh + knee) * crouch, 0, 0);
    }
    add(p, 'spine', 0.2 * crouch - 0.08 * tuck, 0, 0);
    add(p, 'head', -0.15 * tuck, 0, 0);
    p.hips[1] -= ctx.hipsY * 0.26 * crouch;
    return p;
  },

  /** Bosh irg'ash (o'rtacha ball): "ha" ishorasi va o'ng qo'l bilan qo'l silkitish. */
  nod(t) {
    const p = breathe(rest(pose()), t, 0.5);
    p.bones.rightUpperArm = [0, 0, 0];
    p.bones.rightLowerArm = [0, 0, 0];
    p.bones.rightHand = [0, 0, 0];
    const k = smooth(clamp(t / 0.35, 0, 1));
    arm(p, 'right', { up: -0.15 * k - 1.22 * (1 - k), x: -0.25 * k, elbowZ: (1.35 + Math.sin(t * 11) * 0.38) * k, elbow: 0.25 });
    const nod = Math.max(0, Math.sin(t * 8.5)) * 0.24 * (t < 1.6 ? 1 : Math.max(0, 1 - (t - 1.6) * 3));
    add(p, 'neck', nod * 0.35, 0, 0);
    add(p, 'head', nod * 0.65 + 0.04, 0, 0.08);
    add(p, 'spine', 0, 0, 0.03);
    return p;
  },

  /**
   * Yiqilish (past ball): orqaga o'tirib qoladi, 1.5 s o'tirib, keyin turadi.
   * 0..0.55 s — tushish, 0.55..2.05 — o'tirish (bosh aylanib), 2.05..2.65 — turish.
   */
  fall(t, prm, ctx) {
    const down = 0.55, sit = 1.5, up = 0.6;
    let s;
    if (t < down) s = bounceOut(t / down);
    else if (t < down + sit) s = 1;
    else s = 1 - smooth(clamp((t - down - sit) / up, 0, 1));
    const p = breathe(rest(pose()), t, 1 - s);
    // o'tirgan poza
    add(p, 'hips', -0.25 * s, 0, 0);
    for (const side of ['left', 'right']) {
      const spread = side === 'left' ? 1 : -1;
      add(p, `${side}UpperLeg`, -1.2 * s, 0, spread * 0.12 * s);
      add(p, `${side}LowerLeg`, 0.25 * s, 0, 0);
      add(p, `${side}Foot`, -0.2 * s, 0, 0);
      // qo'llar orqada — yerga tayanadi
      add(p, `${side}UpperArm`, 0.75 * s, 0, spread * 0.1 * s);
      add(p, `${side}LowerArm`, 0, spread * 0.2 * s, 0);
      add(p, `${side}Hand`, 0, 0, spread * 0.5 * s);
    }
    add(p, 'spine', -0.08 * s, 0, 0);
    add(p, 'chest', -0.05 * s, 0, 0);
    const dizzy = t > down && t < down + sit ? 1 : 0;
    add(p, 'head', 0.22 * s, Math.sin(t * 5) * 0.12 * dizzy, Math.sin(t * 6.3) * 0.16 * dizzy);
    p.hips[1] -= (ctx.hipsY - ctx.sitHeight) * s;
    p.hips[2] -= 0.12 * s;
    return p;
  },

  /**
   * Izza (past ball / pakostlik): uyalgandek — ikki qo'l bilan yuzini yopadi (prm.variant='face')
   * yoki boshini ushlaydi ('head'); bosh egilgan, yelkalar "yig'idan" silkinadi.
   * prm.hitAt — so'nggi zarba vaqti (holat vaqtida): tegishda tana orqaga siltanadi.
   */
  shame(t, prm) {
    const p = breathe(rest(pose()), t, 0.4);
    const k = smooth(clamp(t / 0.35, 0, 1));
    for (const b of ['leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand']) {
      p.bones[b] = p.bones[b].map((v) => v * (1 - k));
    }
    const sob = Math.sin(t * 13) * 0.035 * k;
    const face = prm.variant !== 'head';
    for (const side of ['left', 'right']) {
      if (face) arm(p, side, { up: -0.95 * k + sob, x: -1.05 * k, elbow: 2.25 * k, hand: 0.35 * k });
      else arm(p, side, { up: 0.55 * k + sob, x: -0.55 * k, elbow: 2.45 * k, hand: 0.2 * k });
    }
    add(p, 'leftShoulder', 0, 0, 0.06 * k + sob);
    add(p, 'rightShoulder', 0, 0, -0.06 * k - sob);
    const since = prm.hitAt !== undefined ? t - prm.hitAt : 99;
    const hit = since >= 0 && since < 0.3 ? Math.sin((since / 0.3) * Math.PI) : 0;
    add(p, 'spine', (0.14 - 0.12 * hit) * k, 0, 0);
    add(p, 'chest', (0.08 - 0.1 * hit) * k, 0, 0);
    add(p, 'neck', 0.12 * k, 0, 0);
    add(p, 'head', (face ? 0.32 : 0.38) * k - 0.25 * hit, Math.sin(t * 2.1) * 0.12 * k, Math.sin(t * 1.7) * 0.06);
    // tizzalar ozgina bukilgan (qisilib turadi)
    for (const side of ['left', 'right']) {
      add(p, `${side}UpperLeg`, -0.12 * k, 0, 0);
      add(p, `${side}LowerLeg`, 0.22 * k, 0, 0);
      add(p, `${side}Foot`, -0.1 * k, 0, 0);
    }
    p.hips[1] -= 0.03 * k;
    return p;
  },

  /** Qarsak: qo'llar ko'krak oldida, kaftlar ritm bilan uriladi; tana ozgina chayqaladi. */
  clap(t, prm) {
    const p = breathe(rest(pose()), t, 0.5);
    const k = smooth(clamp(t / 0.4, 0, 1));
    for (const b of ['leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand']) {
      p.bones[b] = p.bones[b].map((v) => v * (1 - k));
    }
    const rate = prm.rate || 2.6;                         // qarsak/s
    const c = Math.pow(Math.abs(Math.sin(t * Math.PI * rate + (prm.phase || 0))), 0.6); // 1 — ochiq, 0 — urildi
    for (const side of ['left', 'right']) {
      const s = side === 'left' ? 1 : -1;
      arm(p, side, { up: -0.85 * k, elbow: 1.4 * k, elbowZ: 0.3 * k });
      // yelka oldinga buriladi (vertikal o'q atrofida); qarsakda qo'llar ochilib-yopiladi
      add(p, `${side}UpperArm`, 0, -s * (1.1 - 0.45 * c) * k, 0);
    }
    const sw = Math.sin(t * 2.2 + (prm.phase || 0));
    add(p, 'hips', 0, sw * 0.05, sw * 0.03);
    add(p, 'spine', 0.04 * k, -sw * 0.04, 0);
    add(p, 'head', 0.03 + 0.04 * (1 - c) * k, sw * 0.08, 0);
    return p;
  },

  /** G'olib: shohsupada qo'l silkitib raqs. */
  win(t) {
    const p = pose();
    const beat = t * TAU * 1.1;            // ~1.1 zarb/s
    const s = Math.sin(beat), c = Math.cos(beat);
    arm(p, 'left', { up: 1.0 + 0.35 * s, x: -0.15, elbowZ: 0.3 + 0.35 * Math.sin(beat * 2) });
    arm(p, 'right', { up: 1.0 - 0.35 * s, x: -0.15, elbowZ: 0.3 + 0.35 * Math.sin(beat * 2 + 1.5) });
    add(p, 'hips', 0, s * 0.12, s * 0.1);
    add(p, 'spine', 0, -s * 0.06, -s * 0.08);
    add(p, 'chest', 0, -s * 0.05, -s * 0.05);
    add(p, 'head', 0.05 * Math.abs(c), s * 0.12, s * 0.12);
    const bounce = Math.abs(Math.sin(beat));
    for (const side of ['left', 'right']) {
      add(p, `${side}UpperLeg`, -0.25 * bounce, 0, 0);
      add(p, `${side}LowerLeg`, 0.5 * bounce, 0, 0);
      add(p, `${side}Foot`, -0.25 * bounce, 0, 0);
    }
    p.hips[0] += 0.05 * s;
    p.hips[1] -= 0.05 * bounce;
    return p;
  },
};

function bounceOut(t) {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

/** Yiqilish animatsiyasining to'liq uzunligi (soniya). */
export const FALL_SECONDS = 0.55 + 1.5 + 0.6;
/** Bosh irg'ash uzunligi. */
export const NOD_SECONDS = 2.0;

// ---------------- animator ----------------
const _e = new THREE.Euler();
const _v = new THREE.Vector3();

export class Animator {
  /**
   * @param {import('@pixiv/three-vrm').VRMHumanoid} humanoid
   * @param {{vrm0?: boolean}} opts  vrm0 — VRM 0.x model (x/z burchaklar teskari)
   */
  constructor(humanoid, { vrm0 = false } = {}) {
    this.flip = vrm0 ? -1 : 1;
    this.nodes = {};
    for (const name of BONES) {
      const n = humanoid.getNormalizedBoneNode(name);
      if (n) this.nodes[name] = n;
    }
    // upperChest bo'lmasa — uning harakati chest'ga qo'shiladi
    this.hasUpperChest = !!this.nodes.upperChest;
    const hips = this.nodes.hips;
    this.hipsRest = hips ? hips.position.clone() : new THREE.Vector3();
    // model o'lchamlari: o'tirganda son (hips) poldan qancha balandda qoladi
    const hipsY = Math.max(0.3, this.hipsRest.y || 0.85);
    this.ctx = { hipsY, sitHeight: hipsY * 0.15 };

    this.state = 'idle';
    this.params = {};
    this.t = Math.random() * 10; // har personaj o'z fazasida nafas oladi
    this.blend = 1;
    this.from = {};
    this.fromHips = new THREE.Vector3();
    for (const name of Object.keys(this.nodes)) this.from[name] = new THREE.Quaternion();
    this.targets = {};
    for (const name of Object.keys(this.nodes)) this.targets[name] = new THREE.Quaternion();
  }

  /** Holatni almashtirish. Bir xil holat qayta berilsa — faqat parametrlar yangilanadi. */
  play(state, params = {}, { restart = false } = {}) {
    if (!STATES[state]) state = 'idle';
    if (state === this.state && !restart) { Object.assign(this.params, params); return; }
    for (const [name, n] of Object.entries(this.nodes)) this.from[name].copy(n.quaternion);
    if (this.nodes.hips) this.fromHips.copy(this.nodes.hips.position);
    this.state = state;
    this.params = { ...params };
    this.t = state === 'idle' || state === 'listen' ? Math.random() * 10 : 0;
    this.blend = 0;
  }

  update(dt) {
    this.t += dt;
    const p = STATES[this.state](this.t, this.params, this.ctx);
    if (!this.hasUpperChest && p.bones.upperChest) {
      const [x, y, z] = p.bones.upperChest;
      add(p, 'chest', x, y, z);
    }
    if (this.blend < 1) this.blend = Math.min(1, this.blend + dt / BLEND_SECONDS);
    const k = smooth(this.blend);
    for (const [name, node] of Object.entries(this.nodes)) {
      const r = p.bones[name];
      const target = this.targets[name];
      if (r) target.setFromEuler(_e.set(r[0] * this.flip, r[1], r[2] * this.flip, 'XYZ'));
      else target.identity();
      if (k < 1) node.quaternion.slerpQuaternions(this.from[name], target, k);
      else node.quaternion.copy(target);
    }
    const hips = this.nodes.hips;
    if (hips) {
      _v.set(this.hipsRest.x + p.hips[0] * this.flip, this.hipsRest.y + p.hips[1], this.hipsRest.z + p.hips[2] * this.flip);
      if (k < 1) hips.position.lerpVectors(this.fromHips, _v, k);
      else hips.position.copy(_v);
    }
  }
}
