// =============================================================
//  Stage — 3D sahna ("anime karaoke-shou"): renderer + bloom, yorug'liklar,
//  sahna, katta ekran, neon yozuv, ekvalayzer, mikrofon, prozhektor,
//  tomoshabinlar, sakura yaproqlari va silliq kamera.
//  O'yin mantiqi bu yerda yo'q — faqat ko'rinish va joylashuv.
// =============================================================
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { tween, Ease } from './tween.js';
import { BigScreen, SCREEN_ASPECT } from './screen.js';
import { PALETTE, GLOW, Equalizer, NeonSign, Audience, Petals } from './decor.js';

// ---------------- joylashuv (metr) ----------------
const SPEAKER_POS = new THREE.Vector3(0, 0, 1.3);           // navbatdagi personaj turadigan joy
const MIC_OFFSET = new THREE.Vector3(0.3, 0, 0.52);          // stoyka asosi: oldinda va o'ng (personajning chap) tomonda
const MIC_HEAD_FORWARD = 0.36;                              // mikrofon boshi yuzdan ~35 sm oldinda
const ARC = { radius: 2.6, centerZ: 2.3, stepDeg: 26.5 };    // personajlar yarim aylanasi
export const PODIUM = { radius: 0.44, height: 0.2 };
const WALL_Z = -3.3;
const SCREEN = { width: 4.6, y: 2.85 };                     // katta ekran: kengligi ~ko'rinadigan sahnaning 50%
const FOV = 34;

// Kamera ko'rinishlari: pos — kamera joyi, look — qaraladigan nuqta
const SHOTS = {
  lobby:   { pos: [0, 1.8, 6.8],  look: [0, 1.66, 0] },
  wide:    { pos: [0, 1.8, 6.8],  look: [0, 1.66, 0] },
  listen:  { pos: [0, 1.85, 6.4],  look: [0, 1.85, -0.5] },
  turn:    { pos: [0.25, 1.65, 5.9], look: [0, 1.5, 0.6] },
  closeup: { pos: [0.2, 1.5, 6.1], look: [0, 1.38, 1.1] },
  result:  { pos: [0.1, 1.55, 6.2], look: [0, 1.45, 1.0] },
  podium:  { pos: [0, 1.95, 6.5],  look: [0, 1.75, 0] },
};

// Sifat darajalari (FPS 50 dan tushsa pasayadi)
const QUALITY = [
  { name: 'yuqori', pixelRatio: 1.5, bloom: 0.55, petals: 90, shadows: true, msaa: 4 },
  { name: "o'rta",  pixelRatio: 1.0, bloom: 0.4, petals: 45, shadows: true, msaa: 2 },
  { name: 'past',   pixelRatio: 1.0, bloom: 0, petals: 0, shadows: false, msaa: 2 },
];

/** Nur konuslari uchun: yuqorida yorqin, pastga qarab so'nadigan alpha tekstura. */
function fadeTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.6, '#444444');
  g.addColorStop(1, '#000000');
  x.fillStyle = g;
  x.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

const neon = (hex, k = 1.6) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k * GLOW), toneMapped: false });

/** Sahnani 4x MSAA buferga chizib, natijani composer'ning oddiy buferiga bir marta ko'chiradi. */
class MsaaScenePass extends Pass {
  constructor(scene, camera, samples = 4) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples });
    this.copy = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms),
      vertexShader: CopyShader.vertexShader,
      fragmentShader: CopyShader.fragmentShader,
      depthTest: false, depthWrite: false,
    }));
    this.copy.material.uniforms.tDiffuse.value = this.target.texture;
  }

  setSize(w, h) { this.target.setSize(w, h); }

  render(renderer, writeBuffer, readBuffer) {
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.copy.render(renderer);
  }

  dispose() { this.target.dispose(); this.copy.dispose(); }
}

export class Stage {
  constructor(container, { quality } = {}) {
    this.container = container;
    this.updaters = [];
    this.clock = new THREE.Clock();
    this.time = 0;
    this.spectrum = null; // () => Float32Array|null — ijro etilayotgan ovoz spektri

    // ---------- renderer ----------
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace; // VRM (MToon) teksturalari to'g'ri rangda
    // Neutral: neon va UI ranglari tabiiy qoladi, faqat juda yorqin joylar siqiladi
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(PALETTE.bg);
    this.scene.fog = new THREE.Fog(PALETTE.bg, 12, 30);

    this.camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 80);
    this.camPos = new THREE.Vector3(...SHOTS.lobby.pos);
    this.camLook = new THREE.Vector3(...SHOTS.lobby.look);
    this.camTargetPos = this.camPos.clone();
    this.camTargetLook = this.camLook.clone();
    this.camSpeed = 1.6;
    this.spotPower = 0.9; // projektor — personajni bloom chegarasidan oshirib yubormasin
    this.camera.position.copy(this.camPos);

