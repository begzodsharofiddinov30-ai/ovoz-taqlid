// =============================================================
//  Actor — sahnadagi o'yinchi personaji + 3D ism yorlig'i + animatsiyalar.
//  Har bir animatsiya Promise qaytaradi; yangi harakat eskisini bekor qiladi.
// =============================================================
import * as THREE from 'three';
import { createCharacter } from '../common/characters.js';
import { tween, cancelGroup, Ease, lerp } from './tween.js';

function makeLabel(text, color, dim = false) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 512, 128);
  x.font = '900 64px "Nunito", system-ui, sans-serif';
  const w = Math.min(480, x.measureText(text).width + 70);
  x.beginPath();
  x.roundRect(256 - w / 2, 14, w, 100, 50);
  x.fillStyle = dim ? '#555566' : color;
  x.fill();
  x.lineWidth = 6;
  x.strokeStyle = 'rgba(255,255,255,0.85)';
  x.stroke();
  x.fillStyle = '#ffffff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.shadowColor = 'rgba(0,0,0,0.35)';
  x.shadowBlur = 6;
  x.fillText(text, 256, 68, 440);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class Actor {
  constructor(scene, player) {
    this.id = player.id;
    this.name = player.name;
    this.connected = player.connected !== false;
    this.char = createCharacter(player.character);
    this.root = this.char.root;
    this.pivot = this.char.pivot;
    this.phase = Math.random() * 10;
    this.anim = 'idle';     // idle | walk | custom
    this.armsUp = 0;
    this.bob = 0;
    this.home = new THREE.Vector3();

    // ism yorlig'i: personaj ostida, polga yotqizilgan va kameraga qiyalangan
    this.labelMat = new THREE.MeshBasicMaterial({ map: makeLabel(player.name, this.char.meta.color), transparent: true, depthWrite: false, toneMapped: false });
    this.label = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.4), this.labelMat);
    this.label.rotation.x = -0.95;
    this.label.position.set(0, 0.06, 0.78);
    this.label.renderOrder = 2;
    this.root.add(this.label);

    scene.add(this.root);
    this.scene = scene;
  }

  setConnected(connected) {
    if (connected === this.connected) return;
    this.connected = connected;
    this.labelMat.map.dispose();
    this.labelMat.map = makeLabel(connected ? this.name : `${this.name} (uzildi)`, this.char.meta.color, !connected);
    this.labelMat.needsUpdate = true;
  }

  // ---------------- har kadrda ----------------
  update(dt, t) {
    this.char.update(dt);
    const body = this.char.body;
    if (this.anim === 'idle') {
      // yengil chayqalish
      this.pivot.rotation.z = Math.sin(t * 1.7 + this.phase) * 0.06;
      body.position.y = Math.abs(Math.sin(t * 1.7 + this.phase)) * 0.035;
    } else if (this.anim === 'walk') {
      this.pivot.rotation.z = Math.sin(t * 12 + this.phase) * 0.1;
      body.position.y = Math.abs(Math.sin(t * 12 + this.phase)) * 0.14;
    }
    // qo'llar
    for (const arm of this.char.arms) {
      const s = arm.userData.side;
      const swing = this.anim === 'walk' ? Math.sin(t * 12 + this.phase + (s > 0 ? Math.PI : 0)) * 0.5 : Math.sin(t * 1.7 + this.phase) * 0.08;
      arm.rotation.z = s * lerp(0.35, 2.6, this.armsUp);
      arm.rotation.x = swing * (1 - this.armsUp);
    }
    if (!this.connected) this.pivot.rotation.z = 0.25;
  }

  stop() { cancelGroup(this); }

  /** Yangi harakat boshlash: eskisi bekor qilinadi. Token qaytaradi. */
  begin(anim = 'custom') {
    this.stop();
    this.anim = anim;
    return (this.actionId = (this.actionId || 0) + 1);
  }

  /** Harakat hali amaldami (boshqa harakat uni to'xtatmaganmi)? */
  live(id) { return id === this.actionId; }

  tw(id, opts) {
    if (!this.live(id)) return Promise.resolve(false);
    return tween({ ...opts, group: this }).then((ok) => ok && this.live(id));
  }

  // ---------------- animatsiyalar ----------------
  /** Sahnaga sakrab chiqish (sahnaning oldidan, pastdan). */
  async enter(target) {
    const id = this.begin();
    const start = new THREE.Vector3(target.x * 0.6, -2.2, 6.5);
    this.root.position.copy(start);
    this.root.rotation.y = Math.PI;
    this.home.copy(target);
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
    await this.squash(id);
    if (this.live(id)) this.anim = 'idle';
  }

  /** Qo'nish paytida yassilanib-cho'zilish. */
  async squash(id, amount = 0.25) {
    const p = this.pivot;
    await this.tw(id, {
      duration: 0.35, ease: Ease.linear,
      onUpdate: (t) => {
        const k = Math.sin(Math.PI * t) * amount * (1 - t);
        p.scale.set(1 + k, 1 - k, 1 + k);
      },
    });
    p.scale.set(1, 1, 1);
  }

  /** Nuqtaga yurib borish. */
  async walkTo(target, speed = 2.6, faceAfter = 0) {
    const id = this.begin('walk');
    return this._walk(id, target, speed, faceAfter);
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
      this.root.rotation.y = faceAfter;
      this.anim = 'idle';
      return true;
    }
    this.anim = 'walk';
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    const fromRot = this.root.rotation.y;
    if (!(await this.tw(id, { duration: 0.18, onUpdate: (t) => { this.root.rotation.y = lerpAngle(fromRot, heading, t); } }))) return false;
    const ok = await this.tw(id, {
      duration: Math.max(0.35, dist / speed), ease: Ease.inOutQuad,
      onUpdate: (t) => {
        this.root.position.x = lerp(from.x, to.x, t);
        this.root.position.z = lerp(from.z, to.z, t);
        this.root.position.y = lerp(from.y, to.y, t);
      },
    });
    if (!ok) return false;
    const r0 = this.root.rotation.y;
    if (!(await this.tw(id, { duration: 0.25, onUpdate: (t) => { this.root.rotation.y = lerpAngle(r0, faceAfter, t); } }))) return false;
    this.anim = 'idle';
    return true;
  }

  goHome() { return this.walkTo(this.home); }

  /** Yuqori ball: bir necha marta sakrash, qo'llar yuqorida. */
  async celebrate(jumps = 3) {
    const id = this.begin();
    const y0 = this.root.position.y;
    for (let i = 0; i < jumps; i++) {
      const ok = await this.tw(id, {
        duration: 0.55, ease: Ease.linear,
        onUpdate: (t) => {
          this.root.position.y = y0 + Math.sin(Math.PI * t) * 1.1;
          this.root.rotation.y = i === 1 ? t * Math.PI * 2 : 0;
          this.armsUp = Math.min(1, this.armsUp + 0.2);
        },
      });
      if (!ok) return;
      await this.squash(id, 0.18);
    }
    await this.tw(id, { duration: 0.3, onUpdate: (t) => { this.armsUp = 1 - t; } });
    if (!this.live(id)) return;
    this.root.position.y = y0;
    this.armsUp = 0;
    this.anim = 'idle';
  }

  /** O'rtacha ball: bosh irg'ash. */
  async nod(times = 3) {
    const id = this.begin();
    this.pivot.rotation.z = 0;
    const ok = await this.tw(id, {
      duration: 0.42 * times, ease: Ease.linear,
      onUpdate: (t) => {
        this.pivot.rotation.x = Math.sin(t * Math.PI * 2 * times) * 0.22 * (Math.sin(Math.PI * t) + 0.3);
      },
    });
    this.pivot.rotation.x = 0;
    if (ok) this.anim = 'idle';
  }

  /** Past ball: orqaga yiqilish, keyin turish. */
  async fall() {
    const id = this.begin();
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
    if (ok) { p.rotation.x = 0; this.armsUp = 0; this.anim = 'idle'; }
  }

  /** Shohsupaga chiqish: oldiga yurib, sakrab ustiga chiqadi. */
  async climbPodium(spot) {
    const id = this.begin('walk');
    const before = spot.clone();
    before.y = 0;
    before.z += 1.5;
    if (!(await this._walk(id, before))) return;
    this.anim = 'custom';
    const from = this.root.position.clone();
    const ok = await this.tw(id, {
      duration: 0.7, ease: Ease.linear,
      onUpdate: (t) => {
        this.root.position.x = lerp(from.x, spot.x, t);
        this.root.position.z = lerp(from.z, spot.z, t);
        this.root.position.y = lerp(from.y, spot.y, t) + Math.sin(Math.PI * t) * 1.2;
      },
    });
    if (!ok) return;
    await this.squash(id);
    if (this.live(id)) this.anim = 'idle';
  }

  /** Sahnadan sakrab chiqib ketish va o'chirilish. */
  async leave() {
    const id = this.begin();
    const from = this.root.position.clone();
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
    this.stop();
    this.scene.remove(this.root);
    this.labelMat.map.dispose();
    this.labelMat.dispose();
    this.label.geometry.dispose();
    this.char.dispose();
  }
}

function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
