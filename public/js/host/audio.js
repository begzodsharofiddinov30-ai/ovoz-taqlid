// =============================================================
//  HostAudio — asl ovozlarni yuklash/ijro etish (Web Audio API),
//  test ovozlarini sintez qilish va kichik effekt tovushlari.
// =============================================================
import { getTestSound, renderTestSound } from '../common/testSounds.js';
import { toMono, resample, floatToInt16, peaks, ANALYSIS_RATE } from '../common/audioUtils.js';

const MAX_SECONDS = 12; // config.scoring.maxReferenceSeconds bilan mos

export class HostAudio {
  constructor() {
    this.ctx = null;
    this.cache = new Map();
    this.current = null;
  }

  /** Foydalanuvchi bosgandan keyin chaqiriladi (brauzer autoplay cheklovi). */
  async init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /**
   * Ovozni tayyorlash.
   * @returns {Promise<{buffer:AudioBuffer, peaks:Float32Array, pcm:ArrayBuffer, sampleRate:number, duration:number}>}
   */
  async load(sound) {
    if (this.cache.has(sound.id)) return this.cache.get(sound.id);
    await this.init();
    let buffer;
    let start = 0, end = null;
    if (sound.test) {
      const def = getTestSound(sound.id);
      if (!def) throw new Error('Test ovozi topilmadi: ' + sound.id);
      const data = renderTestSound(def, this.ctx.sampleRate);
      buffer = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      buffer.copyToChannel(data, 0);
    } else {
      const res = await fetch(sound.url);
      if (!res.ok) throw new Error(`Fayl yuklanmadi (${res.status})`);
      const arr = await res.arrayBuffer();
      buffer = await new Promise((resolve, reject) => {
        // eski Safari callback ko'rinishini ham qo'llab-quvvatlash
        const p = this.ctx.decodeAudioData(arr, resolve, reject);
        if (p && p.then) p.then(resolve, reject);
      });
      start = Math.max(0, sound.start || 0);
      end = sound.end && sound.end > start ? Math.min(sound.end, buffer.duration) : buffer.duration;
    }
    if (end === null) end = buffer.duration;
    end = Math.min(end, start + MAX_SECONDS);

    // ijro uchun kesilgan bufer (start..end)
    const sr = buffer.sampleRate;
    const s0 = Math.floor(start * sr), s1 = Math.floor(end * sr);
    const clip = this.ctx.createBuffer(buffer.numberOfChannels, Math.max(1, s1 - s0), sr);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      clip.copyToChannel(buffer.getChannelData(c).subarray(s0, s1), c);
    }
    const mono = toMono(clip);
    const item = {
      buffer: clip,
      peaks: peaks(mono, 140),
      pcm: floatToInt16(resample(mono, sr, ANALYSIS_RATE)),
      sampleRate: ANALYSIS_RATE,
      duration: clip.duration,
    };
    this.cache.set(sound.id, item);
    return item;
  }

  /** Bir marta ijro etish. onProgress(0..1) har kadrda. */
  play(item, onProgress) {
    return new Promise((resolve) => {
      const src = this.ctx.createBufferSource();
      src.buffer = item.buffer;
      src.connect(this.master);
      const t0 = this.ctx.currentTime;
      let raf;
      const tick = () => {
        const p = Math.min(1, (this.ctx.currentTime - t0) / item.duration);
        onProgress && onProgress(p);
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      src.onended = () => { cancelAnimationFrame(raf); onProgress && onProgress(1); resolve(); };
      this.current = src;
      src.start();
      tick();
    });
  }

  stop() {
    try { this.current && this.current.stop(); } catch { /* allaqachon to'xtagan */ }
    this.current = null;
  }

  // ---------- kichik effektlar ----------
  beep(freq = 880, dur = 0.12, type = 'sine', vol = 0.25) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  fanfare() {
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.beep(f, 0.22, 'triangle', 0.22), i * 110));
  }

  sad() {
    [392, 330, 262].forEach((f, i) => setTimeout(() => this.beep(f, 0.3, 'sawtooth', 0.08), i * 220));
  }

  pop() { this.beep(600, 0.08, 'triangle', 0.2); setTimeout(() => this.beep(900, 0.1, 'triangle', 0.2), 70); }
}
