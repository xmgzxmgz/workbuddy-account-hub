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
const js = readFileSync(join(root, 'src', 'main.js'), 'utf8');
html = html.replace(/<script[^>]*src="main\.js"[^>]*><\/script>/, `<script>\n${js}\n</script>`);
html = html.replace('</body>', `<script>
// 兜底：load 可能被资源（Tauri invoke 不存在等）阻塞，用 DOMContentLoaded + 轮询双保险
if (document.readyState === 'complete') setTimeout(runSmoke, 400);
else window.addEventListener('load', () => setTimeout(runSmoke, 400));
setTimeout(runSmoke, 3000);   // 就算 load 不来也强制跑一次（runSmoke 幂等需防重复）
let __smokeDone = false;
function runSmoke() {
  if (__smokeDone || document.getElementById('smoke-out')) return;
  __smokeDone = true;
  const out = [];
  // 1) 函数存在性
  const missing = (window.__smoke?.fns || []).filter(n => !(window.__smoke.has(n)));
  out.push('FNS_MISSING=' + missing.join(','));
  // 2) 逐 tab 可见面板数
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
  document.title = 'SMOKE_DONE';
}
</script></body>`);
writeFileSync(join(tmp, 'index.html'), html);

const dom = execFileSync(CHROME, [
  '--headless', '--disable-gpu', '--disable-sandbox', '--no-sandbox',
  '--disable-dev-shm-usage', '--no-zygote',
  '--virtual-time-budget=15000', '--timeout=20000',
  '--dump-dom', `file://${join(tmp, 'index.html')}`,
], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const m = dom.match(/<pre id="smoke-out">([\s\S]*?)<\/pre>/);
if (!m) { console.error('FAIL: 冒烟脚本未执行（smoke-out 未生成）'); rmSync(tmp, { recursive: true, force: true }); process.exit(1); }
const out = m[1];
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
