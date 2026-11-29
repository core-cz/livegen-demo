import { encodeGif } from '../src/gif-encoder.js';
const W = 96, H = 72, N = 6;
const frames = [];
for (let f = 0; f < N; f++) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    d[i] = Math.floor(255 * x / W); d[i+1] = Math.floor(255 * y / H); d[i+2] = 128 + f * 20; d[i+3] = 255;
  }
  frames.push(d);
}
const blob = encodeGif(frames, W, H, { delays: 8, loop: 0 });
const buf = new Uint8Array(await blob.arrayBuffer());
const head = String.fromCharCode(...buf.slice(0, 6));
console.log('head=', head, 'size=', buf.length, 'trailer=', buf[buf.length-1].toString(16));
if (head !== 'GIF89a') throw new Error('bad magic');
if (buf[buf.length-1] !== 0x3b) throw new Error('bad trailer');
// count image descriptors 0x2C at block level is unreliable in compressed data; just check NETSCAPE ext exists
const s = Buffer.from(buf).toString('latin1');
console.log('netscape=', s.includes('NETSCAPE2.0'));
console.log('GIF-TEST-OK');
