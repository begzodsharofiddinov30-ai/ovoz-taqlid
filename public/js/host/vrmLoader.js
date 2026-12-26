// =============================================================
//  VRM modellarni yuklash (faqat host). Har bir model faqat BIR MARTA yuklanadi:
//  sahifa ochilishi bilan fonda yuklash boshlanadi, natija keshda saqlanadi.
// =============================================================
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { CHARACTERS, getCharacterMeta } from '../common/characterMeta.js';

/** Sahna masshtabi: hamma modelga bir xil (personajlarning tabiiy bo'yi saqlanadi). */
const SCALE = 1.05;
const EST_BYTES = 15 * 1024 * 1024; // hajm noma'lum bo'lsa — taxminiy
/** MToon materiallari rangini sahna yorug'ligiga moslash (1 — o'zgarishsiz). */
const MTOON_EXPOSURE = 0.62;
/** Rim-light (kontur yorug'ligi) rangi va kuchi. */
const RIM_COLOR = '#9fe9ff';
const RIM_STRENGTH = 0.45;

const loader = new GLTFLoader();
loader.register((parser) => new VRMLoaderPlugin(parser));

/** id -> { promise, status: 'loading'|'ready'|'error', loaded, total, vrm, object } */
const entries = new Map();
const listeners = new Set();

function notify() {
  const p = progress();
  for (const fn of listeners) fn(p);
}

/** Umumiy yuklanish holati: { percent, ready, failed, total, done } */
export function progress() {
  let loaded = 0, total = 0, ready = 0, failed = 0;
  for (const c of CHARACTERS) {
    const e = entries.get(c.id);
    const t = (e && e.total) || EST_BYTES;
    total += t;
    if (!e) continue;
    if (e.status === 'ready') { ready++; loaded += t; }
    else if (e.status === 'error') { failed++; loaded += t; }
    else loaded += Math.min(e.loaded, t);
  }
  return {
    percent: total ? Math.min(100, Math.floor((loaded / total) * 100)) : 0,
    ready, failed, count: CHARACTERS.length, done: ready + failed === CHARACTERS.length,
  };
}

export function onProgress(fn) {
  listeners.add(fn);
  fn(progress());
  return () => listeners.delete(fn);
}

/** Model tayyor bo'lsa — { vrm, object }, aks holda null. */
export function getLoaded(id) {
  const e = entries.get(id);
  return e && e.status === 'ready' ? e : null;
}

export function loadStatus(id) {
  const e = entries.get(id);
  return e ? e.status : 'none';
}

/** Modelni yuklash (takroriy chaqiriq o'sha Promise'ni qaytaradi). */
export function loadCharacter(id) {
  if (entries.has(id)) return entries.get(id).promise;
  const meta = getCharacterMeta(id);
  const e = { status: 'loading', loaded: 0, total: 0, vrm: null, object: null };
  entries.set(id, e);
  const t0 = performance.now();
  e.promise = loader.loadAsync(meta.model, (ev) => {
    e.loaded = ev.loaded;
    if (ev.lengthComputable && ev.total) e.total = ev.total;
    notify();
  }).then((gltf) => {
    const vrm = gltf.userData.vrm;
    if (!vrm || !vrm.humanoid) throw new Error('Faylda VRM ma\'lumoti yo\'q');
    const tLoad = performance.now();

    // tezlik uchun: ishlatilmaydigan uchlar va skeletlarni birlashtirish
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    // VRM 0.x modellari −Z ga qaragan — buramiz (aks holda orqasi bilan turadi)
    VRMUtils.rotateVRM0(vrm);

    const tuned = new Set();
    vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.frustumCulled = false; // skinned mesh chegaralari T-pozada — kesilib qolmasin
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m || tuned.has(m)) continue;
        tuned.add(m);
        // Sahnada yorug'lik ko'p (rangli chiroqlar + prozhektor): MToon ularni qo'shib,
        // och ranglarni oqartirib yuboradi — VRM materiallari biroz "xiralashtiriladi".
        if (m.isMToonMaterial) {
          m.color.multiplyScalar(MTOON_EXPOSURE);
          if (m.shadeColorFactor) m.shadeColorFactor.multiplyScalar(MTOON_EXPOSURE);
          // yengil rim-light: kontur bo'ylab och-moviy yorug'lik — personaj fondan ajralib turadi
          if (m.parametricRimColorFactor) {
            m.parametricRimColorFactor.set(RIM_COLOR).multiplyScalar(RIM_STRENGTH);
            m.parametricRimFresnelPowerFactor = 3.2;
            m.parametricRimLiftFactor = 0.05;
            m.rimLightingMixFactor = 1;
          }
        }
      }
    });

    // sahnaga moslash: o'rash guruhi masshtablanadi
    const box = new THREE.Box3().setFromObject(vrm.scene);
    const h = box.max.y - box.min.y;
    const object = new THREE.Group();
    object.name = `vrm:${id}`;
    object.add(vrm.scene);
    object.scale.setScalar(SCALE);

    e.vrm = vrm;
    e.object = object;
    e.height = h * SCALE; // sahnadagi bo'yi (karta va mikrofon balandligi uchun)
    e.status = 'ready';
    e.total = e.total || e.loaded;
    const mb = ((e.total || e.loaded) / 1048576).toFixed(1);
    console.log(`[VRM] ${meta.name} yuklandi: ${((tLoad - t0) / 1000).toFixed(2)} s (${mb} MB), ` +
      `tayyorlash ${((performance.now() - tLoad) / 1000).toFixed(2)} s, bo'yi ${h.toFixed(2)} m`);
    notify();
    return e;
  }).catch((err) => {
    e.status = 'error';
    console.warn(`[VRM] ${meta.name} yuklanmadi — geometrik personaj ishlatiladi:`, err && err.message ? err.message : err);
    notify();
    throw err;
  });
  e.promise.catch(() => { /* chaqiruvchilar o'zi ushlaydi */ });
  return e.promise;
}

/** Barcha modellarni fonda yuklashni boshlash. */
export function preloadAll() {
  for (const c of CHARACTERS) loadCharacter(c.id);
}
