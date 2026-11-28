/**
 * Gera os ícones PNG do PWA (sem dependências): coração creme sobre degradê vinho.
 * Uso: npm run icons   → web/public/icons/*.png
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = 'web/public/icons';
mkdirSync(OUT, { recursive: true });

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const WINE = [92, 18, 45];
const ROSE = [184, 58, 96];
const CREAM = [255, 244, 238];
const BLUSH = [255, 214, 226];

/** Coração implícito: (x²+y²−1)³ − x²y³ ≤ 0 */
const inHeart = (x, y) => {
  const a = x * x + y * y - 1;
  return a * a * a - x * x * y * y * y <= 0;
};

/**
 * @param size       lado em px
 * @param heartScale fração do lado ocupada pelo coração
 * @param bg         'gradient' | 'none'
 * @param mono       coração branco puro (badge)
 */
function render(size, { heartScale = 0.56, bg = 'gradient', mono = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const SS = 4; // supersampling 4×4 para bordas suaves
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let cover = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const u = (px + (sx + 0.5) / SS) / size - 0.5;
          const v = (py + (sy + 0.5) / SS) / size - 0.5;
          // coração ocupa ~2.3 unidades de largura; centraliza levemente acima do meio óptico
          const k = 2.45 / heartScale;
          if (inHeart(u * k, -(v * k) + 0.18)) cover++;
        }
      const a = cover / (SS * SS);
      const t = py / size;
      const i = (py * size + px) * 4;
      let base = bg === 'gradient' ? mix(WINE, ROSE, Math.min(1, (px / size) * 0.4 + t * 0.8)) : null;
      // brilho suave no canto superior
      if (base) {
        const d = Math.hypot(px / size - 0.3, py / size - 0.2);
        base = mix(base, [255, 255, 255], Math.max(0, 0.1 - d * 0.16));
      }
      const heart = mono ? [255, 255, 255] : mix(CREAM, BLUSH, t);
      if (base) {
        const c = mix(base, heart, a);
        buf.set([c[0], c[1], c[2], 255].map(Math.round), i);
      } else {
        buf.set([...heart.map(Math.round), Math.round(a * 255)], i);
      }
    }
  }
  return png(size, size, buf);
}

const icons = [
  ['icon-192.png', 192, {}],
  ['icon-512.png', 512, {}],
  ['maskable-512.png', 512, { heartScale: 0.42 }], // zona segura de 80%
  ['apple-touch-icon.png', 180, { heartScale: 0.5 }],
  ['favicon-32.png', 32, { heartScale: 0.7 }],
  ['badge-96.png', 96, { bg: 'none', mono: true, heartScale: 0.8 }],
];
for (const [name, size, opts] of icons) {
  writeFileSync(`${OUT}/${name}`, render(size, opts));
  console.log(`✓ ${OUT}/${name}`);
}
