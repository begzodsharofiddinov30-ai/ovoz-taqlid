// =============================================================
//  HostAudio — asl ovozlarni yuklash/ijro etish (Web Audio API),
//  test ovozlarini sintez qilish va kichik effekt tovushlari.
// =============================================================
import { getTestSound, renderTestSound } from '../common/testSounds.js';
import { toMono, resample, floatToInt16, peaks, ANALYSIS_RATE } from '../common/audioUtils.js';

const MAX_SECONDS = 12; // config.scoring.maxReferenceSeconds bilan mos

/** Effekt ovozlari (public/sfx, Mixkit) — faqat hostda, o'yin boshida oldindan yuklanadi. */
export const SFX = [
  'tomoshabin_kulgisi', 'katta_olomon_kulgisi', 'erkaklar_kulgisi', 'olomon_buu',
  'pomidor_shalop_1', 'pomidor_shalop_2', 'trombon_muvaffaqiyatsiz', 'pianino_muvaffaqiyatsiz',
];
const SFX_VERSION = 1;

/** G'olib musiqasi (faqat hostda). Oxirgi raund boshlanganda fonda yuklanadi. Fayl almashsa versiyani oshiring. */
export const MUSIC_URL = '/music/champions.mp3?v=1';
const DUCK_LEVEL = 0.3; // musiqa paytida boshqa ovozlar shu darajaga pasayadi

/** Pakostlik effektlari (server src/room.js PRANK_EFFECTS bilan bir xil). */
export const PRANK_EFFECT_NAMES = { chipmunk: 'Sincap', robot: 'Robot', giant: 'Gigant', cave: "G'or" };

export class HostAudio {
  constructor() {
    this.ctx = null;
    this.cache = new Map();
    this.current = null;
    this.sfxBuffers = new Map();
    this.sfxLoading = null;
    this.music = null;        // { src, gain, startedAt, duration }
    this.musicLoading = null; // Promise<AudioBuffer|null>
    this.musicMuted = false;
    this.onMusicEnd = null;
  }

