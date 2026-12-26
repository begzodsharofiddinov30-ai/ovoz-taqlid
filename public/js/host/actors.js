// =============================================================
//  Actor — sahnadagi o'yinchi personaji + 3D ism yorlig'i + animatsiyalar.
//  Asosiy ko'rinish — VRM anime model (vrmAvatar.js + animations.js).
//  Model hali yuklanmagan yoki yuklanmagan bo'lsa — geometrik zaxira personaj
//  (characters.js); model tayyor bo'lishi bilan almashtiriladi.
//  Har bir harakat Promise qaytaradi; yangi harakat eskisini bekor qiladi.
// =============================================================
import * as THREE from 'three';
import { createCharacter } from '../common/characters.js';
import { getCharacterMeta } from '../common/characterMeta.js';
import { tween, cancelGroup, Ease, lerp } from './tween.js';
import { loadCharacter, getLoaded } from './vrmLoader.js';
import { VrmAvatar } from './vrmAvatar.js';
import { FALL_SECONDS, NOD_SECONDS } from './animations.js';
import { PODIUM } from './stage.js';
import { GLOW } from './decor.js';

/** 🛡 qalqon belgisi teksturasi (bitta, hamma personaj uchun umumiy). */
let shieldTex = null;
function getShieldTexture() {
  if (shieldTex) return shieldTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2);
  x.fillStyle = 'rgba(11,8,32,0.85)'; x.fill();
  x.lineWidth = 7; x.strokeStyle = '#3de0ff'; x.stroke();
  x.font = '72px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('🛡', 64, 70);
  shieldTex = new THREE.CanvasTexture(c);
  shieldTex.colorSpace = THREE.SRGBColorSpace;
  return shieldTex;
}

