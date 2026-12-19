// Baholash modulini test ovozlari bilan tekshirish:  npm run test:scoring
const path = require('path');
const scoring = require('../scoring');
const config = require('../config');

const SR = config.scoring.sampleRate;

function variant(def, { pitch = 1, speed = 1, delay = 0.3, noise = 0.003 } = {}) {
  return {
    ...def,
    notes: def.notes.map((n) => ({
      ...n,
      t0: delay + n.t0 / speed, t1: delay + n.t1 / speed,
      f0: n.f0 * pitch, f1: n.f1 * pitch,
    })),
    _noise: noise,
  };
}

(async () => {
  const { TEST_SOUNDS, renderTestSound } = await import(path.join(__dirname, '..', 'public', 'js', 'common', 'testSounds.js'));
  const render = (def) => {
    const x = renderTestSound(def, SR);
    const out = new Float32Array(x.length + SR); // oxirida 1 s jimlik
    out.set(x);
    const nz = def._noise || 0;
    for (let i = 0; i < out.length; i++) out[i] = out[i] * 0.4 + (Math.random() * 2 - 1) * nz;
    return out;
  };

  const silence = new Float32Array(SR * 3);
  const noise = Float32Array.from({ length: SR * 3 }, () => (Math.random() * 2 - 1) * 0.2);

  console.log('ovoz      | o\'zi | +3 yarim ton | oktava past | 20% sekin | boshqa ovoz | jimlik | shovqin');
  for (let i = 0; i < TEST_SOUNDS.length; i++) {
    const def = TEST_SOUNDS[i];
    const ref = await scoring.prepareReference(renderTestSound(def, SR), SR);
    const other = TEST_SOUNDS[(i + 2) % TEST_SOUNDS.length];
    const cases = [
      render(variant(def)),
      render(variant(def, { pitch: Math.pow(2, 3 / 12) })),
      render(variant(def, { pitch: 0.5 })),
      render(variant(def, { speed: 0.8 })),
      render(variant(other)),
      silence,
      noise,
    ];
    const scores = [];
    for (const c of cases) scores.push((await scoring.compare(ref, c, SR)).score);
    console.log(def.id.padEnd(9), '|', scores.map((s) => String(s).padStart(4)).join(' | '));
  }
  const ex = await scoring.compare(
    await scoring.prepareReference(renderTestSound(TEST_SOUNDS[0], SR), SR),
    render(variant(TEST_SOUNDS[0])), SR);
  console.log('\nTafsilot namunasi:', ex);
})();
