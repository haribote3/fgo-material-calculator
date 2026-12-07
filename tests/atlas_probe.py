"""One-shot network diagnostics. Public metadata only; never download image bytes.
Source: https://api.atlasacademy.io/docs
Data attribution: Atlas Academy (ODC-BY 1.0 for collected data).
"""
import http.server
import json
import threading
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

API = "https://api.atlasacademy.io"
INFO = API + "/info"
BASIC = API + "/export/JP/basic_servant.json"

class EmptyPage(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(b"<!doctype html><title>Network diagnostics</title>")
    def log_message(self, *_):
        pass

server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), EmptyPage)
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = f"http://127.0.0.1:{server.server_port}"
FETCH = """async ({url, method, kind}) => {
  const start = performance.now();
  try {
    const r = await fetch(url, {method, mode:'cors', credentials:'omit',
      redirect:'error', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(30000)});
    const out = {ok:r.ok, status:r.status, type:r.headers.get('content-type'),
      elapsedMs:Math.round(performance.now()-start)};
    if (!r.ok || method === 'HEAD') return out;
    const data = await r.json();
    if(kind === 'info') {
      const jp = data && data.JP;
      out.shapeOk = Boolean(jp && typeof jp === 'object');
      out.jpKeys = jp ? Object.keys(jp) : [];
    } else {
      // Known released collection number only. Do not enumerate other records.
      const sample = Array.isArray(data) ? data.find(x => x.collectionNo === 2) : null;
      out.shapeOk = Boolean(sample && Number.isInteger(sample.id));
      out.sampleKeys = sample ? Object.keys(sample) : [];
      out.sampleFace = typeof sample?.face === 'string' ? sample.face : null;
    }
    return out;
  } catch (e) { return {ok:false, error:String(e)}; }
}"""
report = {}
try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context()
        page = context.new_page()
        allowed = {(INFO, "GET"), (BASIC, "GET")}
        seen = {}
        def route(r):
            req = r.request
            if req.url.startswith(origin + "/") or (req.url, req.method) in allowed:
                r.continue_()
            else:
                r.abort()
        def response(r):
            if r.url.startswith(origin + "/"):
                return
            headers = r.headers
            seen[r.url] = {
                "status": r.status,
                "allowOrigin": headers.get("access-control-allow-origin"),
                "contentType": headers.get("content-type"),
            }
        context.route("**/*", route)
        page.on("response", response)
        page.goto(origin + "/")
        report["testOrigin"] = origin
        report["info"] = page.evaluate(FETCH, {"url": INFO, "method": "GET", "kind": "info"})
        report["info"]["http"] = seen.get(INFO)
        report["basicExport"] = page.evaluate(FETCH, {"url": BASIC, "method": "GET", "kind": "basic"})
        report["basicExport"]["http"] = seen.get(BASIC)
        face = report["basicExport"].pop("sampleFace", None)
        # HEAD only for one already-released servant's official API-provided face URL.
        # No image bytes are fetched or saved. HEAD cannot prove GET/Canvas compatibility.
        if isinstance(face, str):
            u = urlsplit(face)
            if (u.scheme == "https" and u.netloc == "static.atlasacademy.io"
                and u.path.startswith("/JP/Faces/") and u.path.endswith(".png")
                and not u.query and not u.fragment):
                allowed.add((face, "HEAD"))
                report["imageHead"] = page.evaluate(FETCH, {"url": face, "method": "HEAD", "kind": "image"})
                report["imageHead"]["http"] = seen.get(face)
            else:
                report["imageHead"] = {"skipped": "Unexpected face URL; no request made"}
        else:
            report["imageHead"] = {"skipped": "No sample face in basic export"}
        report["imageGetCanvas"] = "NOT TESTED (rights review pending)"
        browser.close()
finally:
    server.shutdown()
    server.server_close()
print(json.dumps(report, ensure_ascii=True, indent=2))
if not all(report.get(k, {}).get("ok") and report[k].get("shapeOk")
           for k in ("info", "basicExport")):
    raise SystemExit("Public metadata probe failed; inspect JSON above")
