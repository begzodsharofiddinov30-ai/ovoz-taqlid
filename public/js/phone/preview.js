// Telefondagi kichik 3D ko'rinish: tanlangan personaj aylanib turadi.
// Yengil: kichik canvas, soyasiz, faqat ko'rinib turganda chiziladi.
import * as THREE from 'three';
import { createCharacter } from '../common/characters.js';

export class Preview {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    this.camera.position.set(0, 1.25, 5.2);
    this.camera.lookAt(0, 0.85, 0);
    this.scene.add(new THREE.HemisphereLight('#bfb3ff', '#2a1640', 1.6));
    const key = new THREE.DirectionalLight('#ffffff', 2.2);
    key.position.set(2, 4, 5);
    this.scene.add(key);
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1.05, 0.12, 32),
      new THREE.MeshStandardMaterial({ color: '#3a2457', roughness: 0.6 }),
    );
    disc.position.y = -0.06;
    this.scene.add(disc);
    this.char = null;
    this.mouthLevel = 0;
    this.clock = new THREE.Clock();
    this.running = false;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = this.canvas.clientWidth || 160;
    const h = this.canvas.clientHeight || 160;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setCharacter(id) {
    if (this.char && this.char.meta.id === id) return;
    if (this.char) { this.scene.remove(this.char.root); this.char.dispose(); }
    this.char = createCharacter(id, { shadows: false });
    this.scene.add(this.char.root);
    this.hop = 0.5;
  }

  setMouth(v) { if (this.char) this.char.setMouth(v); }

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.getDelta();
    const loop = () => {
      if (!this.running) return;
      const dt = Math.min(0.05, this.clock.getDelta());
      const t = this.clock.elapsedTime;
      if (this.char) {
        this.char.root.rotation.y += dt * 0.9;
        this.char.pivot.rotation.z = Math.sin(t * 2) * 0.05;
        // tanlanganda kichik sakrash
        if (this.hop > 0) {
          this.hop -= dt;
          this.char.root.position.y = Math.sin(Math.max(0, this.hop) * Math.PI * 2) * 0.25;
        } else this.char.root.position.y = 0;
        this.char.update(dt);
      }
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** Canvas'ni boshqa joyga ko'chirish (forma -> kutish zali). */
  mount(parent) {
    if (this.canvas.parentElement !== parent) parent.appendChild(this.canvas);
    requestAnimationFrame(() => this.resize());
  }
}
