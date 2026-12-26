// =============================================================
//  Recorder — telefon mikrofoni: ruxsat, MediaRecorder bilan yozish,
//  real vaqtdagi ovoz darajasi va serverga yuborish uchun 16 kHz PCM.
//
//  Android Chrome: audio/webm (opus);  iPhone Safari: audio/mp4 (AAC).
//  Yozuv telefonning o'zida decodeAudioData bilan PCM'ga aylantiriladi,
//  shuning uchun serverga ffmpeg kerak emas. Agar dekodlash ishlamasa,
//  parallel yig'ilgan xom PCM (ScriptProcessor) ishlatiladi.
// =============================================================
import { toMono, resample, floatToInt16, ANALYSIS_RATE } from '../common/audioUtils.js';

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/aac',
  'audio/ogg;codecs=opus',
];

export class Recorder {
  constructor() {
    this.stream = null;
    this.ctx = null;
    this.capturing = false;
    this.pcmChunks = [];
  }

  static isSecure() { return window.isSecureContext; }
  static isSupported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
  static hasMediaRecorder() { return typeof window.MediaRecorder !== 'undefined'; }

  /** Brauzer mikrofon ruxsatini oldindan beriganmi? ('granted' | 'denied' | 'prompt' | 'unknown') */
  static async permissionState() {
    try {
      const st = await navigator.permissions.query({ name: 'microphone' });
      return st.state;
    } catch {
      return 'unknown';
    }
  }

  get ready() {
    return !!(this.stream && this.stream.getAudioTracks().some((t) => t.readyState === 'live'));
  }

  /** Mikrofon ruxsatini so'rash (tugma bosilganda chaqiriladi). */
  async requestPermission() {
    if (!Recorder.isSecure()) throw Object.assign(new Error('insecure'), { code: 'insecure' });
    if (!Recorder.isSupported()) throw Object.assign(new Error('unsupported'), { code: 'unsupported' });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          // taqlid uchun ovoz dinamikasi muhim — avtomatik ishlov berishni o'chiramiz
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      const code = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError') ? 'denied'
        : err && err.name === 'NotFoundError' ? 'nomic' : 'error';
      throw Object.assign(new Error(err && err.message), { code });
    }
    this.setupGraph();
    return true;
  }

  setupGraph() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!this.ctx) this.ctx = new AC();
    if (this.source) { try { this.source.disconnect(); } catch { /* */ } }
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.levelBuf = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);

    // zaxira: xom PCM yig'ish
    if (!this.processor) {
      this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
      this.processor.onaudioprocess = (e) => {
        if (this.capturing) this.pcmChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      this.mute = this.ctx.createGain();
      this.mute.gain.value = 0;
      this.processor.connect(this.mute);
      this.mute.connect(this.ctx.destination);
    }
    this.source.connect(this.processor);
  }

  /** Yozishdan oldin: oqim tirikligini tekshirish va AudioContext'ni uyg'otish (tugma bosilganda). */
  async ensure() {
    // resume() tugma bosilgan zahoti (iOS: foydalanuvchi harakati ichida), mikrofonni olishdan oldin
    const resuming = this.ctx && this.ctx.state !== 'running' ? this.ctx.resume().catch(() => {}) : null;
    if (!this.ready) await this.requestPermission();
    if (resuming) await resuming;
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** Yozishni boshlash. onLevel(0..1) — taxminan har kadrda. */
  start(onLevel) {
    this.pcmChunks = [];
    this.chunks = [];
    this.capturing = true;
    this.mime = '';
    if (Recorder.hasMediaRecorder()) {
      this.mime = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
      try {
        this.mr = new MediaRecorder(this.stream, this.mime ? { mimeType: this.mime } : undefined);
        this.mr.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
        this.mr.start(250);
      } catch (err) {
        console.warn('MediaRecorder ishlamadi, xom PCM ishlatiladi', err);
        this.mr = null;
      }
    }
    const loop = () => {
      if (!this.capturing) return;
      this.analyser.getFloatTimeDomainData(this.levelBuf);
      let s = 0;
      for (let i = 0; i < this.levelBuf.length; i++) s += this.levelBuf[i] * this.levelBuf[i];
      const rms = Math.sqrt(s / this.levelBuf.length);
      onLevel && onLevel(Math.min(1, rms * 6));
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  /** Yozishni to'xtatish. Qaytaradi: { blob, mime } */
  stop() {
    this.capturing = false;
    cancelAnimationFrame(this.raf);
    return new Promise((resolve) => {
      if (!this.mr || this.mr.state === 'inactive') return resolve({ blob: null });
      this.mr.onstop = () => {
        const type = this.mr.mimeType || this.mime || 'audio/webm';
        resolve({ blob: this.chunks.length ? new Blob(this.chunks, { type }) : null, mime: type });
      };
      try { this.mr.stop(); } catch { resolve({ blob: null }); }
    });
  }

  /** Mikrofonni bo'shatish (yozuv tugagach): treklar to'xtaydi, brauzerdagi "mikrofon yoqilgan" belgisi o'chadi.
   *  Keyingi navbatda ensure() uni qayta oladi (ruxsat sahifa davomida eslab qolinadi). */
  release() {
    if (this.source) { try { this.source.disconnect(); } catch { /* */ } this.source = null; }
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  /** Yozuvni serverga yuboriladigan 16 kHz Int16 PCM'ga aylantirish. */
  async toPcm({ blob }) {
    const rawLen = this.pcmChunks.reduce((n, c) => n + c.length, 0);
    let mono = null, sr = 0;
    if (blob && blob.size > 0) {
      try {
        const arr = await blob.arrayBuffer();
        const buf = await new Promise((resolve, reject) => {
          const p = this.ctx.decodeAudioData(arr, resolve, reject);
          if (p && p.then) p.then(resolve, reject);
        });
        mono = toMono(buf);
        sr = buf.sampleRate;
        // dekodlangan yozuv xom PCM'dan ancha qisqa bo'lsa — ishonchsiz
        if (rawLen && mono.length / sr < (rawLen / this.ctx.sampleRate) * 0.5) mono = null;
      } catch (err) {
        console.warn('Yozuvni dekodlab bo\'lmadi, xom PCM ishlatiladi:', err);
        mono = null;
      }
    }
    if (!mono) {
      mono = new Float32Array(rawLen);
      let o = 0;
      for (const c of this.pcmChunks) { mono.set(c, o); o += c.length; }
      sr = this.ctx.sampleRate;
    }
    this.pcmChunks = [];
    return { pcm: floatToInt16(resample(mono, sr, ANALYSIS_RATE)), sampleRate: ANALYSIS_RATE, seconds: mono.length / sr };
  }
}
