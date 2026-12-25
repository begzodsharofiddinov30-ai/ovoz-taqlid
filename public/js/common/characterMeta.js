// =============================================================
//  Personajlar ro'yxati (Three.js'siz — telefon ham, host ham ishlatadi).
//  Asosiy personajlar: 4 ta anime VRM model (public/models/).
//  fallback — model yuklanmasa host sahnasida chiqadigan geometrik personaj.
//  Server tomonda ham shu id'lar ishlatiladi: src/room.js → CHARACTER_IDS.
// =============================================================

// Model fayli almashtirilsa — shu raqamni oshiring (fayllar uzoq muddat keshlanadi).
export const MODEL_VERSION = 1;

export const CHARACTERS = [
  { id: 'shino',     name: 'Shino',     color: '#ff5d8f', file: 'personaj_1', fallback: 'cat' },
  { id: 'bibi',      name: 'Bibi',      color: '#ffb02e', file: 'personaj_2', fallback: 'chick' },
  { id: 'vita',      name: 'Vita',      color: '#3d8bff', file: 'personaj_3', fallback: 'robot' },
  { id: 'viktoriya', name: 'Viktoriya', color: '#a874ff', file: 'personaj_4', fallback: 'ghost' },
].map((c) => ({
  ...c,
  model: `/models/${c.file}.vrm?v=${MODEL_VERSION}`,
  thumb: `/models/thumbs/${c.file}.png?v=${MODEL_VERSION}`,
}));

export const getCharacterMeta = (id) => CHARACTERS.find((c) => c.id === id) || CHARACTERS[0];