  /** Foydalanuvchi bosgandan keyin chaqiriladi (brauzer autoplay cheklovi). */
  async init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      // effekt ovozlari (kulgi, shalop, baraban) — alohida kanal: musiqa paytida pasaytirish uchun
      this.fxBus = this.ctx.createGain();
      this.fxBus.connect(this.ctx.destination);
      // sahnadagi ekvalayzer uchun: ijro etilayotgan ovoz spektri
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.6;
      this.master.connect(this.analyser);
      this.freq = new Uint8Array(this.analyser.frequencyBinCount);
      this.spec = new Float32Array(24);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.preloadSfx(); // fonda — birinchi kulgi/shalop kechikmasin
  }

  /** Barcha effekt ovozlarini yuklab, dekodlab qo'yish (bir marta). */
  preloadSfx() {
    if (this.sfxLoading || !this.ctx) return this.sfxLoading;
    this.sfxLoading = Promise.all(SFX.map(async (name) => {
      try {
        const res = await fetch(`/sfx/${name}.mp3?v=${SFX_VERSION}`);
        if (!res.ok) throw new Error(String(res.status));
        const arr = await res.arrayBuffer();
        const buf = await new Promise((resolve, reject) => {
          const p = this.ctx.decodeAudioData(arr, resolve, reject);
          if (p && p.then) p.then(resolve, reject);
        });
        this.sfxBuffers.set(name, buf);
      } catch (err) {
        console.warn(`[sfx] ${name} yuklanmadi:`, err.message || err);
      }
    }));
    return this.sfxLoading;
  }

  /**
   * Effekt ovozini chalish. Qaytaradi: { stop(fadeSeconds) } — kulgini sahna tugaganda so'ndirish uchun.
   * Ekvalayzerga ta'sir qilmaydi (analyser'ni chetlab o'tadi).
   */
  sfx(name, { vol = 0.8, delay = 0, rate = 1 } = {}) {
    const buf = this.sfxBuffers.get(name);
    if (!this.ctx || !buf) return { stop() {} };
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(g).connect(this.fxBus);
    const t = this.ctx.currentTime + delay;
    src.start(t);
    return {
      stop: (fade = 0.6) => {
        const now = this.ctx.currentTime;
        g.gain.cancelScheduledValues(now);
        g.gain.setValueAtTime(g.gain.value, now);
        g.gain.linearRampToValueAtTime(0.0001, now + fade);
        try { src.stop(now + fade + 0.05); } catch { /* */ }
      },
    };
  }

  /**
   * Pakostlik effekti zanjiri: input → ... → output. Qaytaradi { input, output, rate, tail }.
   *  chipmunk — ohang +7 yarim ton va tezroq; giant — −8 yarim ton va sekinroq;
   *  robot — ring modulation + distortion; cave — kuchli aks-sado va reverb.
   */
  prankChain(effect) {
    const ctx = this.ctx;
    const input = ctx.createGain();
    const output = ctx.createGain();
    let rate = 1, tail = 0;
    if (effect === 'chipmunk') {
      rate = Math.pow(2, 7 / 12);
      input.connect(output);
    } else if (effect === 'giant') {
      rate = Math.pow(2, -8 / 12);
      // past chastotalarni biroz ko'tarish — "katta" ovoz
      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf'; low.frequency.value = 250; low.gain.value = 6;
      input.connect(low).connect(output);
    } else if (effect === 'robot') {
      const ring = ctx.createGain();
      ring.gain.value = 0;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 55;
      osc.connect(ring.gain);
      osc.start();
      const shaper = ctx.createWaveShaper();
      const n = 1024, curve = new Float32Array(n), k = 12;
      for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
      shaper.curve = curve;
      const post = ctx.createGain();
      post.gain.value = 0.55;
      input.connect(ring).connect(shaper).connect(post).connect(output);
      output._stop = () => { try { osc.stop(); } catch { /* */ } };
    } else if (effect === 'cave') {
      tail = 2.4;
      const conv = ctx.createConvolver();
      const len = Math.floor(ctx.sampleRate * 2.6);
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
      }
      conv.buffer = ir;
      const delay = ctx.createDelay(1);
      delay.delayTime.value = 0.32;
      const fb = ctx.createGain();
      fb.gain.value = 0.5;
      const dry = ctx.createGain(); dry.gain.value = 0.55;
      const wet = ctx.createGain(); wet.gain.value = 0.9;
      input.connect(dry).connect(output);
      input.connect(delay);
      delay.connect(fb).connect(delay);
      delay.connect(conv);
      input.connect(conv);
      conv.connect(wet).connect(output);
    } else {
      input.connect(output);
    }
    return { input, output, rate, tail };
  }

  /**
   * Ovozni tayyorlash.
   * @returns {Promise<{buffer:AudioBuffer, peaks:Float32Array, pcm:ArrayBuffer, sampleRate:number, duration:number}>}
   */
  async load(sound) {
    if (this.cache.has(sound.url || sound.id)) return this.cache.get(sound.url || sound.id);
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
    this.cache.set(sound.url || sound.id, item);
    return item;
  }

  /** Ovoz (asl yoki yozuv) ijro etilayotgan bo'lsa — 24 ta chastota polosasi 0..1, aks holda null. */
  spectrum() {
    if (!this.analyser || !(this.playing || this.music)) return null;
    this.analyser.getByteFrequencyData(this.freq);
    const n = this.spec.length;
    for (let i = 0; i < n; i++) {
      // past chastotalarga ko'proq polosa (nutq/ovoz asosan shu yerda)
      const k = Math.min(this.freq.length - 1, Math.floor(Math.pow(i / n, 1.6) * this.freq.length * 0.8) + 1);
      // g'olib musiqasi juda baland — ekvalayzer ustunlari sahnani "kuydirmasin"
      this.spec[i] = (this.freq[k] / 255) * (this.playing ? 1 : 0.38);
    }
    return this.spec;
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
      src.onended = () => { cancelAnimationFrame(raf); this.playing = false; onProgress && onProgress(1); resolve(); };
      this.current = src;
      this.playing = true;
      src.start();
      tick();
    });
  }

  /**
   * O'yinchi yozuvini eshittirish (Int16 PCM). Ovoz balandligi normallashtiriladi,
   * onLevel(0..1) — personaj og'zini harakatlantirish uchun.
   */
  playPcm(pcmBuffer, sampleRate, onLevel, effect = null) {
    return new Promise((resolve) => {
      if (!this.ctx) return resolve();
      const i16 = new Int16Array(pcmBuffer);
      if (!i16.length) return resolve();
      let peak = 0;
      for (let i = 0; i < i16.length; i++) peak = Math.max(peak, Math.abs(i16[i]));
      const g = peak > 0 ? Math.min(8, (0.9 * 32768) / peak) : 1; // past yozuvlar ham eshitilsin
      const buf = this.ctx.createBuffer(1, i16.length, sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < i16.length; i++) ch[i] = (i16[i] / 32768) * g;

      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const an = this.ctx.createAnalyser();
      an.fftSize = 512;
      const data = new Float32Array(an.fftSize);
      // pakostlik bo'lsa — yozuv buzilgan holda (effekt zanjiri orqali) ijro etiladi
      const chain = effect ? this.prankChain(effect) : null;
      if (chain) {
        src.playbackRate.value = chain.rate;
        src.connect(chain.input);
        chain.output.connect(an);
      } else {
        src.connect(an);
      }
      an.connect(this.master);
      let raf;
      const tick = () => {
        an.getFloatTimeDomainData(data);
        let s = 0;
        for (let i = 0; i < data.length; i++) s += data[i] * data[i];
        onLevel && onLevel(Math.min(1, Math.sqrt(s / data.length) * 4));
        raf = requestAnimationFrame(tick);
      };
      const finish = () => {
        cancelAnimationFrame(raf);
        this.playing = false;
        onLevel && onLevel(0);
        if (chain && chain.output._stop) chain.output._stop();
        resolve();
      };
      // g'or effektida aks-sado so'nguncha kutiladi
      src.onended = () => (chain && chain.tail ? setTimeout(finish, chain.tail * 1000) : finish());
      this.current = src;
      this.playing = true;
      src.start();
      tick();
    });
  }

  stop() {
    try { this.current && this.current.stop(); } catch { /* allaqachon to'xtagan */ }
    this.current = null;
    this.playing = false;
  }

  // ---------- g'olib musiqasi ----------
  /** Musiqani fonda yuklab, dekodlab qo'yish (bir marta). Xato bo'lsa — null (o'yin davom etadi). */
  preloadMusic() {
    if (this.musicLoading || !this.ctx) return this.musicLoading;
    this.musicLoading = (async () => {
      try {
        const res = await fetch(MUSIC_URL);
        if (!res.ok) throw new Error(String(res.status));
        const arr = await res.arrayBuffer();
        return await new Promise((resolve, reject) => {
          const p = this.ctx.decodeAudioData(arr, resolve, reject);
          if (p && p.then) p.then(resolve, reject);
        });
      } catch (err) {
        console.warn('[music] yuklanmadi:', err.message || err);
        this.musicLoading = null; // keyingi safar qayta urinib ko'riladi
        return null;
      }
    })();
    return this.musicLoading;
  }

  /** Boshqa ovozlarni pasaytirish (musiqa paytida) yoki qaytarish. */
  duck(on, seconds = 0.8) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const [node, base] of [[this.master, 0.9], [this.fxBus, 1]]) {
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(node.gain.value, now);
      node.gain.linearRampToValueAtTime(base * (on ? DUCK_LEVEL : 1), now + seconds);
    }
  }

  /**
   * G'olib musiqasini boshlash: fade-in, ovoz balandligi vol. Yuklanmagan bo'lsa — maxWait soniya kutadi.
   * Autoplay bloklangan bo'lsa ham xato chiqarmaydi (false qaytaradi).
   */
  async playMusic({ fadeIn = 1, vol = 0.8, maxWait = 6 } = {}) {
    try {
      if (!this.ctx) return false;
      if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
      const buf = await Promise.race([this.preloadMusic(), new Promise((r) => setTimeout(() => r(null), maxWait * 1000))]);
      if (!buf) return false;
      this.stopMusic(0.2);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(this.musicMuted ? 0.0001 : vol, now + fadeIn);
      src.connect(gain);
      gain.connect(this.ctx.destination);
      gain.connect(this.analyser); // ekvalayzer va tomoshabinlar ritmi uchun
      const m = { src, gain, vol, startedAt: now, duration: buf.duration, ended: false };
      src.onended = () => {
        m.ended = true;
        if (this.music === m) {
          this.music = null;
          this.duck(false, 1.2);
          this.onMusicEnd && this.onMusicEnd();
        }
      };
      src.start(now);
      this.music = m;
      this.duck(true, fadeIn);
      return true;
    } catch (err) {
      console.warn('[music] ijro etilmadi:', err.message || err);
      return false;
    }
  }

  get musicPlaying() { return !!this.music; }

  /** Musiqani fade-out bilan to'xtatish. */
  stopMusic(fade = 1.5) {
    const m = this.music;
    if (!m || !this.ctx) return;
    this.music = null;
    const now = this.ctx.currentTime;
    m.gain.gain.cancelScheduledValues(now);
    m.gain.gain.setValueAtTime(m.gain.gain.value, now);
    m.gain.gain.linearRampToValueAtTime(0.0001, now + fade);
    try { m.src.stop(now + fade + 0.05); } catch { /* */ }
    this.duck(false, fade);
  }

  /** Musiqani o'chirish/yoqish (ijro davom etadi). Qaytaradi: yangi holat (true — o'chiq). */
  toggleMusicMute() {
    this.musicMuted = !this.musicMuted;
    const m = this.music;
    if (m && this.ctx) {
      const now = this.ctx.currentTime;
      m.gain.gain.cancelScheduledValues(now);
      m.gain.gain.setValueAtTime(m.gain.gain.value, now);
      m.gain.gain.linearRampToValueAtTime(this.musicMuted ? 0.0001 : m.vol, now + 0.4);
      this.duck(!this.musicMuted, 0.4);
    }
    return this.musicMuted;
  }

  /** Musiqaning past chastotalari (zarb) 0..1 — tomoshabinlar ritmga silkinishi uchun. */
  bass() {
    if (!this.analyser || !this.music) return 0;
    this.analyser.getByteFrequencyData(this.freq);
    return (this.freq[1] + this.freq[2] + this.freq[3]) / (3 * 255);
  }

  /** Baraban "drum roll" (Web Audio bilan sintez): zarbalar tezlashib, oxirida tarelka. */
  drumRoll(seconds = 2) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime + 0.02;
    const len = Math.floor(ctx.sampleRate * 0.12);
    const noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const out = ctx.createGain();
    out.gain.value = 0.9;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 0.7;
    bp.connect(out).connect(this.fxBus);
    let t = 0, i = 0;
    while (t < seconds) {
      const k = t / seconds; // 0..1 — tezlashadi va kuchayadi
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const g = ctx.createGain();
      g.gain.value = (0.18 + 0.5 * k) * (i % 2 ? 0.8 : 1);
      src.connect(g).connect(bp);
      src.start(t0 + t);
      // snare "tanasi"
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      o.frequency.value = 190;
      og.gain.setValueAtTime(0.12 + 0.2 * k, t0 + t);
      og.gain.exponentialRampToValueAtTime(0.0001, t0 + t + 0.06);
      o.connect(og).connect(out);
      o.start(t0 + t); o.stop(t0 + t + 0.07);
      t += 0.07 - 0.035 * k;
      i++;
    }
    // oxirida: katta baraban + tarelka
    const end = t0 + seconds;
    const kick = ctx.createOscillator();
    const kg = ctx.createGain();
    kick.frequency.setValueAtTime(120, end);
    kick.frequency.exponentialRampToValueAtTime(40, end + 0.3);
    kg.gain.setValueAtTime(0.9, end);
    kg.gain.exponentialRampToValueAtTime(0.0001, end + 0.45);
    kick.connect(kg).connect(out);
    kick.start(end); kick.stop(end + 0.5);
    const clen = Math.floor(ctx.sampleRate * 1.6);
    const cym = ctx.createBuffer(1, clen, ctx.sampleRate);
    const cd = cym.getChannelData(0);
    for (let j = 0; j < clen; j++) cd[j] = (Math.random() * 2 - 1) * Math.pow(1 - j / clen, 2.2);
    const cs = ctx.createBufferSource();
    cs.buffer = cym;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 5000;
    const cg = ctx.createGain();
    cg.gain.value = 0.35;
    cs.connect(hp).connect(cg).connect(out);
    cs.start(end);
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
