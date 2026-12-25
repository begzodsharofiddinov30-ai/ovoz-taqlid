// =============================================================
//  Stage — 3D konsert sahnasi: renderer, yorug'liklar, sahna, katta ekran,
//  mikrofon stoyka, projektor nuri, shohsupa va silliq kamera.
// =============================================================
import * as THREE from 'three';
import { tween, Ease } from './tween.js';
import { BigScreen } from './screen.js';

const MIC_POS = new THREE.Vector3(-0.62, 0, 1.95); // yon tomonda — og'iz ko'rinib tursin
const SPEAKER_POS = new THREE.Vector3(0, 0, 1.35); // navbatdagi personaj turadigan joy

// Kamera ko'rinishlari: pos — kamera joyi, look — qaraladigan nuqta
const SHOTS = {
  lobby:   { pos: [0, 3.9, 10.2], look: [0, 3.5, -1] },
  listen:  { pos: [0, 4.3, 8.4],  look: [0, 4.1, -3.6] },
  turn:    { pos: [0.6, 2.5, 6.6], look: [0, 2.3, 0] },
  closeup: { pos: [0.3, 2.0, 4.9], look: [0, 1.6, 1.2] },
  result:  { pos: [0, 2.8, 7.6],  look: [0, 2.6, 0] },
  wide:    { pos: [0, 4.2, 11.5], look: [0, 3.2, -1.5] },
  podium:  { pos: [0, 3.4, 9.4],  look: [0, 2.2, 0.8] },
};

/** Nur konuslari uchun: yuqorida yorqin, pastga qarab so'nadigan alpha tekstura. */
function fadeTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.6, '#555555');
  g.addColorStop(1, '#000000');
  x.fillStyle = g;
  x.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

export class Stage {
  constructor(container) {
    this.container = container;
    this.updaters = [];
    this.clock = new THREE.Clock();
    this.time = 0;

    // ---------- renderer ----------
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace; // VRM (MToon) teksturalari to'g'ri rangda
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b0618');
    this.scene.fog = new THREE.Fog('#0b0618', 18, 42);

    this.camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.1, 100);
    this.camPos = new THREE.Vector3(...SHOTS.lobby.pos);
    this.camLook = new THREE.Vector3(...SHOTS.lobby.look);
    this.camTargetPos = this.camPos.clone();
    this.camTargetLook = this.camLook.clone();
    this.camSpeed = 1.6;
    this.camera.position.copy(this.camPos);

    this.buildLights();
    this.buildStage();
    this.buildScreen();
    this.buildMic();
    this.buildSpotlight();
    this.buildPodium();
    this.buildBeams();

