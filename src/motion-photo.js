// motion-photo.js — JPG live photo (Android Motion Photo) packaging,
// ported byte-for-byte from DanciYa's production implementation
// (web-76, running on ciyaa.cc). Pure byte work: no DOM, no library,
// no transcode — runs in the browser and in Node alike.
//
// The layout is byte-aligned with real CapCut (剪映) live-photo
// exports — the files Android galleries and Weibo actually
// recognize as live photos:
//   SOI | APP1 Exif (width/height/orientation ONLY — no Make/Model;
//   an ExifIFD UserComment carrying the oplus JSON) | APP1 XMP
//   (GCamera + OpCamera + Container) | APP0 JFIF | APP2 ICC |
//   APP2 MPF (a single Primary entry) | image data, EOI | MP4
//   glued right after the EOI with zero padding.
// The video is normalized first: its moov gains the udta/meta(mdta)
// block OEM parsers look for (with the SAME oplus JSON in
// LvMetaInfo), and its ftyp is rebuilt to the isom/iso2/<codec>/mp41
// brands (a QuickTime-style ftyp makes several galleries skip the
// file).
//
// Why all of this is necessary: a naive writer (XMP with only
// MicroVideo markers straight after SOI, no EXIF/MPF, no video
// normalization) produces a file Weibo accepts but NO Android
// gallery recognizes as a live photo. That was DanciYa's web-60
// writer; web-76 replaced it with this. Do not simplify it back.
//
// buildMotionPhoto(jpegBytes, mp4Bytes)
//   -> { bytes, videoLen, primaryLen }
//   jpegBytes/mp4Bytes: ArrayBuffer or Uint8Array.
//   bytes: the complete .jpg file (Uint8Array).

