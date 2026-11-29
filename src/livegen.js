// livegen.js — image (+ voice) -> JPG live photo (Motion Photo)
// or short video, generated 100% in the browser.
// No uploads, no server, no deps.
//
// The technique, distilled from DanciYa's production "图片说 / 实况"
// feature (running on ciyaa.cc since 2026-11):
//
//   1. ONE pure frame function paint(ctx, t01, peaks). Every visual is
//      a function of normalized progress t01 in [0,1]: background
//      cover-crop with a slow Ken Burns push-in, legibility scrims,
//      caption, waveform revealed by progress. A still export is
//      paint(0); a video is paint(t) sampled by a recorder; a live
//      photo is paint(0) as the JPEG cover + the video embedded in
//      that same JPEG file. Design once, export anywhere.
//   2. Video = canvas.captureStream(30) video track + a WebAudio
//      MediaStreamDestination audio track, muxed by MediaRecorder.
//      Voice is an AudioBuffer started in sync with the recorder;
//      an optional background video's own sound joins the mix
//      through createMediaElementSource with three modes:
//      "voice" (bed muted), "mix" (bed at 0.55 under the voice),
//      "bed" (bed only, voice muted).
//   3. A live photo is the Google Motion Photo format: a normal JPEG
//      (full-res cover, quality 0.92) with an XMP APP1 segment that
//      carries GCamera MicroVideo markers + a Container directory,
//      and the MP4 bytes appended after the JPEG data. Any plain
//      viewer sees a photo; Google Photos / Android galleries (and
//      social apps that accept live photos) play the embedded clip.
//      It is NOT a GIF and NOT the Apple HEIC+MOV pair format.
//   4. Bitrate tiers by size (near-static picture, voice-led):
//      live 480x640 @ 700k, hd 720x960 @ 1.6M, uhd 1080x1440 @ 3M,
//      audio 64k throughout. The live-photo cover is always rendered
//      at full design resolution (1080x1440) regardless of tier, so
//      the still is sharp even when the clip is small.
//   5. The render SELF-CHECKS before it may call itself a success:
//      analyser-measured peak RMS, recorded wall time vs. expected
//      duration, and a minimum blob size. A failed check throws —
//      callers fall back (server render, retry, honest error)
//      instead of shipping a silent/broken file.
//   6. MIME is negotiated, never assumed: MP4 (Safari) first, then
//      WebM/VP9, then plain WebM (Chrome/Firefox). A live photo
//      REQUIRES an MP4-container clip; when the browser can only
//      produce WebM, exportLivePhoto throws reason 'need-mp4'
//      instead of assembling a file players would reject.

export const SIZES = { live: [480, 640], hd: [720, 960], uhd: [1080, 1440] };
export const BITRATE = { // per size tier
  live: { video: 700_000, audio: 64_000 },
  hd: { video: 1_600_000, audio: 64_000 },
  uhd: { video: 3_000_000, audio: 64_000 },
};
export const DESIGN = { w: 1080, h: 1440 };                 // paint() design space

const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm',
];

export function pickMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  return MIME_CANDIDATES.find((m) => {
    try { return MediaRecorder.isTypeSupported(m); } catch { return false; }
  }) || '';
}

export function canRecordLocally() {
  return typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    !!HTMLCanvasElement.prototype.captureStream &&
    typeof AudioContext !== 'undefined';
}

// ---------------------------------------------------------------- peaks
// n waveform peaks (0..1) from an AudioBuffer — computed once, then the
// frame function just reveals them by progress.
export function computePeaks(buffer, n = 34) {
  const data = buffer.getChannelData(0);
  const peaks = new Array(n).fill(0);
  const per = Math.max(1, Math.floor(data.length / n));
  for (let i = 0; i < n; i++) {
    let max = 0;
    const start = i * per;
    for (let j = 0; j < per; j += 16) {
      const v = Math.abs(data[start + j] || 0);
      if (v > max) max = v;
    }
    peaks[i] = Math.min(1, max * 1.15);
  }
  return peaks;
}

