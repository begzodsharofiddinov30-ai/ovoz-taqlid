// =============================================================
//  Test ovozlari — sounds.json bo'sh bo'lganda ishlatiladi.
//  Ovoz kod orqali sintez qilinadi (Float32 namunalar) va hostda
//  Web Audio API AudioBuffer orqali ijro etiladi.
//  Bu modul brauzerda ham, Node'da ham (test skripti) ishlaydi.
// =============================================================

// Har bir ovoz — "notalar" ketma-ketligi:
//   t0..t1 (soniya), f0 -> f1 (Hz) chastota sirpanishi,
//   vib: [chastota Hz, chuqurlik yarim tonda], amp: balandlik
export const TEST_SOUNDS = [
  {
    id: 'test-1',
    title: "Test 1: Ko'tariluvchi signal",
    notes: [{ t0: 0.0, t1: 1.6, f0: 180, f1: 520, amp: 0.9 }],
  },
  {
    id: 'test-2',
    title: 'Test 2: Sirena (past-baland-past)',
    notes: [
      { t0: 0.0, t1: 0.9, f0: 480, f1: 220, amp: 0.85 },
      { t0: 0.9, t1: 1.8, f0: 220, f1: 480, amp: 0.85 },
    ],
  },
  {
    id: 'test-3',
    title: 'Test 3: Uch zarb',
    notes: [
      { t0: 0.0, t1: 0.28, f0: 300, f1: 300, amp: 0.9 },
      { t0: 0.55, t1: 0.83, f0: 360, f1: 360, amp: 0.9 },
      { t0: 1.1, t1: 1.7, f0: 420, f1: 300, amp: 0.95 },
    ],
  },
  {
    id: 'test-4',
    title: "Test 4: To'lqinli ohang",
    notes: [{ t0: 0.0, t1: 2.2, f0: 260, f1: 330, amp: 0.85, vib: [3, 3], swell: 2 }],
  },
  {
    id: 'test-5',
    title: 'Test 5: Tez-tez gap',
    notes: [
      { t0: 0.0, t1: 0.18, f0: 240, f1: 300, amp: 0.8 },
      { t0: 0.26, t1: 0.42, f0: 320, f1: 260, amp: 0.8 },
      { t0: 0.5, t1: 0.66, f0: 280, f1: 340, amp: 0.85 },
      { t0: 0.95, t1: 1.2, f0: 380, f1: 380, amp: 0.95 },
      { t0: 1.3, t1: 1.45, f0: 300, f1: 240, amp: 0.8 },
      { t0: 1.55, t1: 2.0, f0: 260, f1: 180, amp: 0.85 },
    ],
  },
];

/**
 * Test ovozini sintez qilish.
 * @param {object} def  TEST_SOUNDS elementi
 * @param {number} sampleRate
 * @returns {Float32Array}
 */
export function renderTestSound(def, sampleRate = 44100) {
  const end = Math.max(...def.notes.map((n) => n.t1)) + 0.15;
  const out = new Float32Array(Math.ceil(end * sampleRate));
  // ovozga o'xshash garmonikalar (1/k) + "formant" ta'siri
  const harm = [1, 0.55, 0.38, 0.22, 0.15, 0.1, 0.06];

  for (const n of def.notes) {
    const i0 = Math.floor(n.t0 * sampleRate);
    const i1 = Math.floor(n.t1 * sampleRate);
    const len = i1 - i0;
    const attack = Math.min(0.03 * sampleRate, len * 0.2);
    const release = Math.min(0.06 * sampleRate, len * 0.3);
    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len; // 0..1
      const sec = i / sampleRate;
      // chastota: eksponensial sirpanish (yarim tonlarda chiziqli)
      let f = n.f0 * Math.pow(n.f1 / n.f0, t);
      if (n.vib) f *= Math.pow(2, (n.vib[1] * Math.sin(2 * Math.PI * n.vib[0] * sec)) / 12);
      phase += (2 * Math.PI * f) / sampleRate;

      let s = 0;
      for (let k = 0; k < harm.length; k++) {
        if (f * (k + 1) > sampleRate / 2 - 500) break;
        s += harm[k] * Math.sin(phase * (k + 1));
      }
      // amplituda konverti
      let env = 1;
      if (i < attack) env = i / attack;
      else if (i > len - release) env = (len - i) / release;
      if (n.swell) env *= 0.55 + 0.45 * Math.sin(Math.PI * n.swell * t) ** 2;
      out[i0 + i] += 0.32 * n.amp * env * s;
    }
  }
  return out;
}

export function getTestSound(id) {
  return TEST_SOUNDS.find((s) => s.id === id) || null;
}
