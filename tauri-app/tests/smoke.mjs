// 前端冒烟测试（v0.6.38）
// 断言：1) __smoke.fns 全局函数齐全  2) 7 个 tab 切换后均有可见面板（防黑屏回归）
// 方案：内联 main.js 进 index.html，注入断言脚本把结果写进 DOM，无头 Chrome dump-dom 抓取。
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'hub-smoke-'));

const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(p => { try { readFileSync(p); return true; } catch { return false; } });
if (!CHROME) { console.error('FAIL: 找不到 Chrome/Chromium'); process.exit(2); }

let html = readFileSync(join(root, 'src', 'index.html'), 'utf8');
// v0.7.0：多文件——把所有 <script src> 全部内联
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  const js = readFileSync(join(root, 'src', src), 'utf8');
  return `<script>\n${js}\n</script>`;
});
html = html.replace('</body>', `<script>
// 同步立即执行：脚本位于 body 末尾，DOM 已就绪，不依赖 load/timeout（CI 虚拟时间下最稳）
var __smokeDone = false;
try { runSmoke(); } catch (e) {
  const pre = document.createElement('pre');
  pre.id = 'smoke-out';
  pre.textContent = 'THREW: ' + (e && e.message);
  document.body.appendChild(pre);
}
function runSmoke() {
  if (__smokeDone || document.getElementById('smoke-out')) return;
  __smokeDone = true;
  const out = [];
  const missing = (window.__smoke?.fns || []).filter(n => !(window.__smoke.has(n)));
  out.push('FNS_MISSING=' + missing.join(','));
  const vis = {};
  for (const tab of (window.__smoke?.tabs || [])) {
    showTab(tab);
    let n = 0;
    document.querySelectorAll('.panel').forEach(p => {
      let el = p;
      while (el) { if (el.style && el.style.display === 'none') return; el = el.parentElement; }
      n++;
    });
    vis[tab] = n;
  }
  out.push('TABS=' + JSON.stringify(vis));
  const pre = document.createElement('pre');
  pre.id = 'smoke-out';
  pre.textContent = out.join('\\n');
  document.body.appendChild(pre);
}
</script></body>`);
writeFileSync(join(tmp, 'index.html'), html);

// CI 的 chromium 可能是 snap 版：file:// 受 sandbox 隔离静默不执行脚本。
// 走 http:// 最稳（python3 任何环境都有）。
const { spawn } = await import('node:child_process');
const srv = spawn('python3', ['-m', 'http.server', '19877', '--bind', '127.0.0.1'],
  { cwd: tmp, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 1200));
let dom;
try {
  dom = execFileSync(CHROME, [
    '--headless', '--disable-gpu', '--disable-sandbox', '--no-sandbox',
    '--disable-dev-shm-usage', '--no-zygote',
    '--virtual-time-budget=15000', '--timeout=20000',
    '--dump-dom', 'http://127.0.0.1:19877/index.html',
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
} finally { srv.kill(); }

const m = dom.match(/<pre id="smoke-out">([\s\S]*?)<\/pre>/);
if (!m) { console.error('FAIL: 冒烟脚本未执行（smoke-out 未生成）'); rmSync(tmp, { recursive: true, force: true }); process.exit(1); }
const out = m[1];
if (process.env.SMOKE_DEBUG) console.log('RAW:', out);
let fail = 0;

const fmiss = out.match(/FNS_MISSING=([^\n]*)/);
if (fmiss && fmiss[1]) { console.error('FAIL 缺函数:', fmiss[1]); fail = 1; }
else console.log('✓ 全局函数齐全');

const tabs = JSON.parse((out.match(/TABS=(\{[^\n]*)/) || [,'{}'])[1]);
for (const [tab, n] of Object.entries(tabs)) {
  if (n < 1) { console.error(`FAIL tab「${tab}」无可见面板（黑屏回归）`); fail = 1; }
  else console.log(`✓ tab「${tab}」可见面板 ${n}`);
}
if (!Object.keys(tabs).length) { console.error('FAIL: tabs 结果为空'); fail = 1; }

rmSync(tmp, { recursive: true, force: true });
process.exit(fail);
