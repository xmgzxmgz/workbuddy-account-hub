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

let html = readFileSync(join(root, 'src', 'advanced.html'), 'utf8');
// v0.7.0：多文件——把所有 <script src> 全部内联
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  const js = readFileSync(join(root, 'src', src), 'utf8');
  return `<script>\n${js}\n</script>`;
});
html = html.replace('</body>', `<script>
// v0.7.5：mock IPC —— 断言核心链路（switchTo 参数完整性），并兜住 Node 侧无法模拟的进程行为
window.__calls = [];
window.__TAURI__ = { core: { invoke: async (cmd, args) => {
  window.__calls.push({ cmd, args });
  if (cmd === 'get_all') return { ok: true, current_uid: 'AAA', login: { uid: 'AAA', nickname: '当前', type: 'ultimate' }, jwt: { remaining_days: 20 }, env: {}, registered_accounts: [], local_accounts: { accounts: [] } };
  if (cmd === 'list_accounts') return [{ uid: 'AAA', key: 'AAA', nickname: '当前', has_snapshot: true }, { uid: 'BBB', key: 'BBB', nickname: '目标', has_snapshot: true }];
  if (cmd === 'client_arch') return { version: '5.9.3', launcher: false };
  if (cmd === 'switch_account') {
    // v0.7.17：模拟 5.12+ 双层架构——首次必抛 UNVERIFIED_WRITE，逼 switchTo 走
    // "确认后带 allowUnverifiedWrite 重试" 的分支（v0.7.15/0.7.16 在这里 ReferenceError）
    if (window.__mockUnverified && !window.__mockUnverifiedUsed) {
      window.__mockUnverifiedUsed = true;
      throw 'UNVERIFIED_WRITE:5.12.3|写回路径未验证，需人工确认';
    }
    return { uid: args.uid, message: 'mock ok' };
  }
  return { ok: true };
} } };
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
  // v0.7.5：递归哨兵——NotifyCenter.push 连推 20 次不得抛栈溢出
  // （v0.7.2 的 updateBadge↔renderIssues 互递归会让这里 RangeError，整条 toast/切换链路瘫痪）
  try {
    for (let i = 0; i < 20; i++) NotifyCenter.push('递归哨兵 ' + i, i % 2 ? 'err' : 'info');
    out.push('RECURSION=ok');
  } catch (e) {
    out.push('RECURSION=FAIL:' + (e && e.message));
  }
  // 先落 smoke-out（保证主断言一定产出），switch 结果写独立 pre
  const pre = document.createElement('pre');
  pre.id = 'smoke-out';
  pre.textContent = out.join('\\n');
  document.body.appendChild(pre);

  // v0.7.5：核心功能断言——switchTo 必须传 migrateSessions
  // （v0.7.1~0.7.4 漏传，后端 unwrap_or(false) 让"会话跟随默认开"静默失效）
  // v0.7.17：补第二个场景——UNVERIFIED_WRITE 重试分支。
  // 旧用例的 mock 永远成功，从没进过 catch 分支，于是 v0.7.15/16 把
  // const migrate 写在 try 里、catch 里引用的作用域错误一路漏到发版：
  // 5.12+ 客户端点切换 100% 弹 "ReferenceError: migrate is not defined"。
  const runSwitchChecks = async () => {
    const res = [];

    // 场景 A：常规切换
    await switchTo('BBB');
    let sw = window.__calls.filter(c => c.cmd === 'switch_account');
    let a = (sw[0] && sw[0].args) || {};
    res.push('SWITCH=' + (sw.length === 1 && a.uid === 'BBB' && a.migrateSessions === true
      && typeof a.allowUnverifiedWrite === 'boolean' ? 'ok' : 'FAIL:' + JSON.stringify(a)));

    // 场景 B：5.12+ → 首次抛 UNVERIFIED_WRITE → 用户确认 → 带 allow 重试
    window.__mockUnverified = true;
    window.__mockUnverifiedUsed = false;
    const mark = window.__calls.length;
    let pushed = false;
    const p = switchTo('BBB');
    // 等确认框弹出后点「仍要切换」（switchTo 内部 await confirmModal，不点会一直挂着）
    for (let i = 0; i < 300; i++) {
      if (document.getElementById('confirm-modal')?.classList.contains('show')) {
        confirmDismiss(true); pushed = true; break;
      }
      await new Promise(r => setTimeout(r, 20));
    }
    await p;
    const sw2 = window.__calls.slice(mark).filter(c => c.cmd === 'switch_account');
    const b = (sw2[1] && sw2[1].args) || {};
    res.push('SWITCH_RETRY=' + (pushed && sw2.length === 2
      && sw2[0].args.allowUnverifiedWrite === false
      && b.allowUnverifiedWrite === true && b.migrateSessions === true
      ? 'ok' : 'FAIL:' + JSON.stringify({ pushed, calls: sw2.map(c => c.args) })));
    return res;
  };

  runSwitchChecks().then(res => {
    out.push(...res);
    const pre2 = document.createElement('pre');
    pre2.id = 'switch-check';
    pre2.textContent = out.join('\\n');
    document.body.appendChild(pre2);
  }).catch(e => {
    out.push('SWITCH=THREW:' + (e && e.message));
    const pre2 = document.createElement('pre');
    pre2.id = 'switch-check';
    pre2.textContent = out.join('\\n');
    document.body.appendChild(pre2);
  });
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
// 异步断言（switchTo）结果在独立的 switch-check 里，合并后统一校验
const m2 = dom.match(/<pre id="switch-check">([\s\S]*?)<\/pre>/);
const out = m[1] + '\n' + (m2 ? m2[1] : 'SWITCH=MISSING');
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

const rec = (out.match(/RECURSION=([^\n]*)/) || [,'?'])[1];
if (rec !== 'ok') { console.error('FAIL 递归哨兵:', rec); fail = 1; }
else console.log('✓ NotifyCenter 无递归（push×20）');

const sw = ((out.match(/SWITCH=([^\n]*)/) || [,'?'])[1] || '').trim();
if (sw !== 'ok') { console.error('FAIL switchTo:', sw); fail = 1; }
else console.log('✓ switchTo 参数完整（uid/allowUnverifiedWrite/migrateSessions）');

// v0.7.17 回归：5.12+ 的 UNVERIFIED_WRITE 重试分支必须真的发出第二次 invoke
// （v0.7.15/16 在这里 ReferenceError，切换 100% 失败）
const sretry = ((out.match(/SWITCH_RETRY=([^\n]*)/) || [,'?'])[1] || '').trim();
if (sretry !== 'ok') { console.error('FAIL switchTo 5.12+ 重试分支:', sretry); fail = 1; }
else console.log('✓ switchTo 5.12+ 未验证写回重试分支（migrate 作用域正确）');

rmSync(tmp, { recursive: true, force: true });
process.exit(fail);