function makeLabel(text, color, dim = false) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 512, 128);
  x.font = '900 70px "Nunito", system-ui, sans-serif';
  const w = Math.min(500, x.measureText(text).width + 64);
  x.beginPath();
  x.roundRect(256 - w / 2, 10, w, 108, 30);
  x.fillStyle = 'rgba(11,8,32,0.92)';
  x.fill();
  x.lineWidth = 8;
  x.strokeStyle = dim ? '#666677' : color;
  x.stroke();
  x.fillStyle = dim ? '#9999aa' : '#ffffff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(text, 256, 66, 460);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class Actor {
  /** @param {{lookTarget?: THREE.Object3D}} opts */
  constructor(scene, player, opts = {}) {
    this.id = player.id;
    this.name = player.name;
    this.connected = player.connected !== false;
    this.meta = getCharacterMeta(player.character);
    this.lookTarget = opts.lookTarget || null;
    this.root = new THREE.Group();   // dunyo joylashuvi va burilishi
    this.pivot = new THREE.Group();  // chayqalish / yiqilish (geometrik) — oyoq ostidan
    this.root.add(this.pivot);
    this.phase = Math.random() * 10;
    this.anim = 'idle';     // idle | walk | custom
    this.armsUp = 0;
    this.home = new THREE.Vector3();
    this.avatar = null;     // VrmAvatar
    this.geo = null;        // geometrik zaxira personaj
    this.disposed = false;
    this.listenYaw = null;

    this.restState = 'idle'; // tinch turgandagi holat: idle yoki mikrofon oldida 'sing'
    this.shake = 0;          // zarbadan silkinish (0..1, so'nadi)
    this.shieldSprite = null;
    this.active = false;     // navbat shu o'yinchidami (podium halqasi pulsatsiya qiladi)
    this.buildPodium(player.name);

    scene.add(this.root, this.podium);
    this.scene = scene;

    const ready = getLoaded(this.meta.id);
    if (ready) this.attachVrm(ready);
    else {
      this.attachGeo(); // model kelguncha (yoki yuklanmasa) — geometrik personaj
      loadCharacter(this.meta.id).then((e) => { if (!this.disposed) this.attachVrm(e); }).catch(() => {});
    }
  }

  // ---------------- podium ----------------
  /** Dumaloq podium: o'yinchi rangidagi neon halqa va old tomonida ism yorlig'i. */
  buildPodium(name) {
    const g = new THREE.Group();
    const r = PODIUM.radius;
    this.podiumBody = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r * 1.04, 1, 40),
      new THREE.MeshStandardMaterial({ color: '#1a1540', roughness: 0.3, metalness: 0.45 }),
    );
    this.podiumBody.position.y = 0.5;
    this.podiumBody.receiveShadow = true;
    this.podiumTop = new THREE.Mesh(new THREE.CircleGeometry(r * 0.98, 40), new THREE.MeshStandardMaterial({ color: '#241d55', roughness: 0.4, metalness: 0.3 }));
    this.podiumTop.rotation.x = -Math.PI / 2;
    this.podiumTop.receiveShadow = true;
    this.ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.meta.color).multiplyScalar(1.5 * GLOW), toneMapped: false });
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(r * 1.01, 0.022, 8, 64), this.ringMat);
    this.ring.rotation.x = Math.PI / 2;
    this.ringLow = new THREE.Mesh(new THREE.TorusGeometry(r * 1.045, 0.012, 6, 64), this.ringMat);
    this.ringLow.rotation.x = Math.PI / 2;
    this.ringLow.position.y = 0.025;
    // ism yorlig'i: podiumning old yuzida — personaj oyog'i oldida, har doim to'liq ko'rinadi
    this.labelMat = new THREE.MeshBasicMaterial({ map: makeLabel(name, this.meta.color), transparent: true, depthWrite: false, toneMapped: false, color: new THREE.Color(0.95, 0.95, 0.95) });
    this.label = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.21), this.labelMat);
    this.label.renderOrder = 3;
    g.add(this.podiumBody, this.podiumTop, this.ring, this.ringLow, this.label);
    this.podium = g;
    this.setPodiumHeight(PODIUM.height);
  }

  setPodiumHeight(h) {
    this.podiumH = h;
    this.podiumBody.scale.y = h;
    this.podiumBody.position.y = h / 2;
    this.podiumTop.position.y = h + 0.002;
    this.ring.position.y = h;
    // yorliq — old yuzda, yuqori qirra ostida (baland shohsupada ham ko'rinadi)
    this.label.position.set(0, Math.max(0.105, h - 0.11), PODIUM.radius + 0.035);
    this.label.rotation.x = -0.12;
  }

  /** Uy (podium) joyi: podium ham shu yerga ko'chadi. */
  setHome(v) {
    this.home.copy(v);
    // birinchi marta — podium darhol joyiga qo'yiladi; keyin faqat personaj bilan birga suriladi
    if (!this.podiumPlaced) { this.podium.position.set(v.x, 0, v.z); this.podiumPlaced = true; }
  }

  /** Podium uy joyidan siljib qolganmi? */
  get podiumOffHome() {
    const p = this.podium.position;
    return Math.hypot(p.x - this.home.x, p.z - this.home.z) > 0.01 || Math.abs(this.podiumH - PODIUM.height) > 0.01;
  }

  /** Kutish holatida bo'lsa va podium joyidan siljigan bo'lsa — birga yangi joyga suriladi. */
  settleHome(duration = 0.7) {
    if (this.anim !== 'idle' || this.podiumBusy || this.holdPodium || !this.podiumOffHome) return false;
    const r = this.root.position, pp = this.podium.position;
    if (Math.hypot(r.x - pp.x, r.z - pp.z) < 0.08) {
      this.ridePodium(this.home, PODIUM.height, duration); // podiumda turibdi — birga suriladi
    } else if (Math.hypot(r.x - this.home.x, r.z - this.home.z) < 0.08) {
      pp.set(this.home.x, 0, this.home.z); // (kam holat) personaj allaqachon yangi joyda
      this.setPodiumHeight(PODIUM.height);
    } else return false;
    return true;
  }

  /** Navbat shu o'yinchida — halqa pulsatsiya qiladi. */
  setActive(on) { this.active = !!on; }

  /** Ball kartasi qancha balandlikda tursin (personaj bo'yi + zaxira). */
  get cardHeight() { return (this.avatar ? this.avatar.height : 1.85) + 0.52; }

  /** Og'iz balandligi (mikrofonni moslash uchun). */
  get mouthHeight() { return (this.avatar ? this.avatar.height : 1.7) * 0.89; }

  /**
   * Podium personaj bilan birga yangi joyga suriladi va balandligi o'zgaradi
   * (o'yin oxirida shohsupa hosil qiladi).
   */
  async ridePodium(pos, height, duration = 1.4) {
    const id = this.begin();
    this.podiumBusy = true;
    // uydan boshqa joy/balandlik (o'yin oxiridagi shohsupa) — avtomatik qaytarilmaydi
    this.holdPodium = Math.hypot(pos.x - this.home.x, pos.z - this.home.z) > 0.01 || Math.abs(height - PODIUM.height) > 0.01;
    const from = this.podium.position.clone();
    const fromH = this.podiumH;
    const to = new THREE.Vector3(pos.x, 0, pos.z);
    // personaj podiumda bo'lmasa — avval ustiga qo'yiladi
    this.root.position.set(from.x, fromH, from.z);
    this.pose('idle');
    const r0 = this.root.rotation.y;
    const ok = await this.tw(id, {
      duration, ease: Ease.inOutCubic,
      onUpdate: (t) => {
        this.podium.position.lerpVectors(from, to, t);
        this.setPodiumHeight(lerp(fromH, height, t));
        this.root.position.set(this.podium.position.x, this.podiumH, this.podium.position.z);
        this.root.rotation.y = lerpAngle(r0, 0, Math.min(1, t * 2));
      },
    });
    this.podiumBusy = false;
    if (ok) this.toIdle(id);
    return ok;
  }

  /** Podiumni yarim aylanadagi joyiga va oddiy balandligiga qaytarish. */
  returnPodium(duration = 1.0) {
    if (!this.podiumOffHome) return this.goHome();
    return this.ridePodium(this.home, PODIUM.height, duration);
  }

  // ---------------- ko'rinish ----------------
  attachGeo() {
    this.geo = createCharacter(this.meta.fallback);
    this.pivot.add(this.geo.root);
  }

  attachVrm(entry) {
    // model boshqa personajda qolgan bo'lsa (u chiqib ketayotgan bo'lishi mumkin) — o'zimizga olamiz
    const prev = entry.object.userData.owner;
    if (prev && prev !== this && prev.avatar) prev.releaseVrm();
    if (this.geo) {
      this.pivot.remove(this.geo.root);
      this.geo.dispose();
      this.geo = null;
    }
    this.avatar = new VrmAvatar(entry, this);
    this.avatar.height = entry.height || 1.7;
    this.placeShield();
    this.avatar.lookAt(this.lookTarget);
    this.pivot.add(entry.object);
    this.avatar.play(this.anim === 'walk' ? 'walk' : 'idle');
  }

  /** Model boshqa personajga o'tdi — bu yerda geometrik zaxira qoladi. */
  releaseVrm() {
    if (!this.avatar) return;
    this.avatar.detach();
    this.avatar = null;
    if (!this.disposed) this.attachGeo();
  }

  /** VRM holatini o'rnatish (geometrik personajda e'tiborsiz). */
  pose(state, params, opts) { if (this.avatar) this.avatar.play(state, params, opts); }

  setConnected(connected) {
    if (connected === this.connected) return;
    this.connected = connected;
    this.labelMat.map.dispose();
    this.labelMat.map = makeLabel(connected ? this.name : `${this.name} (uzildi)`, this.meta.color, !connected);
    this.labelMat.needsUpdate = true;
  }

  /** Ovoz kuchi 0..1 — og'iz harakati. */
  setMouth(v) {
    if (this.avatar) this.avatar.setMouth(v);
    else if (this.geo) this.geo.setMouth(v);
  }

  /** Yuz ifodasi (faqat VRM): happy | relaxed | sad | neutral. */
  setEmotion(name, seconds = 2) { if (this.avatar) this.avatar.setEmotion(name, seconds); }

  /** 🛡 qalqon belgisi — bosh tepasida, biroz yon tomonda (ball kartasini to'smaydi). */
  setShield(on) {
    if (!on) {
      if (this.shieldSprite) { this.root.remove(this.shieldSprite); this.shieldSprite.material.dispose(); this.shieldSprite = null; }
      return;
    }
    if (this.shieldSprite) return;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getShieldTexture(), depthWrite: false, transparent: true }));
    sp.scale.setScalar(0.24);
    sp.renderOrder = 30;
    this.shieldSprite = sp;
    this.root.add(sp);
    this.placeShield();
  }

  placeShield() {
    if (!this.shieldSprite) return;
    const h = this.avatar ? this.avatar.height : 1.7;
    this.shieldSprite.position.set(0.32, h + 0.08, 0);
  }

  /** Narsa tegdi: tana siltanadi va ozgina silkinadi. */
  hit() {
    this.shake = 1;
    if (this.avatar && this.avatar.state === 'shame') this.avatar.play('shame', { hitAt: this.avatar.animator.t });
  }

  // ---------------- har kadrda ----------------
  update(dt, t) {
    this.settleHome(0.8); // joy o'zgargan bo'lsa (o'yinchi qo'shildi/chiqdi) — podium bilan birga suriladi
    // podium halqasi: navbatdagi o'yinchida pulsatsiya
    const pulse = this.active ? 0.5 + 0.5 * Math.sin(t * 7) : 0;
    this.ringMat.color.set(this.meta.color).multiplyScalar(((this.connected ? 1.35 : 0.35) + pulse * 1.6) * GLOW);
    this.ring.scale.setScalar(1 + pulse * 0.05);
    // zarbadan silkinish (pivot — oyoq ostidan)
    if (this.shake > 0.001) {
      this.shake *= Math.max(0, 1 - dt * 5);
      this.pivot.position.x = Math.sin(t * 55) * 0.03 * this.shake;
      this.pivot.position.z = -0.03 * this.shake;
    } else if (this.pivot.position.x || this.pivot.position.z) {
      this.pivot.position.x = 0; this.pivot.position.z = 0;
    }
    if (this.shieldSprite) this.shieldSprite.position.y += Math.sin(t * 2.4) * 0.0006;
    if (this.avatar) {
      this.avatar.update(dt);
      this.pivot.rotation.z += ((this.connected ? 0 : 0.2) - this.pivot.rotation.z) * Math.min(1, dt * 5);
      return;
    }
    if (!this.geo) return;
    this.geo.update(dt);
    const body = this.geo.body;
    const gp = this.geo.pivot;
    if (this.anim === 'idle') {
      // yengil chayqalish
      gp.rotation.z = Math.sin(t * 1.7 + this.phase) * 0.06;
      body.position.y = Math.abs(Math.sin(t * 1.7 + this.phase)) * 0.035;
    } else if (this.anim === 'walk') {
      gp.rotation.z = Math.sin(t * 12 + this.phase) * 0.1;
      body.position.y = Math.abs(Math.sin(t * 12 + this.phase)) * 0.14;
    }
    // qo'llar
    for (const arm of this.geo.arms) {
      const s = arm.userData.side;
      const swing = this.anim === 'walk' ? Math.sin(t * 12 + this.phase + (s > 0 ? Math.PI : 0)) * 0.5 : Math.sin(t * 1.7 + this.phase) * 0.08;
      arm.rotation.z = s * lerp(0.35, 2.6, this.armsUp);
      arm.rotation.x = swing * (1 - this.armsUp);
    }
    if (!this.connected) gp.rotation.z = 0.25;
  }

  stop() { cancelGroup(this); }

  /** Yangi harakat boshlash: eskisi bekor qilinadi. Token qaytaradi. */
  begin(anim = 'custom') {
    this.stop();
    this.anim = anim;
    this.listenYaw = null;
    if (anim === 'walk') this.restState = 'idle';
    return (this.actionId = (this.actionId || 0) + 1);
  }

  /** Harakat hali amaldami (boshqa harakat uni to'xtatmaganmi)? */
  live(id) { return id === this.actionId; }

  tw(id, opts) {
    if (!this.live(id)) return Promise.resolve(false);
    return tween({ ...opts, group: this }).then((ok) => ok && this.live(id));
  }

  /** Harakat tugadi — kutish holatiga. */
  toIdle(id) {
    if (id !== undefined && !this.live(id)) return;
    this.anim = 'idle';
    this.pose(this.restState);
  }

  // ---------------- animatsiyalar ----------------
  /** Sahnaga sakrab chiqish (sahnaning oldidan, pastdan). */
  async enter(target) {
    const id = this.begin();
    this.home.copy(target);
    this.podium.position.set(target.x, 0, target.z);
    this.podiumPlaced = true;
    // podium poldan "o'sib" chiqadi
    const pod = this.podium;
    pod.scale.set(0.01, 0.01, 0.01);
    tween({ duration: 0.6, ease: Ease.outBack, onUpdate: (t) => pod.scale.setScalar(Math.max(0.01, t)) });
    const start = new THREE.Vector3(target.x * 0.6, -2.2, 6.5);
    this.root.position.copy(start);
    this.root.rotation.y = Math.PI;
    this.home.copy(target);
    this.pose('cheer');
    const ok = await this.tw(id, {
      duration: 1.0, ease: Ease.linear,
      onUpdate: (t) => {
        this.root.position.x = lerp(start.x, target.x, t);
        this.root.position.z = lerp(start.z, target.z, t);
        this.root.position.y = lerp(start.y, target.y, t) + Math.sin(Math.PI * t) * 3.2;
        this.root.rotation.y = lerp(Math.PI * 3, 0, Ease.outCubic(t));
        this.armsUp = Math.sin(Math.PI * t);
      },
    });
    if (!ok) return;
    this.armsUp = 0;
    this.pose('jump', { air: 0.01, ground: 0.4 }, { restart: true }); // qo'nish: cho'kib turadi
    await this.squash(id);
    this.toIdle(id);
    if (this.live(id)) this.settleHome(); // kirish paytida joy o'zgargan bo'lsa
  }

  /** Qo'nish paytida yassilanib-cho'zilish (geometrik personaj; VRM tizzasini bukadi). */
  async squash(id, amount = 0.25) {
    const p = this.pivot;
    const vrm = !!this.avatar;
    await this.tw(id, {
      duration: 0.35, ease: Ease.linear,
      onUpdate: (t) => {
        if (vrm) return;
        const k = Math.sin(Math.PI * t) * amount * (1 - t);
        p.scale.set(1 + k, 1 - k, 1 + k);
      },
    });
    p.scale.set(1, 1, 1);
  }

  /** Nuqtaga yurib borish; oxirida faceAfter tomonga (0 — kameraga) qaraydi. */
  /** rest: yetib borgach qaysi holatda tursin ('sing' — mikrofon oldida). */
  async walkTo(target, speed = 2.6, faceAfter = 0, { rest = 'idle' } = {}) {
    const id = this.begin('walk');
    const ok = await this._walk(id, target, speed, faceAfter);
    if (ok && this.live(id)) { this.restState = rest; this.toIdle(id); }
    return ok;
  }

  /**
   * Mikrofon oldidan bir qadam orqaga (reaksiya animatsiyalari stoykaga tegmasin).
   * Faqat mikrofon oldida turganda ishlaydi.
   */
  async stepBack(id, dist = 0.6) {
    if (this.restState !== 'sing') return true;
    this.restState = 'idle';
    const from = this.root.position.clone();
    this.pose('walk', { cadence: -10 });
    const ok = await this.tw(id, {
      duration: 0.45, ease: Ease.outQuad,
      onUpdate: (t) => { this.root.position.z = from.z - dist * t; },
    });
    if (ok) this.pose('idle');
    return ok;
  }

  async _walk(id, target, speed = 2.6, faceAfter = 0) {
    const from = this.root.position.clone();
    const to = target.clone();
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    this.pivot.rotation.x = 0;
    this.pivot.scale.set(1, 1, 1);
    this.armsUp = 0;
    if (dist < 0.05 && Math.abs(to.y - from.y) < 0.05) {
      this.root.position.copy(to);
      const r0 = this.root.rotation.y;
      if (Math.abs(angleDiff(r0, faceAfter)) > 0.05) {
        if (!(await this.tw(id, { duration: 0.3, onUpdate: (t) => { this.root.rotation.y = lerpAngle(r0, faceAfter, t); } }))) return false;
      }
      this.toIdle(id);
      return true;
    }
    this.anim = 'walk';
    this.pose('walk', { cadence: 6 + speed * 1.2 });
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    const fromRot = this.root.rotation.y;
    if (!(await this.tw(id, { duration: 0.2, onUpdate: (t) => { this.root.rotation.y = lerpAngle(fromRot, heading, t); } }))) return false;
    const ok = await this.tw(id, {
      duration: Math.max(0.35, dist / speed), ease: Ease.inOutQuad,
      onUpdate: (t) => {
        this.root.position.x = lerp(from.x, to.x, t);
        this.root.position.z = lerp(from.z, to.z, t);
        this.root.position.y = lerp(from.y, to.y, t);
      },
    });
    if (!ok) return false;
    this.toIdle(id);
    this.anim = 'walk'; // burilish tugaguncha boshqa harakat kutib tursin
    const r0 = this.root.rotation.y;
    if (!(await this.tw(id, { duration: 0.35, onUpdate: (t) => { this.root.rotation.y = lerpAngle(r0, faceAfter, t); } }))) return false;
    this.toIdle(id);
    return true;
  }

  goHome() { return this.walkTo(this.home); }

  /** Asl ovozni tinglash: bosh mikrofon tomonga buriladi (faqat turgan personaj). */
  listen(point) {
    if (!this.avatar || this.anim !== 'idle') return;
    const dx = point.x - this.root.position.x;
    const dz = point.z - this.root.position.z;
    const yaw = angleDiff(this.root.rotation.y, Math.atan2(dx, dz));
    this.listenYaw = yaw;
    this.pose('listen', { yaw });
  }

  stopListen() {
    if (this.listenYaw === null) return;
    this.listenYaw = null;
    if (this.anim === 'idle') this.pose('idle');
  }

  /** Yuqori ball: bir necha marta sakrash, ikki qo'l tepada. */
  async celebrate(jumps = 3) {
    const id = this.begin();
    if (!(await this.stepBack(id))) return;
    const y0 = this.root.position.y;
    const air = 0.55, ground = 0.35;
    this.pose('jump', { air, ground }, { restart: true });
    for (let i = 0; i < jumps; i++) {
      const ok = await this.tw(id, {
        duration: air, ease: Ease.linear,
        onUpdate: (t) => {
          this.root.position.y = y0 + Math.sin(Math.PI * t) * 1.0;
          this.root.rotation.y = i === 1 ? t * Math.PI * 2 : 0;
          this.armsUp = Math.min(1, this.armsUp + 0.2);
        },
      });
      if (!ok) return;
      this.root.position.y = y0;
      await this.squash(id, 0.18); // ground = 0.35 s
    }
    if (!this.live(id)) return;
    this.toIdle(id);
    await this.tw(id, { duration: 0.3, onUpdate: (t) => { this.armsUp = 1 - t; } });
    if (!this.live(id)) return;
    this.root.position.y = y0;
    this.armsUp = 0;
  }

  /** O'rtacha ball: bosh irg'ash va qo'l silkitish. */
  async nod(times = 3) {
    const id = this.begin();
    if (!(await this.stepBack(id))) return;
    if (this.avatar) {
      this.pose('nod', {}, { restart: true });
      if (await this.tw(id, { duration: NOD_SECONDS, onUpdate: () => {} })) this.toIdle(id);
      return;
    }
    const gp = this.geo.pivot;
    gp.rotation.z = 0;
    const ok = await this.tw(id, {
      duration: 0.42 * times, ease: Ease.linear,
      onUpdate: (t) => {
        gp.rotation.x = Math.sin(t * Math.PI * 2 * times) * 0.22 * (Math.sin(Math.PI * t) + 0.3);
      },
    });
    gp.rotation.x = 0;
    if (ok) this.toIdle(id);
  }

  /** Past ball: orqaga o'tirib qoladi (VRM) yoki yiqiladi (geometrik), 1.5 s dan keyin turadi. */
  async fall() {
    const id = this.begin();
    if (!(await this.stepBack(id))) return;
    if (this.avatar) {
      this.pose('fall', {}, { restart: true });
      if (await this.tw(id, { duration: FALL_SECONDS, onUpdate: () => {} })) this.toIdle(id);
      return;
    }
    const p = this.pivot;
    p.rotation.z = 0;
    if (!(await this.tw(id, { duration: 0.25, onUpdate: (t) => { p.rotation.x = 0.15 * t; this.armsUp = t * 0.6; } }))) return;
    if (!(await this.tw(id, {
      duration: 0.7, ease: Ease.outBounce,
      onUpdate: (t) => { p.rotation.x = lerp(0.15, -Math.PI / 2 + 0.08, t); },
    }))) return;
    if (!(await this.tw(id, { duration: 0.9, onUpdate: () => {} }))) return;
    const ok = await this.tw(id, {
      duration: 0.6, ease: Ease.outBack,
      onUpdate: (t) => { p.rotation.x = lerp(-Math.PI / 2 + 0.08, 0, t); this.armsUp = (1 - t) * 0.6; },
    });
    if (ok) { p.rotation.x = 0; this.armsUp = 0; this.toIdle(id); }
  }

  /**
   * IZZA: uyalgandek yuzini yopadi yoki boshini ushlaydi va ozgina orqaga chekinadi.
   * seconds davom etadi, keyin kutish holatiga qaytadi.
   */
  async shame(seconds = 3.5, variant = Math.random() < 0.5 ? 'face' : 'head') {
    const id = this.begin();
    if (!(await this.stepBack(id, 0.45))) return;
    if (this.avatar) {
      this.pose('shame', { variant }, { restart: true });
      if (await this.tw(id, { duration: seconds, onUpdate: () => {} })) this.toIdle(id);
      return;
    }
    // geometrik personaj: qo'llar tepada, egilgan holda titraydi
    const p = this.pivot;
    const ok = await this.tw(id, {
      duration: seconds, ease: Ease.linear,
      onUpdate: (t) => {
        const k = Math.min(1, t * seconds / 0.3) * Math.min(1, (1 - t) * seconds / 0.3);
        p.rotation.x = 0.25 * k;
        this.armsUp = 0.75 * k;
        p.rotation.z = Math.sin(t * seconds * 14) * 0.04 * k;
      },
    });
    p.rotation.x = 0; p.rotation.z = 0; this.armsUp = 0;
    if (ok) this.toIdle(id);
  }

  /** G'olib: shohsupada qo'l silkitib raqs (geometrik personaj — sakraydi). */
  async dance(seconds = 6) {
    if (!this.avatar) return this.celebrate(2);
    const id = this.begin();
    this.pose('win', {}, { restart: true });
    if (await this.tw(id, { duration: seconds, onUpdate: () => {} })) this.toIdle(id);
  }

  /** Qarsak chalish (shohsupada, g'olibga). Geometrik personaj — kichik sakrashlar. */
  async clap(seconds = 6) {
    if (!this.avatar) return this.celebrate(1);
    const id = this.begin();
    this.pose('clap', { rate: 2.3 + Math.random() * 0.6, phase: Math.random() * 3 }, { restart: true });
    if (await this.tw(id, { duration: seconds, onUpdate: () => {} })) this.toIdle(id);
  }

  /** Raqs/qarsakni to'xtatib, tinch holatga qaytish. */
  calm() {
    if (this.anim === 'idle') return;
    const id = this.begin();
    this.toIdle(id);
  }

  /** Sahnadan sakrab chiqib ketish va o'chirilish. */
  async leave() {
    const id = this.begin();
    const from = this.root.position.clone();
    this.pose('cheer');
    const pod = this.podium;
    tween({ duration: 0.5, ease: Ease.inQuad, onUpdate: (t) => pod.scale.setScalar(Math.max(0.01, 1 - t)) });
    await this.tw(id, {
      duration: 0.8, ease: Ease.linear,
      onUpdate: (t) => {
        this.root.position.y = from.y + Math.sin(Math.PI * t) * 2 - t * 3;
        this.root.position.z = from.z + t * 6;
        this.root.scale.setScalar(Math.max(0.01, 1 - t * 0.5));
      },
    });
    this.dispose();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    if (this.avatar) { this.avatar.detach(); this.avatar = null; }
    if (this.geo) { this.geo.dispose(); this.geo = null; }
    this.scene.remove(this.root);
    this.scene.remove(this.podium);
    this.labelMat.map.dispose();
    this.labelMat.dispose();
    this.label.geometry.dispose();
  }
}

function angleDiff(a, b) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerpAngle(a, b, t) {
  return a + angleDiff(a, b) * t;
}
