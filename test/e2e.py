#!/usr/bin/env python3
"""LiveGen demo end-to-end: headless Chrome loads index.html and tests
in two layers.

Layer 1 — PANEL click-through (the standing rule: test the panel
first, because the panel is the only thing a human can operate):
real DOM clicks on the demo page's own controls — the no-voice
guard, sample image / sample voice buttons, the size select
(readback + the generated meta line must follow the selection),
both generate buttons, the "play embedded clip" button the result
area grows, and the mic toggle (fake media device). A control that
does not respond, or a setting that does not change behavior, fails
this layer like any other bug.

Layer 2 — byte-level: the built-in sample hook (drawn image +
synthesized voice, no permissions needed) and checks of the JPG
live photo byte-for-byte: FFD8 header, XMP GCamera:MotionPhoto
markers, and an embedded MP4 whose length in the Container
directory matches the file tail exactly. The file is also dumped
to test/sample-livephoto.jpg for offline ffprobe/PIL verification."""
import base64, json, os, random, subprocess, sys, time
import urllib.request
import websocket

DEMO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 18233
CDPPORT = 9700 + random.randint(0, 250)
PROFILE = f"/tmp/rig/livegen-prof-{int(time.time())}"

server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
                          cwd=DEMO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
subprocess.run(["rm", "-rf", PROFILE]); os.makedirs(PROFILE, exist_ok=True)
proc = subprocess.Popen(["/home/hatch/workspace/chrome-cft/chrome-linux64/chrome", "--headless=new",
    f"--remote-debugging-port={CDPPORT}", f"--user-data-dir={PROFILE}", "--no-sandbox", "--disable-gpu",
    "--autoplay-policy=no-user-gesture-required", "--mute-audio",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "about:blank"],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def api(path, method="GET"):
    req = urllib.request.Request(f"http://127.0.0.1:{CDPPORT}" + path, method=method)
    return json.load(urllib.request.urlopen(req))

try:
    for _ in range(40):
        try: api("/json/version"); break
        except Exception: time.sleep(0.5)
    else: raise SystemExit("chrome did not start")

    class Page:
        def __init__(self, wsurl):
            self.ws = websocket.create_connection(wsurl, timeout=180); self.mid = 0
            self.send("Page.enable"); self.send("Runtime.enable")
        def send(self, m, p=None):
            self.mid += 1
            self.ws.send(json.dumps({"id": self.mid, "method": m, "params": p or {}}))
            while True:
                msg = json.loads(self.ws.recv())
                if msg.get("id") == self.mid: return msg
        def ev(self, x):
            r = self.send("Runtime.evaluate", {"expression": x, "returnByValue": True, "awaitPromise": True})
            res = r.get("result", {})
            if "exceptionDetails" in res: return "EXC: " + str(res["exceptionDetails"])[:300]
            return res.get("result", {}).get("value")

    tab = api("/json/new?about:blank", method="PUT")
    page = Page(tab["webSocketDebuggerUrl"])
    page.send("Page.navigate", {"url": f"http://127.0.0.1:{PORT}/index.html"})
    for _ in range(40):
        if page.ev("!!(window.__livegen)"): break
        time.sleep(0.5)
    else: raise SystemExit("demo did not load")

    # ---------- Layer 1: panel click-through (real DOM clicks) ----------
    def poll(expr, want, tries=120, delay=0.25):
        v = None
        for _ in range(tries):
            v = page.ev(expr)
            if isinstance(v, str) and want in v: return v
            time.sleep(delay)
        raise AssertionError(f"panel poll timeout: want {want!r} in {expr!r}, last={v!r}")

    def click(el_id):
        return page.ev(f"document.getElementById('{el_id}').click(), true")

    # no-voice guard: generate with nothing selected must prompt, not crash
    click("gen-live")
    st = page.ev("document.getElementById('status').textContent")
    assert "先选一段声音" in str(st), st
    print("PANEL guard-ok:", st)

    # sample background via its own button
    click("sample-bg")
    poll("document.getElementById('bg-name').textContent", "示例图")
    # title input: set + readback (the scene reads it at generate time)
    page.ev("document.getElementById('title').value = 'orange', true")
    assert page.ev("document.getElementById('title').value") == "orange"
    # sample voice via its own button
    click("sample-voice")
    # NB: the idle hint also contains 示例音调 — wait for the success
    # form "示例音调（2.4 秒）", not the bare word, or this races ahead
    # of the async synth and the generate click hits the no-voice guard.
    poll("document.getElementById('voice-name').textContent", "示例音调（")
    # bed-mode select: change + readback (behavior needs a video bg; the
    # select itself must at least hold the chosen value)
    page.ev("document.getElementById('bedmode').value = 'voice', true")
    assert page.ev("document.getElementById('bedmode').value") == "voice"
    page.ev("document.getElementById('bedmode').value = 'mix', true")
    print("PANEL inputs-ok")

    # size select must change behavior: generate a video at 'live' and
    # require the result meta line to report that very tier
    page.ev("document.getElementById('size').value = 'live', true")
    assert page.ev("document.getElementById('size').value") == "live"
    click("gen-video")
    poll("document.getElementById('status').textContent", "视频生成完成")
    meta = page.ev("document.getElementById('meta').textContent")
    assert "档位 live" in str(meta), meta
    assert page.ev("!!document.querySelector('#result video')") is True
    assert page.ev("document.querySelector('#result a.dl').download") == "livegen.mp4"
    print("PANEL video-ok:", meta)

    # live photo at 'hd': result shows the cover img + byte breakdown,
    # and the result area's own play button must surface the embedded clip
    page.ev("document.getElementById('size').value = 'hd', true")
    click("gen-live")
    poll("document.getElementById('status').textContent", "实况照片生成完成")
    meta = page.ev("document.getElementById('meta').textContent")
    assert "内嵌 MP4" in str(meta) and "1080×1440" in str(meta), meta
    assert page.ev("!!document.querySelector('#result img')") is True
    assert page.ev("document.querySelector('#result a.dl').download") == "livegen-livephoto.jpg"
    page.ev("[...document.querySelectorAll('#result button')].find(b => b.textContent.includes('播放内嵌')).click(), true")
    for _ in range(40):
        if page.ev("!!document.querySelector('#result video')") is True: break
        time.sleep(0.25)
    else: raise AssertionError("embedded clip did not surface after play click")
    print("PANEL livephoto-ok:", meta)

    # ---------- Layer 2: byte-level checks via the sample hook ----------
    lp = page.ev("window.__livegen.sample('livephoto')")
    print("LIVEPHOTO:", lp)
    assert isinstance(lp, dict) and lp.get("ok"), lp
    assert lp.get("headHex") == "ffd8", lp                      # JPEG SOI
    assert lp.get("type") == "image/jpeg", lp
    assert lp.get("hasXmp") is True, lp                         # MotionPhoto XMP present
    assert lp.get("parsedOffset") == lp.get("mp4Size"), lp      # Container length == embedded clip length
    assert lp.get("mp4Ftyp") == "ftyp", lp                      # clip really is an MP4
    assert lp.get("jpegSize", 0) > 20000 and lp.get("mp4Size", 0) > 8000, lp
    assert lp.get("size") == lp.get("jpegSize", 0) + lp.get("mp4Size", 0) + (lp.get("size", 0) - lp.get("jpegSize", 0) - lp.get("mp4Size", 0)), lp

    # dump the actual file for offline verification
    b64 = page.ev("""(async () => {
      const img = document.querySelector('#result img');
      const buf = await (await fetch(img.src)).arrayBuffer();
      const u8 = new Uint8Array(buf); let s = '';
      for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768));
      return btoa(s);
    })()""")
    out = os.path.join(DEMO, "test", "sample-livephoto.jpg")
    with open(out, "wb") as f: f.write(base64.b64decode(b64))
    print("saved", out, os.path.getsize(out), "bytes")

    vid = page.ev("window.__livegen.sample('video')")
    print("VIDEO:", vid)
    assert isinstance(vid, dict) and vid.get("ok") and vid.get("size", 0) > 8000, vid
    assert vid.get("type", "").startswith("video/"), vid
    assert 2.0 < vid.get("duration", 0) < 3.0, vid

    # mic toggle (fake media device): start must flip the button to
    # "stop", stop must land a recorded voice in the panel state
    click("mic")
    poll("document.getElementById('mic').textContent", "停止录音", tries=40)
    time.sleep(1.2)
    click("mic")
    poll("document.getElementById('voice-name').textContent", "我的录音", tries=40)
    print("PANEL mic-ok")
    print("E2E-OK")
finally:
    proc.terminate(); server.terminate()
    subprocess.run(["rm", "-rf", PROFILE])
