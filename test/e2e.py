#!/usr/bin/env python3
"""LiveGen demo end-to-end: headless Chrome loads index.html, runs the
built-in sample (drawn image + synthesized voice, no permissions needed)
through both exporters and checks the outputs are real files."""
import json, os, random, subprocess, sys, time
import urllib.request
import websocket

DEMO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 18231
CDPPORT = 9700 + random.randint(0, 250)
PROFILE = f"/tmp/rig/livegen-prof-{int(time.time())}"

server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
                          cwd=DEMO, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
subprocess.run(["rm", "-rf", PROFILE]); os.makedirs(PROFILE, exist_ok=True)
proc = subprocess.Popen(["/home/hatch/workspace/chrome-cft/chrome-linux64/chrome", "--headless=new",
    f"--remote-debugging-port={CDPPORT}", f"--user-data-dir={PROFILE}", "--no-sandbox", "--disable-gpu",
    "--autoplay-policy=no-user-gesture-required", "--mute-audio", "about:blank"],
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

    gif = page.ev("window.__livegen.sample('gif')")
    print("GIF:", gif)
    assert isinstance(gif, dict) and gif.get("head") == "GIF89a" and gif.get("size", 0) > 5000, gif

    vid = page.ev("window.__livegen.sample('video')")
    print("VIDEO:", vid)
    assert isinstance(vid, dict) and vid.get("ok") and vid.get("size", 0) > 8000, vid
    assert vid.get("type", "").startswith("video/"), vid
    assert 2.0 < vid.get("duration", 0) < 3.0, vid
    print("E2E-OK")
finally:
    proc.terminate(); server.terminate()
    subprocess.run(["rm", "-rf", PROFILE])