// ---------------------------------------------------------------- scene
// createScene({ media, title, text, brand, glyph })
//   media : { kind: 'image'|'video', el } | null   (null -> gradient)
// Returns { paint(ctx, t01, peaks), cover(ctx) }.
// paint() draws in DESIGN space; the caller scales the context.
export function createScene({ media = null, title = '', text = '', brand = 'LiveGen', glyph = '🎙' } = {}) {
  const { w: W, h: H } = DESIGN;

  function drawBackground(ctx, t01) {
    ctx.fillStyle = '#0b3d2e';
    ctx.fillRect(0, 0, W, H);
    const el = media && media.el;
    const mw = el ? (el.videoWidth || el.naturalWidth || el.width || 0) : 0;
    const mh = el ? (el.videoHeight || el.naturalHeight || el.height || 0) : 0;
    if (el && mw && mh) {
      // Ken Burns: a slow 1.04 -> 1.11 push-in over the whole piece.
      const zoom = 1.04 + 0.07 * (t01 || 0);
      const r = (W / H) * zoom, ir = mw / mh;
      let sw = mw, sh = mh, sx = 0, sy = 0;
      if (ir > r) { sw = mh * r; sx = (mw - sw) / 2; } else { sh = mw / r; sy = (mh - sh) / 2; }
      ctx.drawImage(el, sx, sy, sw, sh, 0, 0, W, H);
      return;
    }
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#0b3d2e'); g.addColorStop(1, '#1a7a4a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    for (const [x, y, r] of [[920, 180, 210], [120, 1180, 260], [980, 1250, 130]]) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.font = '300px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.fillText(glyph, W / 2, 620);
    ctx.textAlign = 'left';
  }

  function wrap(ctx, str, maxW, maxLines) {
    const lines = []; let line = '';
    for (const ch of String(str || '')) {
      if (ctx.measureText(line + ch).width > maxW && line) {
        lines.push(line); line = ch;
        if (lines.length === maxLines) return lines;
      } else line += ch;
    }
    if (line && lines.length < maxLines) lines.push(line);
    return lines;
  }

  function paint(ctx, t01, peaks) {
    const t = Math.max(0, Math.min(1, t01 || 0));
    drawBackground(ctx, t);
    // scrims keep text legible over any photo
    const gt = ctx.createLinearGradient(0, 0, 0, 300);
    gt.addColorStop(0, 'rgba(0,0,0,.42)'); gt.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gt; ctx.fillRect(0, 0, W, 300);
    const gb = ctx.createLinearGradient(0, H - 680, 0, H);
    gb.addColorStop(0, 'rgba(0,0,0,0)'); gb.addColorStop(1, 'rgba(0,0,0,.62)');
    ctx.fillStyle = gb; ctx.fillRect(0, H - 680, W, H);
    // header: brand + LIVE pill
    ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
    ctx.font = '700 54px system-ui, sans-serif';
    ctx.fillText(brand, 64, 118);
    const pill = '图片说 · LIVE';
    ctx.font = '700 36px system-ui, sans-serif';
    const pw = ctx.measureText(pill).width + 52;
    ctx.fillStyle = 'rgba(0,0,0,.38)';
    if (typeof ctx.roundRect === 'function') { ctx.beginPath(); ctx.roundRect(W - 64 - pw, 62, pw, 64, 32); ctx.fill(); }
    else ctx.fillRect(W - 64 - pw, 62, pw, 64);
    ctx.fillStyle = '#fff';
    ctx.fillText(pill, W - 64 - pw + 26, 106);
    // caption
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 12;
    ctx.fillStyle = '#fff';
    ctx.font = '800 76px system-ui, sans-serif';
    wrap(ctx, title, 952, 2).forEach((ln, i) => ctx.fillText(ln, 64, 880 + i * 94));
    ctx.font = '500 42px system-ui, sans-serif';
    wrap(ctx, text, 952, 3).forEach((ln, i) => ctx.fillText(ln, 64, 1080 + i * 58));
    ctx.shadowBlur = 0;
    // waveform: bars revealed up to progress, played part is bright
    if (peaks && peaks.length) {
      const n = peaks.length, bw = 952 / n, base = 1300, maxBar = 120;
      for (let i = 0; i < n; i++) {
        const h = Math.max(6, peaks[i] * maxBar);
        const played = i / n <= t;
        ctx.fillStyle = played ? '#ffd84d' : 'rgba(255,255,255,.45)';
        const x = 64 + i * bw + bw * 0.22, wbar = bw * 0.56;
        if (typeof ctx.roundRect === 'function') { ctx.beginPath(); ctx.roundRect(x, base - h, wbar, h, wbar / 2); ctx.fill(); }
        else ctx.fillRect(x, base - h, wbar, h);
      }
    }
    // progress hairline
    ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(0, H - 8, W, 8);
    ctx.fillStyle = '#ffd84d'; ctx.fillRect(0, H - 8, W * t, 8);
  }

  return { paint, design: DESIGN };
}

