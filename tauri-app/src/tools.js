// tools.js — 工具 tab：webhook/网关/会话复制/spaces 修复/切换语义（v0.6.38 拆出）
// ===== 全局隐私分段工具 =====
// 把敏感值拆成 前缀(清晰) + 中段(默认模糊) + 后缀(清晰)，统一由全局眼睛控制。
// clear=true（眼睛已打开）时中段显示清晰；否则高斯模糊。
function privacy(val, opt) {
  opt = opt || {};
  const s = val === null || val === undefined ? '' : String(val);
  if (!s) return '<span class="psec">—</span>';
  // 短值或无需拆分的值直接返回、不做模糊
  if (opt.safe) return `<span class="psec">${escapeHtml(s)}</span>`;
  let pre, mid, suf;
  if (s.length <= 8) {
    // 过短整体模糊（如短 UID），露首1尾1
    pre = s.slice(0, 1); mid = s.slice(1, s.length - 1); suf = s.slice(s.length - 1);
    if (!mid) { pre = ''; suf = s; }
  } else {
    pre = s.slice(0, opt.head ?? 4);
    mid = s.slice(pre.length, s.length - (opt.tail ?? 4));
    suf = s.slice(s.length - (opt.tail ?? 4));
  }
  const midCls = keysRevealed ? 'mid show' : 'mid';
  return `<span class="psec"><span class="pre">${escapeHtml(pre)}</span><span class="${midCls}">${escapeHtml(mid)}</span><span class="suf">${escapeHtml(suf)}</span></span>`;
}

// ===== 切换语义开关（v0.7.0）：会话跟随默认关闭 =====
function renderMigrateBtn() {
  const b = $('ms-btn'); if (!b) return;
  const on = !!toolsCfg().migrateSessions;
  b.textContent = on ? '会话跟随：开（点击关闭）' : '会话跟随：关（点击开启）';
  b.style.color = on ? 'var(--amber)' : '';
}
function toggleMigrateSessions() {
  const on = !toolsCfg().migrateSessions;
  saveToolsCfg({ migrateSessions: on });
  renderMigrateBtn();
  NotifyCenter.push(on
    ? '已开启会话跟随：切换时源账号会话将【搬移】给目标账号（切回原账号看不到）。切到国际版账号时自动改为【复制】，源数据不受影响。'
    : '已关闭会话跟随：切换只换登录态，各账号会话保留在原 uid（官方语义）。', on ? 'err' : 'ok');
}

// ===== 分组空间修复（v0.6.33，issue #6）=====
// 官方 5.11.2 切账号只归并 sessions.user_id，spaces 不跟随 → 「选择分组」下拉为空。
// 切换流程已自动修，这里给手动入口（换客户端版本/历史数据可重跑）。
async function repairSpaces() {
  const el = $('sp-state');
  if (el) el.textContent = '修复中…';
  const r = await invoke('repair_spaces_now').catch(e => ({ ok: false, error: String(e) }));
  if (!r || !r.ok) { if (el) el.textContent = '✗ ' + ((r && r.error) || '失败'); return; }
  if (r.skipped) { if (el) el.textContent = r.reason || '当前客户端无需修复'; return; }
  const msg = `归属 ${r.aligned} · 合并重名 ${r.dup_merged} · 重定向会话 ${r.session_redirected} · 补文件夹 ${r.primary_filled}（共 ${r.spaces_total} 个分组）`;
  if (el) el.textContent = '✓ ' + msg;
  NotifyCenter.push('分组空间修复：' + msg, 'ok');
  toast('分组空间已修复，重启客户端后「选择分组」应恢复', 'ok');
}

// ===== 冒烟测试钩子（v0.6.38）：无头 Chrome 断言用，不改变运行行为 =====
window.__smoke = {
  fns: ['showTab','renderAccount','renderJwt','renderEnv','renderQuota','renderQuotaAll',
        'renderCheckinAll','renderCheckinMonth','loadBuddy','loadGrowthTasks','loadMemoryAll',
        'loadPreflight','doCheckinAll','buildDailyReport','switchTo','renderToolsPanel',
        'recordTrend','renderTrend','showAccountList','repairSpaces','copyGatewayUrl'],
  has: (n) => typeof window[n] === 'function',
  tabs: ['account','checkin','quota','health','pet','memory','tools'],
};
