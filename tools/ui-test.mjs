// Drive headless Edge via CDP: open URL, collect console errors, run optional JS steps, screenshot.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const [, , url, outPng, stepsFile] = process.argv;
const dir = path.dirname(outPng);
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9333;
const W = Number(process.env.WIDTH || 1600), H = Number(process.env.HEIGHT || 900);
const proc = spawn(edge, ['--headless=new', '--disable-gpu', ...(process.env.EDGE_ARGS ? process.env.EDGE_ARGS.split(' ') : []), `--remote-debugging-port=${port}`, `--user-data-dir=${process.env.PROFILE || (dir + "/edgeprof-" + Date.now())}`, `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); break; } catch { await sleep(200); } }
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.onopen = r);
let id = 0; const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) console.log('CONSOLE', msg.params.type, msg.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
  if (msg.method === 'Runtime.exceptionThrown') console.log('EXCEPTION', (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text).slice(0, 500));
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') console.log('LOG', msg.params.entry.text.slice(0, 300), msg.params.entry.url || '');
};
const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await cdp('Page.navigate', { url });
await sleep(6000);
const evalJs = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
if (stepsFile) {
  const steps = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));
  for (const s of steps) {
    if (s.js) console.log('STEP', s.name || '', '=>', JSON.stringify(await evalJs(s.js))?.slice(0, 600));
    if (s.wait) await sleep(s.wait);
    if (s.shot) {
      // optional crop: s.clip = {x,y,width,height}, or s.clipSel = CSS selector(s) whose union box (plus s.pad px) is captured
      let clip = s.clip;
      if (s.clipSel) clip = await evalJs(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(s.clipSel)})].filter((e) => e.getClientRects().length); let x1 = 1e9, y1 = 1e9, x2 = 0, y2 = 0; for (const e of els) { const b = e.getBoundingClientRect(); x1 = Math.min(x1, b.left); y1 = Math.min(y1, b.top); x2 = Math.max(x2, b.right); y2 = Math.max(y2, b.bottom); } const p = ${s.pad || 0}; if (!els.length) return null; return { x: Math.max(0, x1 - p), y: Math.max(0, y1 - p), width: Math.min(innerWidth, x2 + p) - Math.max(0, x1 - p), height: Math.min(innerHeight, y2 + p) - Math.max(0, y1 - p), scale: 1 }; })()`);
      const r = await cdp('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { scale: 1, ...clip } } : {}) });
      fs.writeFileSync(path.join(dir, s.shot), Buffer.from(r.result.data, 'base64'));
    }
  }
}
const r = await cdp('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(outPng, Buffer.from(r.result.data, 'base64'));
ws.close(); proc.kill(); process.exit(0);