// ------------------------------------------------------------- exporters
// exportVideo({ scene, voice, bed, size, onProgress }) -> { blob, type, duration }
//   voice : AudioBuffer (the narration / recording) — sets the duration
//   bed   : { el: HTMLVideoElement, mode: 'voice'|'mix'|'bed' } | null
// Throws Error with a machine-readable .reason when the self-check
// fails ('silent' | 'short' | 'tiny' | 'unsupported' | ...).
export async function exportVideo({ scene, voice, bed = null, size = 'live', onProgress = null, audioCtx = null }) {
  if (!canRecordLocally()) { const e = new Error('MediaRecorder/captureStream unavailable'); e.reason = 'unsupported'; throw e; }
  if (!voice || !voice.duration) { const e = new Error('voice buffer empty'); e.reason = 'voice-empty'; throw e; }
  const ac = audioCtx || new AudioContext();
  try { await ac.resume(); } catch { /* headless may keep it suspended; checks below catch a dead render */ }
  const [vw, vh] = SIZES[size] || SIZES.live;
  const cv = document.createElement('canvas');
  cv.width = vw; cv.height = vh;
  const ctx2 = cv.getContext('2d');
  const peaks = computePeaks(voice);
  const mode = bed ? (bed.mode || 'mix') : 'voice';

  const dest = ac.createMediaStreamDestination();
  const bus = ac.createGain(); bus.gain.value = 1;
  const analyser = ac.createAnalyser(); analyser.fftSize = 512;
  bus.connect(analyser); analyser.connect(dest);

  const src = ac.createBufferSource(); src.buffer = voice;
  const vGain = ac.createGain(); vGain.gain.value = mode === 'bed' ? 0 : 1;
  src.connect(vGain); vGain.connect(bus); vGain.connect(ac.destination);

  let bedGain = null, bedEl = null;
  if (bed && bed.el && mode !== 'voice') {
    bedEl = bed.el;
    // Route the element into THIS context once; after that its sound
    // only exists inside the graph, so unmuting it is safe.
    if (!bedEl.__lgSrc || bedEl.__lgSrc.ac !== ac) bedEl.__lgSrc = { ac, node: ac.createMediaElementSource(bedEl) };
    bedGain = ac.createGain();
    bedGain.gain.value = mode === 'mix' ? 0.55 : 1;
    bedEl.__lgSrc.node.connect(bedGain); bedGain.connect(bus);
    bedEl.muted = false; bedEl.volume = 1;
    try { bedEl.currentTime = 0; } catch { /* noop */ }
    try { await bedEl.play(); } catch { /* silent bed is not fatal */ }
  } else if (bed && bed.el) {
    bedEl = bed.el; bedEl.muted = true;
    try { bedEl.currentTime = 0; await bedEl.play(); } catch { /* noop */ }
  }

  const stream = new MediaStream([
    ...cv.captureStream(30).getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);
  const mime = pickMime();
  const tier = BITRATE[size] || BITRATE.live;
  const rec = new MediaRecorder(stream, mime
    ? { mimeType: mime, videoBitsPerSecond: tier.video, audioBitsPerSecond: tier.audio }
    : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res) => { rec.onstop = res; });

  const dur = Math.max(0.3, voice.duration);
  const paintFrame = (t01) => {
    ctx2.save();
    ctx2.setTransform(vw / DESIGN.w, 0, 0, vh / DESIGN.h, 0, 0);
    scene.paint(ctx2, t01, peaks);
    ctx2.restore();
  };
  const tdata = new Uint8Array(analyser.fftSize);
  let peakRms = 0, raf = 0;
  const wall0 = performance.now();
  const t0 = ac.currentTime + 0.06;
  const draw = () => {
    const el = Math.max(ac.currentTime - t0, (performance.now() - wall0) / 1000);
    const t01 = Math.max(0, Math.min(1, el / dur));
    paintFrame(t01);
    analyser.getByteTimeDomainData(tdata);
    let sum = 0;
    for (let i = 0; i < tdata.length; i += 2) { const v = (tdata[i] - 128) / 128; sum += v * v; }
    const rms = Math.sqrt(sum / (tdata.length / 2));
    if (rms > peakRms) peakRms = rms;
    if (onProgress) onProgress(Math.round(t01 * 100));
    if (el < dur + 0.4) raf = requestAnimationFrame(draw);
  };

  const startedAt = performance.now();
  try {
    rec.start(250);
    raf = requestAnimationFrame(draw);
    src.start(t0);
    await new Promise((res) => { src.onended = res; setTimeout(res, (dur + 4) * 1000); });
    cancelAnimationFrame(raf);
    paintFrame(1); // hold the final frame briefly, like a live photo settling
    await new Promise((r) => setTimeout(r, 350));
    rec.stop();
    await stopped;
  } finally {
    cancelAnimationFrame(raf);
    try { src.stop(); } catch { /* noop */ }
    try { if (rec.state !== 'inactive') rec.stop(); } catch { /* noop */ }
    try { if (bedGain) bedGain.disconnect(); } catch { /* noop */ }
    if (bedEl) { try { bedEl.pause(); bedEl.muted = true; } catch { /* noop */ } }
  }

  const type = (mime || rec.mimeType || 'video/webm').split(';')[0];
  const blob = new Blob(chunks, { type });
  const recordedSecs = (performance.now() - startedAt) / 1000;
  // Self-check: never hand back a silent or truncated file as success.
  if (peakRms < 0.015) { const e = new Error(`rendered audio is silent (peak RMS ${peakRms.toFixed(3)})`); e.reason = 'silent'; throw e; }
  if (recordedSecs < dur * 0.7) { const e = new Error(`recording stopped early (${recordedSecs.toFixed(1)}s of ${dur.toFixed(1)}s)`); e.reason = 'short'; throw e; }
  if (blob.size < 8000) { const e = new Error(`output suspiciously small (${blob.size} bytes)`); e.reason = 'tiny'; throw e; }
  return { blob, type, duration: dur, peaks };
}