    // ---------- post-processing: bloom ----------
    // Sahna MSAA bilan alohida buferga chiziladi va bir marta "resolve" qilinadi; bloom va boshqa
    // bosqichlar oddiy buferda ishlaydi (MSAA buferga qayta-qayta yozish FPS'ni ~2 baravar tushirardi)
    const rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
    this.composer = new EffectComposer(renderer, rt);
    this.scenePass = new MsaaScenePass(this.scene, this.camera);
    this.composer.addPass(this.scenePass);
    // threshold yuqori: faqat neon/chiroqlar porlaydi, personajlar xiralashmaydi
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.4, 1.1);
    // bloom ichki buferlari yarim o'lchamda — eng qimmat bosqich ~2 baravar arzonlashadi, nur baribir yumshoq
    const bloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => bloomSetSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));
    this.composer.addPass(this.bloom);
    // ustki qatlam (ball kartasi) — bloom'dan KEYIN chiziladi: orqadagi neon/nurlar raqam ustiga tushmaydi
    this.overlay = new THREE.Scene();
    const overlayPass = new RenderPass(this.overlay, this.camera);
    overlayPass.clear = false;
    overlayPass.clearDepth = true;
    this.composer.addPass(overlayPass);
    this.composer.addPass(new OutputPass());

    this.buildLights();
    this.buildStage();
    this.buildScreen();
    this.buildMic();
    this.buildSpotlight();
    this.buildBeams();
    this.eq = new Equalizer(this.scene, { bars: 11, x0: 3.0, x1: 5.2, y: 0.9, z: WALL_Z + 0.15, maxH: 3.4 });
    this.sign = new NeonSign(this.scene, { y: 4.12, z: WALL_Z + 0.12, width: 3.7 });
    this.audience = new Audience(this.scene);
    this.petals = new Petals(this.scene);

    // ---------- sifat ----------
    this.qualityIndex = 0;
    this.autoQuality = quality === undefined;
    this.fps = 60;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.fpsLowWindows = 0;
    this.setQuality(quality ?? 0);

    this.resize();
    window.addEventListener('resize', () => this.resize());
    renderer.setAnimationLoop(() => this.frame());
  }

  // ---------------- qurilish ----------------
  buildLights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#7d86ff', '#1a0f2e', 0.75));
    s.add(new THREE.AmbientLight('#ffffff', 0.2));

    const key = new THREE.DirectionalLight('#fff4ea', 1.45);
    key.position.set(3, 8, 7);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -2, near: 1, far: 25 });
    key.shadow.bias = -0.0015;
    s.add(key);
    this.keyLight = key;

    // rim-light: orqadan — personajlar konturi fondan ajralib turadi
    const rimCyan = new THREE.DirectionalLight(PALETTE.cyan, 1.2);
    rimCyan.position.set(3.5, 4, -6);
    const rimPink = new THREE.DirectionalLight(PALETTE.pink, 1.0);
    rimPink.position.set(-3.5, 3.5, -6);
    s.add(rimCyan, rimPink);

    // rangli yon chiroqlar (sekin harakatlanadi) — pushti, moviy, oltin
    this.colorLights = [];
    [PALETTE.pink, PALETTE.cyan, PALETTE.gold].forEach((c, i) => {
      const l = new THREE.PointLight(c, 0.85, 11, 0);
      l.position.set((i - 1) * 4, 4, 2.5);
      s.add(l);
      this.colorLights.push(l);
    });
  }

  buildStage() {
    const s = this.scene;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: '#07051a', roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.7;
    s.add(floor);

    // sahna platformasi: to'q, yaltiroq
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(16, 0.7, 6.2),
      new THREE.MeshStandardMaterial({ color: '#15113a', roughness: 0.32, metalness: 0.35 }),
    );
    deck.position.set(0, -0.35, -0.4);
    deck.receiveShadow = true;
    s.add(deck);
    this.deck = deck;

    // old qirradagi neon chiziqlar: pushti va moviy
    const edgeZ = -0.4 + 3.1;
    const pinkEdge = new THREE.Mesh(new THREE.BoxGeometry(16, 0.05, 0.05), neon(PALETTE.pink, 1.8));
    pinkEdge.position.set(0, -0.03, edgeZ + 0.02);
    const cyanEdge = new THREE.Mesh(new THREE.BoxGeometry(16, 0.03, 0.03), neon(PALETTE.cyan, 1.6));
    cyanEdge.position.set(0, -0.2, edgeZ + 0.02);
    s.add(pinkEdge, cyanEdge);
    this.edgeMat = pinkEdge.material;

    // poldagi neon yarim aylana (personajlar orqasida) va markaziy doira
    const arc = new THREE.Mesh(new THREE.TorusGeometry(ARC.radius + 0.75, 0.018, 6, 96, Math.PI), neon(PALETTE.cyan, 1.3));
    arc.rotation.x = Math.PI / 2;
    arc.position.set(0, 0.01, ARC.centerZ);
    s.add(arc);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.015, 6, 64), neon(PALETTE.gold, 1.2));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(SPEAKER_POS.x, 0.01, SPEAKER_POS.z);
    s.add(ring);
    this.speakerRing = ring;

    // orqa devor
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(40, 14), new THREE.MeshStandardMaterial({ color: '#0e0a28', roughness: 0.9 }));
    wall.position.set(0, 5, WALL_Z);
    s.add(wall);
    // devordagi nozik gorizontal chiziqlar (chuqurlik hissi)
    const lineMat = new THREE.MeshBasicMaterial({ color: '#1d1650' });
    for (let i = 0; i < 6; i++) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(40, 0.02), lineMat);
      l.position.set(0, 0.6 + i * 0.95, WALL_Z + 0.01);
      s.add(l);
    }
  }

  buildScreen() {
    this.screen = new BigScreen();
    const w = SCREEN.width, h = w / SCREEN_ASPECT;
    const z = WALL_Z + 0.1;
    const back = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.16, h + 0.16), new THREE.MeshBasicMaterial({ color: '#05040f' }));
    back.position.set(0, SCREEN.y, z);
    this.scene.add(back);
    // neon ramka: pushti tepa/past, moviy yon tomonlar
    const t = 0.035;
    const parts = [
      [w + 0.16, t, 0, h / 2 + 0.08, PALETTE.pink],
      [w + 0.16, t, 0, -h / 2 - 0.08, PALETTE.pink],
      [t, h + 0.16, -w / 2 - 0.08, 0, PALETTE.cyan],
      [t, h + 0.16, w / 2 + 0.08, 0, PALETTE.cyan],
    ];
    for (const [pw, ph, x, y, col] of parts) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), neon(col, 1.7));
      m.position.set(x, SCREEN.y + y, z + 0.01);
      this.scene.add(m);
    }
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: this.screen.texture, toneMapped: false, color: new THREE.Color(0.88, 0.88, 0.88) }),
    );
    scr.position.set(0, SCREEN.y, z + 0.02);
    this.scene.add(scr);
    this.screenMesh = scr;
  }

  buildMic() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: '#c3c6d6', metalness: 0.85, roughness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: '#1a1a24', metalness: 0.5, roughness: 0.5 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.04, 20), dark);
    base.position.y = 0.02;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1, 8), metal);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 8), metal);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), new THREE.MeshStandardMaterial({ color: '#50525e', metalness: 0.9, roughness: 0.35 }));
    head.scale.set(1, 1.25, 1);
    // ovoz kuchiga qarab yonadigan halqa (bloom bilan porlaydi)
    this.micGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.pink), toneMapped: false, transparent: true, opacity: 0.9 });
    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.012, 8, 24), this.micGlowMat);
    glowRing.rotation.x = Math.PI / 2;
    for (const m of [base, pole, boom, head]) { m.castShadow = true; g.add(m); }
    g.add(glowRing);
    this.scene.add(g);
    this.mic = g;
    Object.assign(this, { micBase: base, micPole: pole, micBoom: boom, micHead: head, micRing: glowRing });
    this.micLevel = 0;
    this.micLevelTarget = 0;
    this.setMicHeight(1.45);
  }

  /**
   * Mikrofonni personaj bo'yiga moslash: bosh og'iz balandligida, yuzdan ~35 sm oldinda.
   * @param {number} mouthY og'iz balandligi (poldan)
   */
  setMicHeight(mouthY) {
    const baseP = SPEAKER_POS.clone().add(MIC_OFFSET);
    const headP = new THREE.Vector3(SPEAKER_POS.x + 0.1, mouthY - 0.04, SPEAKER_POS.z + MIC_HEAD_FORWARD);
    const poleTop = new THREE.Vector3(baseP.x, Math.max(0.7, mouthY - 0.32), baseP.z);
    this.mic.position.set(0, 0, 0);
    this.micBase.position.set(baseP.x, 0.02, baseP.z);
    this.micPole.position.set(baseP.x, poleTop.y / 2, baseP.z);
    this.micPole.scale.set(1, poleTop.y, 1);
    const dir = headP.clone().sub(poleTop);
    this.micBoom.position.copy(poleTop).addScaledVector(dir, 0.5);
    this.micBoom.scale.set(1, dir.length(), 1);
    this.micBoom.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    this.micHead.position.copy(headP);
    this.micRing.position.copy(headP);
    this.micRing.position.y -= 0.035;
    this.micHeadPos = headP.clone();
  }

  /** Mikrofon boshi ovoz kuchiga qarab yonadi (0..1). */
  setMicLevel(v) { this.micLevelTarget = Math.max(0, Math.min(1, v || 0)); this.micLevelAt = this.time; }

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
    const from = new THREE.Vector3(0, 7.5, 3.6);
    const to = SPEAKER_POS.clone();
    const spot = new THREE.SpotLight('#fff3e0', 0, 0, 0.3, 0.5, 0);
    spot.position.copy(from);
    spot.target.position.copy(to);
    this.scene.add(spot, spot.target);
    this.spot = spot;

    const dir = to.clone().sub(from);
    const len = dir.length();
    const coneGeo = new THREE.ConeGeometry(Math.tan(0.3) * len, len, 28, 1, true);
    coneGeo.translate(0, -len / 2, 0);
    const beam = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({
      color: '#fff1d0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, alphaMap: fadeTexture(),
      depthWrite: false, side: THREE.DoubleSide,
    }));
    beam.position.copy(from);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
    this.scene.add(beam);
    this.beam = beam;

    const pool = new THREE.Mesh(
      new THREE.CircleGeometry(0.9, 40),
      new THREE.MeshBasicMaterial({ color: '#fff1d0', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(to.x, 0.012, to.z);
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
        this.spot.intensity = this.spotOn * this.spotPower;
        this.beam.material.opacity = this.spotOn * 0.16;
        this.pool.material.opacity = this.spotOn * 0.16;
      },
    });
  }

  /** Ekranni qorong'ilatish (1 — oddiy, 0.3 — qorong'i): tone mapping ekspozitsiyasi silliq o'zgaradi. */
  setDim(level, seconds = 0.6) {
    const r = this.renderer, from = r.toneMappingExposure;
    tween({ duration: seconds, group: 'dim', onUpdate: (t) => { r.toneMappingExposure = from + (level - from) * t; } });
  }

  buildBeams() {
    // yuqoridan tushadigan rangli projektor nurlari (dekor) — personajlar orqasida
    this.beams = [];
    const geo = new THREE.ConeGeometry(0.8, 9, 16, 1, true);
    geo.translate(0, -4.5, 0);
    const fade = fadeTexture();
    [PALETTE.pink, PALETTE.cyan, PALETTE.gold, PALETTE.cyan, PALETTE.pink].forEach((c, i) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        color: c, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, alphaMap: fade,
      }));
      m.position.set(-6 + i * 3, 7.6, -2.2);
      m.userData.phase = i * 1.3;
      this.scene.add(m);
      this.beams.push(m);
    });
  }

  // ---------------- joylashuv ----------------
  /** Personajlar yarim aylana bo'ylab, teng masofada, simmetrik. */
  homeSlot(index, count) {
    const n = Math.max(1, Math.min(4, count || 1));
    const i = Math.min(index, n - 1);
    const a = THREE.MathUtils.degToRad((i - (n - 1) / 2) * ARC.stepDeg);
    return new THREE.Vector3(Math.sin(a) * ARC.radius, PODIUM.height, ARC.centerZ - Math.cos(a) * ARC.radius);
  }

  /** O'yin oxiridagi shohsupa: o'rin bo'yicha joy va balandlik (1 — markazda, eng baland). */
  rankSpot(rank) {
    const defs = [
      { x: 0, z: -0.35, h: 0.95 },
      { x: -1.15, z: -0.1, h: 0.62 },
      { x: 1.15, z: -0.1, h: 0.42 },
      { x: -2.1, z: -0.25, h: 0.24 },  // 4-o'rin chapda: o'ng pastdagi reyting jadvali to'smaydi
    ];
    const d = defs[Math.max(0, Math.min(3, rank - 1))];
    return { pos: new THREE.Vector3(d.x, d.h, d.z), height: d.h };
  }

  get speakerPos() { return SPEAKER_POS.clone(); }
  /** Mikrofon boshi (tinglayotgan personajlar shu tomonga qaraydi). */
  get micPos() { return this.micHeadPos.clone(); }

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
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    // tor ekranlarda (4:3, portret) kamera ko'rish burchagi kattalashadi — hamma narsa sig'sin
    this.camera.fov = this.camera.aspect < 1.7 ? Math.min(70, 2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * (1.7 / this.camera.aspect)))) : FOV;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- sifat ----------------
  setQuality(i) {
    this.qualityIndex = Math.max(0, Math.min(QUALITY.length - 1, i));
    const q = QUALITY[this.qualityIndex];
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.bloom.enabled = q.bloom > 0;
    this.bloom.strength = q.bloom;
    this.petals.setCount(q.petals);
    this.keyLight.castShadow = q.shadows;
    if (this.scenePass.target.samples !== q.msaa) { this.scenePass.target.samples = q.msaa; this.scenePass.target.dispose(); }
    this.resize();
    this.quality = q.name;
  }

  /** O'rtacha FPS 50 dan past bo'lsa — sifat bir pog'ona tushiriladi (bloom, zarrachalar, piksel zichligi). */
  trackFps(rawDt) {
    this.fpsFrames++;
    this.fpsTime += rawDt;
    if (rawDt > 0.2) this.fpsStall = true; // bir martalik qotish (shader kompilyatsiyasi, fon yorlig'i)
    if (this.fpsTime < 2) return;
    this.fps = this.fpsFrames / this.fpsTime;
    this.fpsFrames = 0;
    this.fpsTime = 0;
    const stall = this.fpsStall;
    this.fpsStall = false;
    if (!this.autoQuality || this.time < 6 || document.hidden || stall) return; // yuklanish/qotishlar hisobga olinmaydi
    this.fpsLowWindows = this.fps < 50 ? this.fpsLowWindows + 1 : 0;
    if (this.fpsLowWindows >= 3 && this.qualityIndex < QUALITY.length - 1) { // ~6 s davomida past
      this.setQuality(this.qualityIndex + 1);
      this.fpsLowWindows = 0;
      console.log(`[sahna] FPS ${this.fps.toFixed(0)} — sifat pasaytirildi: ${this.quality}`);
    }
  }

  onUpdate(fn) { this.updaters.push(fn); }

  frame() {
    const rawDt = Math.min(0.25, this.clock.getDelta()); // animatsiya vaqti real vaqtga mos
    const dt = Math.min(0.05, rawDt);                    // fizika uchun cheklangan qadam
    this.time += rawDt;
    const t = this.time;
    this.trackFps(rawDt);

    // kamera silliq harakati (eksponensial yaqinlashish)
    const k = 1 - Math.exp(-rawDt * this.camSpeed);
    this.camPos.lerp(this.camTargetPos, k);
    this.camLook.lerp(this.camTargetLook, k);
    this.camera.position.set(this.camPos.x + Math.sin(t * 0.25) * 0.06, this.camPos.y + Math.sin(t * 0.33) * 0.03, this.camPos.z);
    this.camera.lookAt(this.camLook);

    // dekor
    for (const b of this.beams) {
      const p = b.userData.phase;
      b.rotation.z = Math.sin(t * 0.5 + p) * 0.45;
      b.rotation.x = Math.cos(t * 0.4 + p) * 0.25 + 0.1;
    }
    this.colorLights.forEach((l, i) => {
      l.position.x = Math.sin(t * 0.45 + i * 2.1) * 4.5;
      l.position.z = 2.2 + Math.cos(t * 0.35 + i) * 1.2;
    });
    this.edgeMat.color.set(PALETTE.pink).lerp(new THREE.Color(PALETTE.cyan), 0.5 + 0.5 * Math.sin(t * 0.6)).multiplyScalar(1.8 * GLOW);
    this.speakerRing.material.color.set(PALETTE.gold).multiplyScalar((1.0 + 0.6 * this.spotOn * (0.5 + 0.5 * Math.sin(t * 4))) * GLOW);

    // mikrofon boshi ovoz kuchiga qarab yonadi
    if (t - (this.micLevelAt || -10) > 0.3) this.micLevelTarget *= Math.max(0, 1 - dt * 8);
    this.micLevel += (this.micLevelTarget - this.micLevel) * Math.min(1, dt * 16);
    this.micGlowMat.color.set(PALETTE.pink).multiplyScalar((0.35 + this.micLevel * 2.6) * GLOW);

    this.eq.update(dt, t, this.spectrum ? this.spectrum() : null);
    this.sign.update(dt, t);
    this.audience.update(dt, t);
    this.petals.update(dt, t);

    for (const fn of this.updaters) fn(dt, t, rawDt);
    this.screen.update(performance.now());
    this.composer.render(rawDt); // bloom o'chiq bo'lsa ham — MSAA va tone mapping bir xil qoladi
  }
}
