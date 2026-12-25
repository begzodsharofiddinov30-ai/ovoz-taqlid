// =============================================================
//  VrmAvatar — sahnadagi bitta VRM personaj: animatsiya (animations.js),
//  yuz ifodalari, avtomatik ko'z qisish va ovozga mos og'iz harakati.
//  VRM 0.x ifoda nomlari (three-vrm): aa, ih, ou, ee, oh, happy, sad, angry, relaxed, blink.
// =============================================================
import { Animator } from './animations.js';

const EMOTIONS = ['happy', 'sad', 'angry', 'relaxed'];
const MOUTH = ['aa', 'ih', 'ou', 'ee', 'oh'];

export class VrmAvatar {
  /** @param {{vrm: import('@pixiv/three-vrm').VRM, object: THREE.Object3D}} entry */
  constructor(entry, owner) {
    this.vrm = entry.vrm;
    this.object = entry.object;
    this.em = this.vrm.expressionManager;
    // bitta model bir vaqtda faqat bitta personajga tegishli
    this.object.userData.owner = owner;
    this.owner = owner;
    this.animator = new Animator(this.vrm.humanoid, { vrm0: this.vrm.meta && this.vrm.meta.metaVersion === '0' });
    this.object.position.set(0, 0, 0);
    this.object.rotation.set(0, 0, 0);
    this.vrm.springBoneManager?.reset();

    this.time = Math.random() * 10;
    // ko'z qisish
    this.blinkIn = 1 + Math.random() * 3;
    this.blinkT = -1;
    // og'iz
    this.mouthTarget = 0;
    this.mouth = 0;
    this.mouthAt = 0;
    // ifoda
    this.emotion = null;
    this.emotionLeft = 0;
    this.emotionW = {};
    for (const n of EMOTIONS) this.emotionW[n] = 0;
    this.resetExpressions();
  }

  get active() { return this.object.userData.owner === this.owner; }

  resetExpressions() {
    if (!this.em) return;
    for (const n of [...EMOTIONS, ...MOUTH, 'blink', 'neutral']) this.em.setValue(n, 0);
  }

  /** Ko'zlar kamerani kuzatadi (VRM lookAt). */
  lookAt(target) { if (this.vrm.lookAt) this.vrm.lookAt.target = target || null; }

  play(state, params, opts) { this.animator.play(state, params, opts); }
  get state() { return this.animator.state; }

  /** Ovoz kuchi 0..1 — og'iz shunga qarab ochiladi (silliqlashtirilgan). */
  setMouth(v) {
    this.mouthTarget = Math.max(0, Math.min(1, v || 0));
    this.mouthAt = this.time;
  }

  /** Yuz ifodasi: 'happy' | 'relaxed' | 'sad' | 'angry' | 'neutral'. seconds dan keyin neutral'ga qaytadi. */
  setEmotion(name, seconds = 2) {
    if (!name || name === 'neutral') { this.emotion = null; this.emotionLeft = 0; return; }
    this.emotion = EMOTIONS.includes(name) ? name : null;
    this.emotionLeft = seconds;
  }

  update(dt) {
    if (!this.active) return;
    this.time += dt;
    this.animator.update(dt);
    this.updateFace(dt);
    this.vrm.update(dt); // ifodalar, soch/kiyim fizikasi (spring bone), ko'z harakati
  }

  updateFace(dt) {
    const em = this.em;
    if (!em) return;
    const t = this.time;

    // --- ifoda (2 s turadi, keyin neutral) ---
    if (this.emotionLeft > 0) {
      this.emotionLeft -= dt;
      if (this.emotionLeft <= 0) this.emotion = null;
    }
    for (const n of EMOTIONS) {
      const target = this.emotion === n ? 1 : 0;
      this.emotionW[n] += (target - this.emotionW[n]) * Math.min(1, dt * 7);
      em.setValue(n, this.emotionW[n] < 0.002 ? 0 : this.emotionW[n]);
    }

    // --- og'iz: ovoz kuchi bo'yicha 'aa', ozgina 'oh'/'ih' aralashmasi ---
    if (t - this.mouthAt > 0.25) this.mouthTarget *= Math.max(0, 1 - dt * 10); // yangilanish kelmasa yopiladi
    const speed = this.mouthTarget > this.mouth ? 22 : 12; // tez ochiladi, sekinroq yopiladi
    this.mouth += (this.mouthTarget - this.mouth) * Math.min(1, dt * speed);
    const m = this.mouth < 0.01 ? 0 : this.mouth;
    const vary = 0.5 + 0.5 * Math.sin(t * 7.3);
    const vary2 = 0.5 + 0.5 * Math.sin(t * 11.7 + 1.3);
    const happyMouth = 1 - this.emotionW.happy * 0.5; // kulib turganda og'iz kamroq ochiladi
    em.setValue('aa', Math.min(1, m * (0.65 + 0.3 * (1 - vary)) * happyMouth));
    em.setValue('oh', Math.min(1, m * 0.35 * vary));
    em.setValue('ih', Math.min(1, m * 0.25 * vary2));

    // --- avtomatik ko'z qisish: har 2–5 soniyada ---
    let blink = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const d = 0.16;
      blink = Math.sin(Math.PI * Math.min(1, this.blinkT / d));
      if (this.blinkT >= d) { this.blinkT = -1; blink = 0; }
    } else {
      this.blinkIn -= dt;
      if (this.blinkIn <= 0) {
        this.blinkT = 0;
        this.blinkIn = 2 + Math.random() * 3;
        if (Math.random() < 0.15) this.blinkIn = 0.25; // ba'zan ikki marta
      }
    }
    // xursand/xafa ifodada ko'z o'zi qisilgan bo'ladi
    const eyesBusy = Math.max(this.emotionW.happy, this.emotionW.relaxed * 0.6);
    em.setValue('blink', blink * (1 - eyesBusy));
  }

  /** Modelni sahnadan olish (keshda qoladi, keyin boshqa o'yinchiga berilishi mumkin). */
  detach() {
    if (!this.active) return;
    this.resetExpressions();
    if (this.vrm.lookAt) this.vrm.lookAt.target = null;
    this.object.userData.owner = null;
    if (this.object.parent) this.object.parent.remove(this.object);
  }
}