// ------------------------------------------------------- live photo
// A JPG live photo (Google Motion Photo): JPEG cover + XMP markers
// + the MP4 clip appended after the JPEG data. The video offset in
// the XMP counts from the END of the file (MicroVideoOffset), and
// the Container directory repeats it as the MotionPhoto item length.

function motionXmp(mp4Length) {
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="LiveGen">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:GCamera="http://ns.google.com/photos/1.0/camera/"
    xmlns:Container="http://ns.google.com/photos/1.0/container/"
    xmlns:Item="http://ns.google.com/photos/1.0/container/item/"
    GCamera:MicroVideo="1"
    GCamera:MicroVideoVersion="1"
    GCamera:MicroVideoOffset="${mp4Length}"
    GCamera:MicroVideoPresentationTimestampUs="0">
   <Container:Directory>
    <rdf:Seq>
     <rdf:li rdf:parseType="Resource">
      <Item:Mime>image/jpeg</Item:Mime>
      <Item:Semantic>Primary</Item:Semantic>
      <Item:Length>0</Item:Length>
      <Item:Padding>0</Item:Padding>
     </rdf:li>
     <rdf:li rdf:parseType="Resource">
      <Item:Mime>video/mp4</Item:Mime>
      <Item:Semantic>MotionPhoto</Item:Semantic>
      <Item:Length>${mp4Length}</Item:Length>
      <Item:Padding>0</Item:Padding>
     </rdf:li>
    </rdf:Seq>
   </Container:Directory>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;
}

// assembleMotionPhoto(jpegBlob, mp4Blob) -> Blob(image/jpeg)
// Inserts the XMP as an APP1 segment right after the JPEG SOI and
// appends the MP4 bytes untouched.
export async function assembleMotionPhoto(jpegBlob, mp4Blob) {
  const jpg = new Uint8Array(await jpegBlob.arrayBuffer());
  const mp4 = new Uint8Array(await mp4Blob.arrayBuffer());
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) { const e = new Error('cover is not a JPEG'); e.reason = 'not-jpeg'; throw e; }
  const enc = new TextEncoder();
  const ns = enc.encode('http://ns.adobe.com/xap/1.0/\0');
  const xmp = enc.encode(motionXmp(mp4.length));
  const segLen = 2 + ns.length + xmp.length; // length field includes itself
  if (segLen > 65535) { const e = new Error('XMP segment too large'); e.reason = 'xmp-large'; throw e; }
  const app1 = new Uint8Array(2 + segLen);
  app1[0] = 0xff; app1[1] = 0xe1;
  app1[2] = (segLen >> 8) & 0xff; app1[3] = segLen & 0xff;
  app1.set(ns, 4); app1.set(xmp, 4 + ns.length);
  return new Blob([jpg.subarray(0, 2), app1, jpg.subarray(2), mp4], { type: 'image/jpeg' });
}

