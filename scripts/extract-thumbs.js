// =============================================================
//  Bir martalik skript: har bir VRM fayl ichidagi meta rasmini (thumbnail)
//  public/models/thumbs/personaj_N.png qilib chiqaradi.
//  Telefon sahifasi og'ir 3D modelni emas, shu kichik rasmlarni ko'rsatadi.
//
//  Ishga tushirish:  npm run thumbs     (yoki: node scripts/extract-thumbs.js [o'lcham])
//  O'lcham standart 256 px (asl rasm ~2048 px, 2-3 MB — telefon uchun og'ir).
// =============================================================
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const MODELS = path.join(__dirname, '..', 'public', 'models');
const OUT = path.join(MODELS, 'thumbs');
const SIZE = Math.max(32, Math.min(1024, Number(process.argv[2]) || 256));

/** GLB (VRM) faylidan JSON va BIN bo'laklarini ajratish. */
function readGlb(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('GLB emas (magic xato)');
  let off = 12;
  let json = null, bin = null;
  while (off < b.length) {
    const len = b.readUInt32LE(off);
    const type = b.readUInt32LE(off + 4);
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json || !bin) throw new Error("GLB ichida JSON yoki BIN bo'lagi yo'q");
  return { json, bin };
}

/** VRM 0.x (extensions.VRM.meta.texture) yoki VRM 1.0 (VRMC_vrm.meta.thumbnailImage). */
function thumbnailImage(json) {
  const ext = json.extensions || {};
  let imageIndex = null;
  if (ext.VRM && ext.VRM.meta && ext.VRM.meta.texture != null && ext.VRM.meta.texture >= 0) {
    imageIndex = json.textures[ext.VRM.meta.texture].source;
  } else if (ext.VRMC_vrm && ext.VRMC_vrm.meta && ext.VRMC_vrm.meta.thumbnailImage != null) {
    imageIndex = ext.VRMC_vrm.meta.thumbnailImage;
  }
  if (imageIndex == null) return null;
  return json.images[imageIndex];
}

/** Kvadrat o'lchamga kichraytirish (maydon bo'yicha o'rtacha — sifatli, sodda). */
function resize(src, size) {
  const side = Math.min(src.width, src.height);
  const ox = Math.floor((src.width - side) / 2);
  const oy = Math.floor((src.height - side) / 2);
  const dst = new PNG({ width: size, height: size });
  const k = side / size;
  for (let y = 0; y < size; y++) {
    const y0 = oy + Math.floor(y * k), y1 = Math.max(y0 + 1, oy + Math.floor((y + 1) * k));
    for (let x = 0; x < size; x++) {
      const x0 = ox + Math.floor(x * k), x1 = Math.max(x0 + 1, ox + Math.floor((x + 1) * k));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          const al = src.data[i + 3];
          r += src.data[i] * al; g += src.data[i + 1] * al; b += src.data[i + 2] * al; a += al; n++;
        }
      }
      const o = (y * size + x) * 4;
      dst.data[o] = a ? Math.round(r / a) : 0;
      dst.data[o + 1] = a ? Math.round(g / a) : 0;
      dst.data[o + 2] = a ? Math.round(b / a) : 0;
      dst.data[o + 3] = Math.round(a / n);
    }
  }
  return dst;
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const files = fs.readdirSync(MODELS).filter((f) => /\.vrm$/i.test(f)).sort();
  if (!files.length) { console.error(`VRM fayl topilmadi: ${MODELS}`); process.exit(1); }
  let failed = 0;
  for (const f of files) {
    const name = f.replace(/\.vrm$/i, '');
    try {
      const { json, bin } = readGlb(path.join(MODELS, f));
      const img = thumbnailImage(json);
      if (!img) throw new Error("meta'da rasm yo'q");
      if (img.mimeType && img.mimeType !== 'image/png') throw new Error(`faqat PNG qo'llab-quvvatlanadi (${img.mimeType})`);
      const bv = json.bufferViews[img.bufferView];
      const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
      const src = PNG.sync.read(Buffer.from(bytes));
      const out = PNG.sync.write(resize(src, SIZE), { colorType: 6 });
      const dest = path.join(OUT, `${name}.png`);
      fs.writeFileSync(dest, out);
      console.log(`✅ ${f}: ${src.width}×${src.height} (${(bytes.length / 1024).toFixed(0)} KB) → thumbs/${name}.png ${SIZE}×${SIZE} (${(out.length / 1024).toFixed(0)} KB)`);
    } catch (err) {
      failed++;
      console.error(`❌ ${f}: ${err.message}`);
    }
  }
  if (failed) process.exit(1);
}

main();
