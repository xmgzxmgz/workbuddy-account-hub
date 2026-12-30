// README 截图生成器（v0.7.4）：Chrome headless 渲染真实前端 → docs/images/
// 用法：node tests/shoot.mjs，无参=三张（dashboard/api-manager/buddy-travel）
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
const ROOT = '/Users/xiamuguizhi/code/workbuddy-account-hub';
const tmp = mkdtempSync(join(tmpdir(), 'hub-shoot-'));
let html = readFileSync(join(ROOT, 'tauri-app/src/advanced.html'), 'utf8');
for (const f of ['core.js','api.js','render.js','tools.js','main.js']) {
  const js = readFileSync(join(ROOT, 'tauri-app/src', f), 'utf8');
  html = html.replace(`<script src="${f}"></script>`, `<script>\n${js}\n</script>`);
}
html = html.replace('</body>', `<script>
window.__TAURI__ = { core: { invoke: async (cmd) => {
  const M = {
    get_all: { ok: true, current_uid: '763ec1d8', login: { uid: '763ec1d8', nickname: '示例账号', type: 'ultimate' }, registered_accounts: [], local_accounts: { accounts: [] } },
    client_arch: { version: '5.9.3', launcher: false, app_exe: null, install_root: '/Applications/WorkBuddy.app', legacy_hijack: true },
    get_invite: { ok: true, invite_code: 'DEMO1234', invited_count: 0 },
    enterprise_usage: { body: { data: { credit: 146703.7, used: 3296.3 } } },
    jwt_info: { fallback: 'auth.expiresAt', remaining_days: 28, expires_at: '2026-12-28T00:00:00Z' },
    get_quota: { parsed: { packages: [{ name: '体验版', remain: 40000, total: 50000, exp: '2026-12-28' }] } },
    quota_all: { results: [] }, checkin_all: { results: [], summary: {} },
    preflight_accounts: { ok: true, accounts: [], summary: {} },
    usage_summary: { rows: [] }, memory_all: { results: [] },
  };
  if (M[cmd] !== undefined) return M[cmd];
  if (cmd === 'buddy_status') return { status: 200, body: JSON.stringify({ state: 'idle' }) };
  return { error: 'demo' };
} } };
setTimeout(() => { try { showTab('account'); } catch(e){} }, 800);
</script></body>`);
writeFileSync(join(tmp, 'index.html'), html);
const srv = spawn('python3', ['-m', 'http.server', '19895', '--bind', '127.0.0.1'], { cwd: tmp, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
for (const spec of ['account:dashboard', 'tools:api-manager', 'pet:buddy-travel']) {
  const [tab, name] = spec.split(':');
  try {
    execFileSync(CHROME, [
      '--headless', '--disable-gpu', '--disable-sandbox', '--no-sandbox', '--disable-dev-shm-usage',
      '--window-size=1440,900', '--hide-scrollbars', '--virtual-time-budget=10000',
      '--screenshot', join(ROOT, 'docs', 'images', name + '.png'),
      `http://127.0.0.1:19895/index.html#${tab}`,
    ], { stdio: 'ignore' });
    console.log('✓', name + '.png');
  } catch (e) { console.log('✗', name + '.png（Chrome 退出码非零，文件可能仍已写出）'); }
}
srv.kill();
rmSync(tmp, { recursive: true, force: true });
