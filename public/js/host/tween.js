// Kichik tween kutubxonasi (tashqi bog'liqliksiz). Har kadrda update(dt) chaqiriladi.

export const Ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => t * (2 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outElastic: (t) => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  outBounce: (t) => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  },
};

const active = new Set();

/**
 * tween({ duration, ease, onUpdate(t), group }) -> Promise
 * group: bir ob'ekt uchun bir guruh — yangi tween eski guruhdagilarni to'xtatadi (ixtiyoriy).
 */
export function tween({ duration = 1, ease = Ease.inOutQuad, onUpdate, delay = 0, group = null }) {
  if (group) cancelGroup(group);
  return new Promise((resolve) => {
    active.add({ t: -delay, duration: Math.max(0.0001, duration), ease, onUpdate, resolve, group });
  });
}

export function cancelGroup(group) {
  for (const tw of active) {
    if (tw.group === group) {
      active.delete(tw);
      tw.resolve(false);
    }
  }
}

export const wait = (sec) => tween({ duration: sec, onUpdate: () => {} });

export function updateTweens(dt) {
  for (const tw of active) {
    tw.t += dt;
    if (tw.t < 0) continue;
    const k = Math.min(1, tw.t / tw.duration);
    tw.onUpdate(tw.ease(k), k);
    if (k >= 1) {
      active.delete(tw);
      tw.resolve(true);
    }
  }
}

export const lerp = (a, b, t) => a + (b - a) * t;