    this.resize();
    window.addEventListener('resize', () => this.resize());
    renderer.setAnimationLoop(() => this.frame());
  }

  // ---------------- qurilish ----------------
  buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#8a7dff', '#1a0d22', 0.9));
    s.add(new THREE.AmbientLight('#ffffff', 0.25));

    const key = new THREE.DirectionalLight('#ffffff', 1.6);
    key.position.set(4, 10, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -10;
    key.shadow.camera.right = 10;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -4;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 30;
    key.shadow.bias = -0.0015;
    s.add(key);

    // rangli yon chiroqlar (harakatlanadi)
    this.colorLights = [];
    const cols = ['#ff3fa4', '#3fb6ff', '#ffb43f'];
    cols.forEach((c, i) => {
      const l = new THREE.PointLight(c, 2.2, 14, 0);
      l.position.set((i - 1) * 7, 5, 3);
      s.add(l);
      this.colorLights.push(l);
    });
  }

  buildStage() {
    const s = this.scene;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.MeshStandardMaterial({ color: '#120a22', roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.7;
    s.add(floor);

    // sahna platformasi
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(20, 0.7, 9),
      new THREE.MeshStandardMaterial({ color: '#2a1840', roughness: 0.55, metalness: 0.1, flatShading: true }),
    );
    deck.position.set(0, -0.35, 0.5);
    deck.receiveShadow = true;
    s.add(deck);
    this.deck = deck;

    // sahna yuzasidagi taxtalar
    const boards = new THREE.Mesh(
      new THREE.PlaneGeometry(20, 9, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#3a2457', roughness: 0.45, metalness: 0.15 }),
    );
    boards.rotation.x = -Math.PI / 2;
    boards.position.set(0, 0.002, 0.5);
    boards.receiveShadow = true;
    s.add(boards);

    // old qirradagi LED chiziq
    this.ledMat = new THREE.MeshBasicMaterial({ color: '#ff3fa4' });
    const led = new THREE.Mesh(new THREE.BoxGeometry(20, 0.08, 0.08), this.ledMat);
    led.position.set(0, -0.05, 5.02);
    s.add(led);

    // orqa devor
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 16),
      new THREE.MeshStandardMaterial({ color: '#160c2a', roughness: 1 }),
    );
    wall.position.set(0, 6, -4.6);
    s.add(wall);

    // orqa devordagi vertikal yorug'lik chiziqlari
    const barMat = new THREE.MeshBasicMaterial({ color: '#7a3cff' });
    this.wallBars = [];
    for (let i = 0; i < 10; i++) {
      const side = i < 5 ? -1 : 1;
      const k = i % 5;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 7, 0.05), barMat.clone());
      bar.position.set(side * (6.2 + k * 0.85), 4, -4.5);
      s.add(bar);
      this.wallBars.push(bar);
    }

    // ferma (truss) va minoralar
    const trussMat = new THREE.MeshStandardMaterial({ color: '#4a4a5a', metalness: 0.7, roughness: 0.35, flatShading: true });
    const top = new THREE.Mesh(new THREE.BoxGeometry(19, 0.35, 0.35), trussMat);
    top.position.set(0, 8.4, -0.5);
    s.add(top);
    for (const x of [-9.3, 9.3]) {
      const tower = new THREE.Mesh(new THREE.BoxGeometry(0.35, 9.1, 0.35), trussMat);
      tower.position.set(x, 3.85, -0.5);
      s.add(tower);
    }
    // kolonkalar
    const spkMat = new THREE.MeshStandardMaterial({ color: '#17171f', roughness: 0.7, flatShading: true });
    const coneMat = new THREE.MeshStandardMaterial({ color: '#33333f', roughness: 0.4, metalness: 0.4 });
    for (const x of [-8.2, 8.2]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 1.1), spkMat);
      box.position.set(x, 1.2, 1.5);
      box.castShadow = true;
      s.add(box);
      for (const [y, r] of [[1.7, 0.32], [0.75, 0.45]]) {
        const cone = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.6, 0.12, 14), coneMat);
        cone.rotation.x = Math.PI / 2;
        cone.position.set(x, y, 2.06);
        s.add(cone);
      }
    }
  }

  buildScreen() {
    this.screen = new BigScreen();
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(9.8, 5.75, 0.3),
      new THREE.MeshStandardMaterial({ color: '#1c1c26', metalness: 0.6, roughness: 0.4 }),
    );
    frame.position.set(0, 4.35, -3.95);
    this.scene.add(frame);
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(9.4, 9.4 * (9 / 16)),
      new THREE.MeshBasicMaterial({ map: this.screen.texture, toneMapped: false }),
    );
    scr.position.set(0, 4.35, -3.79);
    this.scene.add(scr);
    this.screenMesh = scr;
    // ekran nuri sahnaga tushadi
    const glow = new THREE.PointLight('#8f6bff', 1.2, 9, 0);
    glow.position.set(0, 4, -2.5);
    this.scene.add(glow);
  }

  buildMic() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: '#b9bccb', metalness: 0.85, roughness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: '#202028', metalness: 0.5, roughness: 0.5 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.06, 14), dark);
    base.position.y = 0.03;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.35, 8), metal);
    pole.position.y = 0.7;
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 8), metal);
    boom.position.set(0, 1.42, -0.12);
    boom.rotation.x = -0.9;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), new THREE.MeshStandardMaterial({ color: '#6e7080', metalness: 0.9, roughness: 0.35, wireframe: false }));
    head.position.set(0, 1.55, -0.26);
    head.scale.set(1, 1.3, 1);
    const grille = new THREE.Mesh(new THREE.SphereGeometry(0.104, 8, 6), new THREE.MeshBasicMaterial({ color: '#2a2a33', wireframe: true }));
    grille.position.copy(head.position);
    grille.scale.copy(head.scale);
    for (const m of [base, pole, boom, head]) { m.castShadow = true; g.add(m); }
    g.add(grille);
    g.position.copy(MIC_POS);
    g.rotation.y = -0.85; // boom personaj tomonga qaragan
    this.scene.add(g);
    this.mic = g;
    this.micHead = head;
  }

  /** Mikrofonni yashirish/ko'rsatish (shohsupa paytida xalaqit bermasin). */
  setMicVisible(show) {
    const g = this.mic;
    const from = g.scale.y;
    const to = show ? 1 : 0.001;
    if (show) g.visible = true;
    tween({ duration: 0.5, group: 'mic', ease: show ? Ease.outBack : Ease.inQuad, onUpdate: (t) => g.scale.setScalar(from + (to - from) * t) })
      .then((ok) => { if (ok && !show) g.visible = false; });
  }

  buildSpotlight() {
    const from = new THREE.Vector3(0, 8.2, 4.2);
    const to = SPEAKER_POS.clone();
    const spot = new THREE.SpotLight('#fff3d6', 0, 0, 0.32, 0.45, 0);
    spot.position.copy(from);
    spot.target.position.copy(to);
    this.scene.add(spot, spot.target);
    this.spot = spot;

    // ko'rinadigan nur konusi
    const dir = to.clone().sub(from);
    const len = dir.length();
    const coneGeo = new THREE.ConeGeometry(Math.tan(0.32) * len, len, 28, 1, true);
    coneGeo.translate(0, -len / 2, 0);
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#fff1c4', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, alphaMap: fadeTexture(),
      depthWrite: false, side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(coneGeo, beamMat);
    beam.position.copy(from);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
    this.scene.add(beam);
    this.beam = beam;

    // poldagi yorug'lik doirasi
    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(1.3, 32),
      new THREE.MeshBasicMaterial({ color: '#fff1c4', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(to.x, 0.01, to.z);
    this.scene.add(pool);
    this.pool = pool;
    this.spotOn = 0;
  }

  setSpot(on) {
    const from = this.spotOn;
    const target = on ? 1 : 0;
    tween({
      duration: on ? 0.6 : 0.5,
      group: 'spot',
      onUpdate: (t) => {
        this.spotOn = from + (target - from) * t;
        this.spot.intensity = this.spotOn * 4; // VRM (MToon) yorqin teksturalari oqarib ketmasin
        this.beam.material.opacity = this.spotOn * 0.35;
        this.pool.material.opacity = this.spotOn * 0.22;
      },
    });
  }

  buildPodium() {
    const g = new THREE.Group();
    // [o'rin, x, balandlik]
    this.podiumDefs = [
      { rank: 1, x: 0, h: 1.3, color: '#ffd23d' },
      { rank: 2, x: -2.2, h: 0.9, color: '#d7dbe8' },
      { rank: 3, x: 2.2, h: 0.6, color: '#e09a5a' },
      { rank: 4, x: 4.4, h: 0.3, color: '#7d6aa8' },
    ];
    for (const d of this.podiumDefs) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(2, d.h, 1.6),
        new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.4, metalness: 0.2, flatShading: true }),
      );
      box.position.set(d.x, d.h / 2, 0);
      box.castShadow = true;
      box.receiveShadow = true;
      g.add(box);
      // old tomonidagi raqam
      const c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const x = c.getContext('2d');
      x.fillStyle = '#ffffff';
      x.font = '900 100px system-ui, sans-serif';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText(String(d.rank), 64, 70);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const size = Math.min(0.9, d.h * 0.9 + 0.1);
      const label = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
      label.position.set(d.x, Math.max(0.16, d.h / 2), 0.81);
      g.add(label);
    }
    g.position.set(-1.1, -2, 0.6); // 2-1-3-4 qatori markazda turishi uchun
    g.visible = false;
    this.scene.add(g);
    this.podium = g;
  }

  async showPodium(show) {
    const g = this.podium;
    const from = g.position.y;
    const to = show ? 0 : -2;
    if (show) g.visible = true;
    await tween({ duration: 1.2, ease: show ? Ease.outBack : Ease.inQuad, group: 'podium', onUpdate: (t) => { g.position.y = from + (to - from) * t; } });
    if (!show) g.visible = false;
  }

  /** O'rin bo'yicha shohsupa ustidagi nuqta (dunyo koordinatalarida). */
  podiumSpot(rank) {
    const d = this.podiumDefs[Math.max(0, Math.min(3, rank - 1))];
    return new THREE.Vector3(d.x + this.podium.position.x, d.h, this.podium.position.z);
  }

  buildBeams() {
    // trussdan tushadigan rangli aylanuvchi nurlar (dekor)
    this.beams = [];
    const cols = ['#ff3fa4', '#3fb6ff', '#7aff6b', '#ffb43f', '#b26bff'];
    const geo = new THREE.ConeGeometry(1.1, 10, 16, 1, true);
    geo.translate(0, -5, 0);
    const fade = fadeTexture();
    cols.forEach((c, i) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: c, transparent: true, opacity: 0.11, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        alphaMap: fade,
      }));
      m.position.set(-7 + i * 3.5, 8.2, -0.5);
      m.userData.phase = i * 1.3;
      this.scene.add(m);
      this.beams.push(m);
      // chiroq korpusi
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.4, 8), new THREE.MeshStandardMaterial({ color: '#222', metalness: 0.6 }));
      can.position.set(m.position.x, 8.1, -0.5);
      this.scene.add(can);
    });
  }

  // ---------------- joylashuv ----------------
  homeSlot(index, count) {
    // markaz (mikrofon) bo'sh qoladi: o'yinchilar chap va o'ngda turadi
    const xs = [-5.4, 5.4, -3.0, 3.0];
    const order = [2, 3, 0, 1]; // birinchi ikki o'yinchi markazga yaqinroq
    const x = xs[order[index] ?? index] ?? (index - count / 2) * 2;
    return new THREE.Vector3(x, 0, 0.1 + (Math.abs(x) > 4 ? -0.3 : 0));
  }

  get speakerPos() { return SPEAKER_POS.clone(); }
  /** Mikrofon boshi (tinglayotgan personajlar shu tomonga qaraydi). */
  get micPos() { return new THREE.Vector3(MIC_POS.x, 1.5, MIC_POS.z); }

  // ---------------- kamera ----------------
  shot(name, speed = 1.6) {
    const s = SHOTS[name] || SHOTS.lobby;
    this.camTargetPos.set(...s.pos);
    this.camTargetLook.set(...s.look);
    this.camSpeed = speed;
    this.currentShot = name;
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // tor ekranlarda kamera biroz uzoqlashadi (FOV kattalashadi)
    const base = 48;
    this.camera.fov = this.camera.aspect < 1.6 ? Math.min(75, base * (1.6 / this.camera.aspect) ** 0.7) : base;
    this.camera.updateProjectionMatrix();
  }

  onUpdate(fn) { this.updaters.push(fn); }

  frame() {
    const rawDt = Math.min(0.25, this.clock.getDelta()); // animatsiya vaqti real vaqtga mos
    const dt = Math.min(0.05, rawDt);                    // fizika uchun cheklangan qadam
    this.time += rawDt;
    const t = this.time;

    // kamera silliq harakati (eksponensial yaqinlashish)
    const k = 1 - Math.exp(-rawDt * this.camSpeed);
    this.camPos.lerp(this.camTargetPos, k);
    this.camLook.lerp(this.camTargetLook, k);
    this.camera.position.set(
      this.camPos.x + Math.sin(t * 0.25) * 0.12,
      this.camPos.y + Math.sin(t * 0.33) * 0.05,
      this.camPos.z,
    );
    this.camera.lookAt(this.camLook);

    // dekor animatsiyasi
    for (const b of this.beams) {
      const p = b.userData.phase;
      b.rotation.z = Math.sin(t * 0.6 + p) * 0.55;
      b.rotation.x = Math.cos(t * 0.45 + p) * 0.35 + 0.15;
    }
    this.colorLights.forEach((l, i) => {
      l.position.x = Math.sin(t * 0.5 + i * 2.1) * 7;
      l.position.z = 3 + Math.cos(t * 0.4 + i) * 1.5;
    });
    const hue = (t * 0.05) % 1;
    this.ledMat.color.setHSL(hue, 0.9, 0.55);
    this.wallBars.forEach((b, i) => b.material.color.setHSL((hue + i * 0.05) % 1, 0.8, 0.35 + 0.2 * Math.sin(t * 2 + i)));

    for (const fn of this.updaters) fn(dt, t, rawDt);
    this.screen.update(performance.now());
    this.renderer.render(this.scene, this.camera);
  }
}
