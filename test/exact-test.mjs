import { encodeGif } from '../src/gif-encoder.js';
import { writeFileSync } from 'node:fs';
// 200 source colors with distinct 5-bit bins, random arrangement:
// <=256 colors total, but random order forces the LZW dictionary past
// 4096 entries -> exercises the clear/reset path. Decode must be exact.
let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const bins = new Set(); const colors = [];
while (colors.length < 200) {
  const r5 = Math.floor(rnd() * 32), g5 = Math.floor(rnd() * 32), b5 = Math.floor(rnd() * 32);
  const bin = (r5 << 10) | (g5 << 5) | b5;
  if (bins.has(bin)) continue;
  bins.add(bin);
  const ex = (v) => (v << 3) | (v >> 2);
  colors.push([ex(r5), ex(g5), ex(b5)]);
}
const W = 96, H = 72;
const frames = [];
for (let f = 0; f < 3; f++) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let p = 0; p < W * H; p++) {
    const c = colors[Math.floor(rnd() * colors.length)];
    d[p * 4] = c[0]; d[p * 4 + 1] = c[1]; d[p * 4 + 2] = c[2]; d[p * 4 + 3] = 255;
  }
  frames.push(d);
}
const blob = encodeGif(frames, W, H, { delays: 8 });
writeFileSync(new URL('./exact.gif', import.meta.url), new Uint8Array(await blob.arrayBuffer()));
writeFileSync(new URL('./exact-expected.json', import.meta.url),
  JSON.stringify(frames.map((d) => Array.from(d))));
console.log('written', blob.size);