// parseLivePhoto(blob) -> { jpeg: Blob, mp4: Blob|null, offset }
// Inverse of assembleMotionPhoto — used by the demo to preview the
// embedded clip and by tests to verify the file byte-for-byte.
export async function parseLivePhoto(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const head = new TextDecoder('latin1').decode(buf.subarray(0, Math.min(buf.length, 128 * 1024)));
  const m = head.match(/MicroVideoOffset="(\d+)"/);
  if (!m) return { jpeg: blob, mp4: null, offset: 0 };
  const offset = parseInt(m[1], 10);
  const start = buf.length - offset;
  return {
    jpeg: new Blob([buf.subarray(0, start)], { type: 'image/jpeg' }),
    mp4: offset > 0 ? new Blob([buf.subarray(start)], { type: 'video/mp4' }) : null,
    offset,
  };
}

// exportLivePhoto({ scene, voice, bed, size, onProgress, audioCtx })
//   -> { blob, type:'image/jpeg', duration, jpegSize, mp4Size }
// Renders the clip with exportVideo (MP4 container required), paints
// the cover at FULL design resolution (1080x1440, JPEG q0.92) so the
// still stays sharp, then assembles the Motion Photo file.
export async function exportLivePhoto({ scene, voice, bed = null, size = 'hd', onProgress = null, audioCtx = null }) {
  const out = await exportVideo({ scene, voice, bed, size, onProgress, audioCtx });
  const container = (out.blob.type || out.type || '');
  if (!container.includes('mp4')) {
    const e = new Error(`live photo needs an MP4 clip, this browser produced ${container || 'unknown'} — use the video export or a server render instead`);
    e.reason = 'need-mp4'; throw e;
  }
  const cv = document.createElement('canvas');
  cv.width = DESIGN.w; cv.height = DESIGN.h;
  scene.paint(cv.getContext('2d'), 0, out.peaks);
  const jpeg = await new Promise((res) => cv.toBlob(res, 'image/jpeg', 0.92));
  if (!jpeg) { const e = new Error('cover render failed'); e.reason = 'cover'; throw e; }
  const blob = await assembleMotionPhoto(jpeg, out.blob);
  return { blob, type: 'image/jpeg', duration: out.duration, jpegSize: jpeg.size, mp4Size: out.blob.size };
}

// --------------------------------------------------------------- helpers
export function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ kind: 'image', el: img, url });
    img.onerror = reject;
    img.src = url;
  });
}

export function loadVideoFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    el.src = url; el.muted = true; el.loop = true; el.playsInline = true; el.preload = 'auto';
    el.onloadedmetadata = () => resolve({ kind: 'video', el, url });
    el.onerror = reject;
  });
}

export async function decodeAudioFile(ac, file) {
  const ab = await file.arrayBuffer();
  return ac.decodeAudioData(ab);
}

// Record the microphone into an AudioBuffer (via MediaRecorder+decode).
export function recordMic(ac) {
  let mr = null; const chunks = [];
  return {
    async start() {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mr = new MediaRecorder(stream);
      mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      mr.start(250);
      this._stream = stream;
    },
    async stop() {
      if (!mr) return null;
      const done = new Promise((res) => { mr.onstop = res; });
      mr.stop(); await done;
      this._stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
      return ac.decodeAudioData(await blob.arrayBuffer());
    },
  };
}

// A tiny synthesized "voice" (three-note chime) rendered offline —
// lets anyone try the full pipeline with zero permissions granted.
export async function synthDemoVoice() {
  const sr = 44100, dur = 2.4;
  const oc = new OfflineAudioContext(1, sr * dur, sr);
  const notes = [523.25, 659.25, 783.99]; // C5 E5 G5
  notes.forEach((f, i) => {
    const o = oc.createOscillator(), g = oc.createGain();
    o.type = 'sine'; o.frequency.value = f;
    const t = 0.15 + i * 0.7;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.5, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
    o.connect(g); g.connect(oc.destination);
    o.start(t); o.stop(t + 0.7);
  });
  return oc.startRendering();
}
