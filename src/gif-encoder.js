// gif-encoder.js — a compact, dependency-free GIF89a encoder.
//
// encodeGif(frames, width, height, { delays, loop }) -> Blob
//   frames : Array<Uint8ClampedArray>  RGBA pixels, width*height*4 each
//   delays : per-frame delay in centiseconds (number or array)
//   loop   : 0 = forever (NETSCAPE2.0)
//
// Palette strategy: one global 256-color table built from a 5-bit-per-
// channel histogram sampled across all frames (popularity), then every
// pixel is mapped through a precomputed 32768-entry bin->index table.
// Good enough for photos at demo scale, fast, and fully deterministic.
//
// LZW: classic variable-length-code encoder, dictionary reset at 4096.

function buildPalette(frames, width, height) {
  const hist = new Uint32Array(32768);
  const npix = width * height;
  const step = Math.max(1, Math.floor(npix / 16384)); // ~16k samples/frame
  for (const f of frames) {
    for (let p = 0; p < npix; p += step) {
      const i = p * 4;
      const bin = ((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3);
      hist[bin]++;
    }
  }
  const bins = [];
  for (let b = 0; b < 32768; b++) if (hist[b]) bins.push(b);
  bins.sort((a, b2) => hist[b2] - hist[a]);
  const palette = new Uint8Array(256 * 3);
  const top = bins.slice(0, 256);
  const expand = (v5) => (v5 << 3) | (v5 >> 2);
  top.forEach((bin, idx) => {
    palette[idx * 3] = expand((bin >> 10) & 31);
    palette[idx * 3 + 1] = expand((bin >> 5) & 31);
    palette[idx * 3 + 2] = expand(bin & 31);
  });
  // bin -> nearest palette index (by squared distance in RGB)
  const binMap = new Uint8Array(32768);
  for (let b = 0; b < 32768; b++) {
    const r = expand((b >> 10) & 31), g = expand((b >> 5) & 31), bl = expand(b & 31);
    let best = 0, bestD = Infinity;
    for (let idx = 0; idx < top.length; idx++) {
      const dr = r - palette[idx * 3], dg = g - palette[idx * 3 + 1], db = bl - palette[idx * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; best = idx; if (d === 0) break; }
    }
    binMap[b] = best;
  }
  return { palette, binMap };
}

function lzwEncode(indices, minCodeSize) {
  const out = [];
  let cur = 0, curBits = 0;
  const emit = (code, size) => {
    cur |= code << curBits;
    curBits += size;
    while (curBits >= 8) { out.push(cur & 0xff); cur >>= 8; curBits -= 8; }
  };
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let dict, next, codeSize;
  const reset = () => { dict = new Map(); next = eoi + 1; codeSize = minCodeSize + 1; };
  reset();
  emit(clear, codeSize);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const existing = dict.get(key);
    if (existing !== undefined) { prefix = existing; continue; }
    emit(prefix, codeSize);
    if (next < 4096) {
      dict.set(key, next++);
      if (next - 1 === (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      // Table full (codes run 0..4095): clear and start over, the
      // decoder does the same when it reads the clear code.
      emit(clear, codeSize);
      reset();
    }
    prefix = k;
  }
  emit(prefix, codeSize);
  emit(eoi, codeSize);
  if (curBits > 0) out.push(cur & 0xff);
  return out;
}

export function encodeGif(frames, width, height, opts = {}) {
  const delays = opts.delays ?? 10;
  const loop = opts.loop ?? 0;
  const { palette, binMap } = buildPalette(frames, width, height);
  const bytes = [];
  const push = (...vals) => { for (const v of vals) bytes.push(v & 0xff); };
  const pushStr = (s) => { for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i)); };

  pushStr('GIF89a');
  push(width & 0xff, width >> 8, height & 0xff, height >> 8, 0xf7, 0, 0);
  for (let i = 0; i < 256 * 3; i++) bytes.push(palette[i]);
  // NETSCAPE2.0 looping extension
  push(0x21, 0xff, 11); pushStr('NETSCAPE2.0');
  push(3, 1, loop & 0xff, (loop >> 8) & 0xff, 0);

  const npix = width * height;
  const indices = new Uint8Array(npix);
  frames.forEach((f, fi) => {
    const delay = Array.isArray(delays) ? delays[fi] : delays;
    // Graphic Control Extension (disposal = 1, no transparency)
    push(0x21, 0xf9, 4, 0x04, delay & 0xff, (delay >> 8) & 0xff, 0, 0);
    // Image Descriptor
    push(0x2c, 0, 0, 0, 0, width & 0xff, width >> 8, height & 0xff, height >> 8, 0);
    for (let p = 0; p < npix; p++) {
      const i = p * 4;
      indices[p] = binMap[((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3)];
    }
    const data = lzwEncode(indices, 8);
    bytes.push(8); // LZW minimum code size
    for (let s = 0; s < data.length; s += 255) {
      const chunk = data.slice(s, s + 255);
      bytes.push(chunk.length, ...chunk);
    }
    bytes.push(0); // block terminator
  });
  bytes.push(0x3b);
  return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
}