const mpEnc = new TextEncoder();
function mpConcat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function mpFourcc(u8, off) { return String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]); }
function mpU32(u8, off) { return new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(off); }
const MP_CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "dinf", "edts", "udta"]);
function mpReadBoxes(u8, start, end) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const list = [];
  let off = start || 0;
  const lim = end == null ? u8.length : end;
  while (off + 8 <= lim) {
    let size = dv.getUint32(off);
    const type = mpFourcc(u8, off + 4);
    let header = 8;
    if (size === 1) { size = Number(dv.getBigUint64(off + 8)); header = 16; }
    else if (size === 0) size = lim - off;
    if (size < header || off + size > lim) break;
    list.push({ type, offset: off, size, header, dataOffset: off + header });
    off += size;
  }
  return list;
}
function mpWalkBoxes(u8, start, end, visit) {
  for (const b of mpReadBoxes(u8, start, end)) {
    visit(b);
    if (MP_CONTAINERS.has(b.type)) mpWalkBoxes(u8, b.dataOffset, b.offset + b.size, visit);
  }
}
function mpShiftChunks(out, from, delta) {
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  mpWalkBoxes(out, from, out.length, (b) => {
    if (b.type !== "stco" && b.type !== "co64") return;
    const n = dv.getUint32(b.dataOffset + 4);
    const step = b.type === "stco" ? 4 : 8;
    if (b.dataOffset + 8 + n * step > b.offset + b.size) return;
    for (let i = 0; i < n; i++) {
      const at = b.dataOffset + 8 + i * step;
      if (b.type === "stco") dv.setUint32(at, dv.getUint32(at) + delta);
      else dv.setBigUint64(at, dv.getBigUint64(at) + BigInt(delta));
    }
  });
}
// --- video: canonical ftyp ---
function mpSampleEntryTag(mp4) {
  let tag = "avc1";
  mpWalkBoxes(mp4, 0, mp4.length, (b) => {
    if (b.type === "stsd") {
      const four = mpFourcc(mp4, b.dataOffset + 12);
      if (["avc1", "avc3", "hvc1", "hev1", "vp09", "av01"].includes(four)) tag = four;
    }
  });
  return tag;
}
function mpWriteFtyp(buf, size, codec) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  dv.setUint32(0, size);
  buf[4] = 0x66; buf[5] = 0x74; buf[6] = 0x79; buf[7] = 0x70;
  dv.setUint32(8, 0x69736f6d);
  dv.setUint32(12, 0x00000200);
  const brands = ["isom", "iso2", codec, "mp41"];
  let p = 16;
  for (const b of brands) {
    if (p + 4 > size) break;
    dv.setUint32(p, (b.charCodeAt(0) << 24) | (b.charCodeAt(1) << 16) | (b.charCodeAt(2) << 8) | b.charCodeAt(3));
    p += 4;
  }
}
function mpCanonicalFtyp(mp4) {
  if (mp4.length < 16 || mpFourcc(mp4, 4) !== "ftyp") return mp4;
  const size = mpU32(mp4, 0);
  if (size < 16 || size > mp4.length) return mp4;
  if (size === 32 && mpFourcc(mp4, 8) === "isom") {
    const compat = [mpFourcc(mp4, 16), mpFourcc(mp4, 20), mpFourcc(mp4, 24), mpFourcc(mp4, 28)];
    if (compat.includes("isom") && (compat.includes("mp41") || compat.includes("mp42"))) return mp4;
  }
  let consume = 0;
  if (size + 8 <= mp4.length && mpU32(mp4, size) === 8) {
    const t = mpFourcc(mp4, size + 4);
    if (t === "wide" || t === "free") consume = 8;
  }
  const WANT = 32;
  if (size === WANT && !consume) {
    const out = mp4.slice();
    mpWriteFtyp(out, WANT, mpSampleEntryTag(mp4));
    return out;
  }
  if (size > WANT) return mp4;
  const avail = size + consume;
  const delta = WANT - avail;
  const out = new Uint8Array(mp4.length + delta);
  mpWriteFtyp(out, WANT, mpSampleEntryTag(mp4));
  out.set(mp4.subarray(avail), WANT);
  if (delta !== 0) mpShiftChunks(out, WANT, delta);
  return out;
}
// --- video: udta/meta(mdta) with the OEM keys ---
const MP_UDTA_KEYS = ["DreaminaMetaInfo", "Hw", "LvMetaInfo", "bitrate", "maxrate", "te_is_reencode", "encoder"];
function mpW32(b, o, v) { b[o] = (v >>> 24) & 0xff; b[o + 1] = (v >>> 16) & 0xff; b[o + 2] = (v >>> 8) & 0xff; b[o + 3] = v & 0xff; }
function mpMkBox(type, parts) {
  const body = mpConcat(parts);
  const out = new Uint8Array(8 + body.length);
  mpW32(out, 0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}
function mpBuildMeta(metaJson) {
  const values = ["{}", "1", metaJson, "6000000", "30000000", "1", "Lavf59.37.100"];
  const hdlrBody = new Uint8Array(25);
  hdlrBody.set(mpEnc.encode("mdta"), 8);
  const hdlr = mpMkBox("hdlr", [hdlrBody]);
  const keyParts = [];
  for (const n of MP_UDTA_KEYS) {
    const raw = mpEnc.encode(n);
    const b = new Uint8Array(8 + raw.length);
    mpW32(b, 0, b.length);
    b.set(mpEnc.encode("mdta"), 4);
    b.set(raw, 8);
    keyParts.push(b);
  }
  const kHead = new Uint8Array(8);
  mpW32(kHead, 4, MP_UDTA_KEYS.length);
  const keys = mpMkBox("keys", [kHead].concat(keyParts));
  const entries = values.map((v, i) => {
    const val = mpEnc.encode(v);
    const data = new Uint8Array(16 + val.length);
    mpW32(data, 0, data.length);
    data.set(mpEnc.encode("data"), 4);
    mpW32(data, 8, 1);
    mpW32(data, 12, 0);
    data.set(val, 16);
    const out = new Uint8Array(8 + data.length);
    mpW32(out, 0, out.length);
    mpW32(out, 4, i + 1);
    out.set(data, 8);
    return out;
  });
  const ilst = mpMkBox("ilst", entries);
  return mpMkBox("meta", [new Uint8Array(4), hdlr, keys, ilst]);
}
function mpInjectUdta(mp4, metaJson) {
  const boxes = mpReadBoxes(mp4, 0, mp4.length);
  const moov = boxes.find((b) => b.type === "moov");
  if (!moov) return mp4;
  const kids = mpReadBoxes(mp4, moov.dataOffset, moov.offset + moov.size);
  const existing = kids.find((b) => b.type === "udta");
  let keep = [];
  if (existing) {
    const inner = mpReadBoxes(mp4, existing.dataOffset, existing.offset + existing.size);
    const ours = inner.some((b) => b.type === "meta" && mpFourcc(mp4, b.offset + 28) === "mdta");
    if (ours) return mp4;
    keep = inner.filter((b) => b.type !== "meta").map((b) => mp4.subarray(b.offset, b.offset + b.size));
  }
  const udta = mpMkBox("udta", keep.concat([mpBuildMeta(metaJson)]));
  const insertAt = existing ? existing.offset : moov.offset + moov.size;
  const removeLen = existing ? existing.size : 0;
  const moovBody = mpConcat([
    mp4.subarray(moov.dataOffset, insertAt),
    udta,
    mp4.subarray(insertAt + removeLen, moov.offset + moov.size),
  ]);
  const newMoov = new Uint8Array(8 + moovBody.length);
  mpW32(newMoov, 0, newMoov.length);
  for (let i = 0; i < 4; i++) newMoov[4 + i] = "moov".charCodeAt(i);
  newMoov.set(moovBody, 8);
  const out = mpConcat([mp4.subarray(0, moov.offset), newMoov, mp4.subarray(moov.offset + moov.size)]);
  const delta = newMoov.length - moov.size;
  if (delta !== 0 && boxes.some((b) => b.type === "mdat" && b.offset > moov.offset)) mpShiftChunks(out, moov.offset, delta);
  return out;
}
// --- JPEG: EXIF (Android profile) + segment surgery ---
function mpU16(v) { return [(v >> 8) & 0xff, v & 0xff]; }
function mpU32b(v) { return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]; }
function mpPackIfd(entries, start) {
  const sorted = entries.slice().sort((a, b) => a.tag - b.tag);
  const ifdLen = 2 + sorted.length * 12 + 4;
  let cursor = start + ifdLen;
  const ifd = [], values = [];
  ifd.push(...mpU16(sorted.length));
  for (const e of sorted) {
    if (e.raw.length <= 4) {
      const pad = new Uint8Array(4);
      pad.set(e.raw);
      ifd.push(...mpU16(e.tag), ...mpU16(e.type), ...mpU32b(e.count), ...pad);
    } else {
      ifd.push(...mpU16(e.tag), ...mpU16(e.type), ...mpU32b(e.count), ...mpU32b(cursor));
      values.push(...e.raw);
      if (e.raw.length & 1) values.push(0);
      cursor = start + ifdLen + values.length;
    }
  }
  ifd.push(...mpU32b(0));
  return { ifd: Uint8Array.from(ifd), values: Uint8Array.from(values) };
}
function mpHex4() { return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0"); }
function mpOplusVideoId() { return mpHex4() + mpHex4() + "-" + mpHex4() + "-" + mpHex4() + "-" + mpHex4() + "-" + mpHex4() + mpHex4() + mpHex4(); }
// The vendor JSON written both into the EXIF UserComment and the
// video's LvMetaInfo - the two must be identical.
function mpOplusMetaJson(videoId) {
  return JSON.stringify({
    data: {
      appVersion: "21.8.0", capabilityName: "live_photo_export", did: "iqpwrewueeoqtqro",
      editSource: "", editType: "edit", effect_id: "live_photo_export", effect_type: "tool",
      enterFrom: "", exportType: "export", extendTemplateId: "", extendTemplateType: 0,
      firstLaunchMethod: "enter_launch", global_data_for_metadata_write: "", infoStickerId: "",
      is_ai_template_recreation: 0, launchMode: "launch", lock_cnt_list: "", movie3dTextTemplateId: "",
      oplustag: 8388608, os: "android", product: "lv", room_id: "", slowMotion: "none",
      stickerId: "", templateId: "", theme_params: "", transferMethod: "", uid: "uwiewtyewqwyiiqi",
      videoEffectId: "", videoId,
      videoParams: { st: 0, ef: 0, be: 0, tx: 0, mu: 0, ft: 0, te: 0, re: 0, ma: 0, v: 0, me: 0, vs: 0, sp: 0 },
    },
    has_cover: "0", oplustag: 8388608, source_type: "douyin_beauty_me",
  });
}
function mpBuildAndroidExif(w, h, metaJson) {
  const SHORT = (tag, v) => ({ tag, type: 3, count: 1, raw: Uint8Array.from(mpU16(v)) });
  const LONG = (tag, v) => ({ tag, type: 4, count: 1, raw: Uint8Array.from(mpU32b(v)) });
  const BYTES = (tag, arr) => ({ tag, type: 7, count: arr.length, raw: Uint8Array.from(arr) });
  const exifEntries = [
    SHORT(0x9208, 0),
    BYTES(0x9286, [...mpEnc.encode("ASCII\0\0\0"), ...mpEnc.encode(metaJson)]),
  ];
  let ifd0 = [LONG(0x0100, w), LONG(0x0101, h), LONG(0x8769, 0), SHORT(0x0112, 1)];
  let p0 = mpPackIfd(ifd0, 8);
  const exifStart = 8 + p0.ifd.length + p0.values.length;
  ifd0 = ifd0.map((e) => (e.tag === 0x8769 ? LONG(0x8769, exifStart) : e));
  p0 = mpPackIfd(ifd0, 8);
  const p1 = mpPackIfd(exifEntries, exifStart);
  return new Uint8Array([0x4d, 0x4d, 0x00, 0x2a, ...mpU32b(8), ...p0.ifd, ...p0.values, ...p1.ifd, ...p1.values]);
}
const MP_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
function mpJpegSize(jpeg) {
  let pos = 2;
  while (pos + 9 <= jpeg.length) {
    if (jpeg[pos] !== 0xff) break;
    const marker = jpeg[pos + 1];
    if (MP_SOF.has(marker)) return [(jpeg[pos + 7] << 8) | jpeg[pos + 8], (jpeg[pos + 5] << 8) | jpeg[pos + 6]];
    if (marker === 0xda) break;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { pos += 2; continue; }
    pos += 2 + ((jpeg[pos + 2] << 8) | jpeg[pos + 3]);
  }
  throw new Error("jpeg size");
}
function mpSegments(jpeg) {
  const out = [];
  let pos = 2;
  while (pos + 4 <= jpeg.length) {
    if (jpeg[pos] !== 0xff) break;
    const marker = jpeg[pos + 1];
    if (marker === 0xda) break;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { pos += 2; continue; }
    const len = (jpeg[pos + 2] << 8) | jpeg[pos + 3];
    out.push({ marker, start: pos, total: 2 + len });
    pos += 2 + len;
  }
  return out;
}
function mpIsExifApp1(jpeg, sg) {
  return sg.marker === 0xe1 && jpeg[sg.start + 4] === 0x45 && jpeg[sg.start + 5] === 0x78 && jpeg[sg.start + 6] === 0x69 && jpeg[sg.start + 7] === 0x66;
}
function mpIsXmpApp1(jpeg, sg) {
  if (sg.marker !== 0xe1) return false;
  const head = String.fromCharCode(...jpeg.subarray(sg.start + 4, sg.start + 9));
  return head === "http:" || head.startsWith("<?xpa");
}
function mpIsMpfApp2(jpeg, sg) {
  return sg.marker === 0xe2 && jpeg[sg.start + 4] === 0x4d && jpeg[sg.start + 5] === 0x50 && jpeg[sg.start + 6] === 0x46 && jpeg[sg.start + 7] === 0x00;
}
function mpFindSos(jpeg, from) {
  for (let i = from; i + 1 < jpeg.length; i++) if (jpeg[i] === 0xff && jpeg[i + 1] === 0xda) return i;
  return from;
}
function mpStripMeta(jpeg) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("not jpeg");
  const keep = [jpeg.subarray(0, 2)];
  let pos = 2;
  for (const sg of mpSegments(jpeg)) {
    const drop = mpIsExifApp1(jpeg, sg) || mpIsXmpApp1(jpeg, sg) || mpIsMpfApp2(jpeg, sg) || sg.marker === 0xfe;
    if (!drop) keep.push(jpeg.subarray(sg.start, sg.start + sg.total));
    pos = sg.start + sg.total;
  }
  keep.push(jpeg.subarray(mpFindSos(jpeg, pos)));
  return mpConcat(keep);
}
function mpAppSegment(markerByte, body) {
  const head = new Uint8Array(4);
  head[0] = 0xff; head[1] = markerByte;
  const len = body.length + 2;
  head[2] = (len >> 8) & 0xff; head[3] = len & 0xff;
  return mpConcat([head, body]);
}
function mpJpegForAndroid(jpeg, metaJson) {
  const wh = mpJpegSize(jpeg);
  const payload = mpConcat([mpEnc.encode("Exif\0\0"), mpBuildAndroidExif(wh[0], wh[1], metaJson)]);
  if (payload.length + 2 > 0xffff) throw new Error("exif too big");
  const app1 = mpAppSegment(0xe1, payload);
  const clean = mpStripMeta(jpeg);
  return mpConcat([clean.subarray(0, 2), app1, clean.subarray(2)]);
}
function mpInsertAppAfterExif(jpeg, payload) {
  const seg = mpAppSegment(0xe1, payload);
  let pos = 2;
  for (const sg of mpSegments(jpeg)) {
    if (mpIsExifApp1(jpeg, sg)) { pos = sg.start + sg.total; break; }
    pos = sg.start + sg.total;
    if (sg.marker !== 0xe1) break;
  }
  return mpConcat([jpeg.subarray(0, pos), seg, jpeg.subarray(pos)]);
}
function mpLastAppAnyEnd(jpeg) {
  let end = 2;
  for (const sg of mpSegments(jpeg)) if (sg.marker >= 0xe0 && sg.marker <= 0xef) end = sg.start + sg.total;
  return end;
}
function mpInsertApp2(jpeg, payload) {
  const seg = mpAppSegment(0xe2, payload);
  const pos = mpLastAppAnyEnd(jpeg);
  return mpConcat([jpeg.subarray(0, pos), seg, jpeg.subarray(pos)]);
}
function mpBuildMpf(primarySize) {
  const header = Uint8Array.from([0x4d, 0x4d, 0x00, 0x2a, ...mpU32b(8)]);
  const n = 3;
  const ifdLen = 2 + n * 12 + 4;
  const dataOff = 8 + ifdLen;
  const ifd = [];
  ifd.push(0, n);
  ifd.push(0xb0, 0x00, 0, 7, ...mpU32b(4), 0x30, 0x31, 0x30, 0x30);
  ifd.push(0xb0, 0x01, 0, 4, ...mpU32b(1), ...mpU32b(1));
  ifd.push(0xb0, 0x02, 0, 7, ...mpU32b(16), ...mpU32b(dataOff));
  ifd.push(...mpU32b(0));
  const entry = Uint8Array.from([...mpU32b(0x00030000), ...mpU32b(primarySize), ...mpU32b(0), 0, 0, 0, 0]);
  return mpConcat([mpEnc.encode("MPF\0"), header, Uint8Array.from(ifd), entry]);
}
const MP_XMP_HEADER = "http://ns.adobe.com/xap/1.0/\0";
function mpXmpPacket(tsUs, videoLen) {
  return '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 5.1.0-jc003">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:GCamera="http://ns.google.com/photos/1.0/camera/" ' +
    'xmlns:OpCamera="http://ns.oplus.com/photos/1.0/camera/" ' +
    'xmlns:Container="http://ns.google.com/photos/1.0/container/" ' +
    'xmlns:Item="http://ns.google.com/photos/1.0/container/item/" ' +
    'GCamera:MotionPhoto="1" GCamera:MotionPhotoVersion="1" ' +
    'GCamera:MotionPhotoPresentationTimestampUs="' + tsUs + '" ' +
    'OpCamera:MotionPhotoPrimaryPresentationTimestampUs="' + tsUs + '" ' +
    'OpCamera:MotionPhotoOwner="VESDK" OpCamera:OLivePhotoVersion="2" ' +
    'OpCamera:VideoLength="' + videoLen + '">' +
    '<Container:Directory><rdf:Seq>' +
    '<rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary"/></rdf:li>' +
    '<rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="' + videoLen + '"/></rdf:li>' +
    '</rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta>';
}
export function buildMotionPhoto(jpegBuf, mp4Buf) {
  const metaJson = mpOplusMetaJson(mpOplusVideoId());
  let v = mpInjectUdta(new Uint8Array(mp4Buf), metaJson);
  v = mpCanonicalFtyp(v);
  let out = mpJpegForAndroid(new Uint8Array(jpegBuf), metaJson);
  const xmp = mpEnc.encode(MP_XMP_HEADER + mpXmpPacket(1500000, v.length));
  out = mpInsertAppAfterExif(out, xmp);
  const mpfLen = 70;
  const jpegLen = out.length + 4 + mpfLen;
  const mpf = mpBuildMpf(jpegLen);
  out = mpInsertApp2(out, mpf);
  const file = mpConcat([out, v]);
  return { bytes: file, videoLen: v.length, primaryLen: file.length - v.length };
}
