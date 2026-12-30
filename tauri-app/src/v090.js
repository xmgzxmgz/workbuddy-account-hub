// ============================================================================
// v0.9.0 前端模块：扫码登录 / 用量统计 / 多客户端 / 会话关联
// 依赖：core.js（invoke）、render.js（escapeHtml / NotifyCenter / showTab）、
//       vendor/qrcode.js（qrcode 全局函数）
// ============================================================================

// ───────────────────────── OAuth 扫码登录 ─────────────────────────
let __oauthState = null;
let __oauthPoll = null;

function stopOAuthPoll() {
  if (__oauthPoll) { clearInterval(__oauthPoll); __oauthPoll = null; }
}

function openOAuthLogin() {
  const m = document.getElementById('oauth-modal');
  if (m) m.classList.add('show');
  startOAuthQr(true);
}

function closeOAuthLogin() {
  stopOAuthPoll();
  if (__oauthState) {
    try { invoke('oauth_login_cancel', { loginId: __oauthState.loginId }); } catch (e) {}
    __oauthState = null;
  }
  const m = document.getElementById('oauth-modal');
  if (m) m.classList.remove('show');
}

function renderOAuthQr(text) {
  const el = document.getElementById('oauth-qr');
  if (!el) return;
  if (typeof qrcode !== 'function') {
    el.innerHTML = '<span style="color:#333;font-size:11px;">二维码库未加载</span>';
    return;
  }
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    const svg = el.querySelector('svg');
    if (svg) { svg.style.width = '100%'; svg.style.height = '100%'; svg.removeAttribute('width'); svg.removeAttribute('height'); }
  } catch (e) {
    el.innerHTML = '<span style="color:#333;font-size:11px;">二维码渲染失败</span>';
  }
}

async function startOAuthQr(cn) {
  stopOAuthPoll();
  const qr = document.getElementById('oauth-qr');
  const status = document.getElementById('oauth-status');
  if (!qr || !status) return;
  qr.innerHTML = '<span style="font-size:11px;color:#555;">生成中…</span>';
  status.textContent = '';
  try {
    const r = await invoke('oauth_login_start', { cn: !!cn });
    if (!r || !r.ok) {
      status.innerHTML = '<span style="color:var(--red)">生成失败：' + escapeHtml((r && r.error) || '未知') + '</span>';
      return;
    }
    const d = r.data;
    __oauthState = { loginId: d.loginId, cn: !!cn, deadline: Date.now() + (d.expiresIn || 600) * 1000, done: false };
    renderOAuthQr(d.qrContent);
    const tick = () => {
      if (!__oauthState || __oauthState.done) return;
      const left = Math.max(0, Math.round((__oauthState.deadline - Date.now()) / 1000));
      const mm = String(Math.floor(left / 60)).padStart(2, '0');
      const ss = String(left % 60).padStart(2, '0');
      if (left <= 0) {
        status.textContent = '二维码已过期，请点「刷新二维码」';
        stopOAuthPoll();
        return;
      }
      status.textContent = '请用 WorkBuddy App 扫码（剩余 ' + mm + ':' + ss + '）';
    };
    tick();
    __oauthPoll = setInterval(async () => {
      tick();
      if (!__oauthState || __oauthState.done) return;
      try {
        const p = await invoke('oauth_login_poll', { loginId: __oauthState.loginId });
        if (p && p.done) {
          __oauthState.done = true;
          stopOAuthPoll();
          if (p.error) {
            status.innerHTML = '<span style="color:var(--red)">' + escapeHtml(p.error) + '</span>';
            return;
          }
          const res = p.result || {};
          const name = res.nickname || res.phoneNumber || String(res.uid || '').slice(0, 8);
          qr.innerHTML = '<div style="font-size:34px;">✅</div>';
          status.innerHTML = '登录成功：<b>' + escapeHtml(name) + '</b><br>' +
            '<span style="color:var(--muted);font-size:11px;">已' + (res.added ? '新增' : '更新') +
            '到账号库，关闭本窗口后可在列表里切换使用</span>';
          NotifyCenter.push('扫码添加成功：' + name, 'ok');
          if (typeof loadAll === 'function') { try { loadAll(); } catch (e) {} }
        }
      } catch (e) {}
    }, 2000);
  } catch (e) {
    status.innerHTML = '<span style="color:var(--red)">' + escapeHtml(String(e)) + '</span>';
  }
}

// ───────────────────────── 用量 / Token 统计 ─────────────────────────
function __fmtTokens(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function __barRows(rows, labelKey, valueKey, fmt) {
  const max = Math.max(1, ...rows.map(r => Number(r[valueKey]) || 0));
  return rows.map(r => {
    const v = Number(r[valueKey]) || 0;
    const pct = Math.max(1, Math.round(v / max * 100));
    return '<div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;font-size:11px;">' +
      '<span style="width:96px;flex:0 0 96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);" title="' + escapeHtml(String(r[labelKey] || '')) + '">' + escapeHtml(String(r[labelKey] || '')) + '</span>' +
      '<span style="flex:1;height:8px;background:var(--bg-2,#1b2030);border-radius:4px;overflow:hidden;"><span style="display:block;height:100%;width:' + pct + '%;background:var(--accent,#0a84ff);"></span></span>' +
      '<span style="width:76px;flex:0 0 76px;text-align:right;font-variant-numeric:tabular-nums;">' + (fmt ? fmt(v) : v) + '</span>' +
      '</div>';
  }).join('');
}

async function loadUsageStats() {
  const sum = document.getElementById('stats-summary');
  const daily = document.getElementById('stats-daily');
  const acc = document.getElementById('stats-accounts');
  const mod = document.getElementById('stats-models');
  const top = document.getElementById('stats-top');
  if (!sum) return;
  const daysSel = document.getElementById('stats-days');
  const days = daysSel ? parseInt(daysSel.value, 10) || 30 : 30;
  sum.textContent = '统计中…';
  try {
    const r = await invoke('usage_stats', { days });
    if (!r || !r.ok) { sum.textContent = '统计失败：' + ((r && r.error) || '未知'); return; }
    sum.innerHTML = '<div style="display:flex;flex-wrap:wrap;gap:18px;">' +
      '<div><div style="font-size:10px;color:var(--muted);">Token 用量（近 ' + r.days + ' 天）</div><div style="font-size:20px;font-weight:600;">' + __fmtTokens(r.totalTokens) + '</div></div>' +
      '<div><div style="font-size:10px;color:var(--muted);">有用量会话</div><div style="font-size:20px;font-weight:600;">' + (r.usageSessions || 0) + '</div></div>' +
      '<div><div style="font-size:10px;color:var(--muted);">全部会话</div><div style="font-size:20px;font-weight:600;">' + (r.allSessions || 0) + '</div></div>' +
      '<div><div style="font-size:10px;color:var(--muted);">涉及账号 / 模型</div><div style="font-size:20px;font-weight:600;">' + (r.byAccount || []).length + ' / ' + (r.byModel || []).length + '</div></div>' +
      '</div>';
    if (daily) {
      const rows = (r.daily || []).filter(d => d.tokens > 0);
      daily.innerHTML = rows.length
        ? '<div style="font-size:10px;color:var(--muted);margin-bottom:6px;">每日 Token 用量</div>' + __barRows(rows, 'date', 'tokens', __fmtTokens)
        : '<div style="font-size:11px;color:var(--muted);">近 ' + r.days + ' 天暂无用量记录</div>';
    }
    if (acc) acc.innerHTML = (r.byAccount || []).length ? __barRows(r.byAccount, 'name', 'tokens', __fmtTokens) : '<div class="empty">暂无数据</div>';
    if (mod) mod.innerHTML = (r.byModel || []).length ? __barRows(r.byModel, 'model', 'tokens', __fmtTokens) : '<div class="empty">暂无数据</div>';
    if (top) {
      top.innerHTML = (r.topSessions || []).map(s =>
        '<tr><td>' + escapeHtml(s.title || '') + '</td><td>' + escapeHtml(s.account || '') + '</td><td>' + escapeHtml(s.model || '') + '</td>' +
        '<td style="text-align:right;font-variant-numeric:tabular-nums;">' + __fmtTokens(s.tokens) + '</td><td>' + escapeHtml(s.updatedAt || '') + '</td></tr>'
      ).join('') || '<tr><td colspan="5" class="empty">暂无数据</td></tr>';
    }
  } catch (e) {
    sum.textContent = '统计失败：' + String(e);
  }
}

async function loadOfficialUsage() {
  const el = document.getElementById('stats-official');
  if (el) el.textContent = '正在逐账号查询官方 billing 接口（只读，可能耗时数秒）…';
  try {
    const r = await invoke('official_usage_fetch', { days: 30 });
    if (!r || !r.ok) {
      if (el) el.textContent = '未取到官方积分数据：' + ((r && r.error) || '全部账号失败，详见下方）');
    }
    if (el && r) {
      const accHtml = (r.accounts || []).map(a => {
        const head = escapeHtml(a.name || a.uid || '');
        return a.error
          ? '<div style="font-size:11px;color:var(--muted);">' + head + '：' + escapeHtml(a.error) + '</div>'
          : '<div style="font-size:11px;">' + head + '：<b>' + (Number(a.credit) || 0).toFixed(2) + '</b> 积分 · ' + (a.requests || 0) + ' 次请求</div>';
      }).join('');
      const modelHtml = (r.byModel || []).length
        ? '<div style="margin-top:8px;">' + __barRows(r.byModel, 'model', 'credit', v => v.toFixed(2)) + '</div>' : '';
      el.innerHTML = '<div style="font-size:11px;color:var(--muted);margin-bottom:4px;">官方积分消耗（近 ' + (r.days || 30) + ' 天，' + (r.okAccounts || 0) + ' 个账号成功）</div>' +
        accHtml + modelHtml;
    }
    NotifyCenter.push(r && r.ok ? ('官方积分：' + (Number(r.totalCredit) || 0).toFixed(2) + '（' + (r.totalRequests || 0) + ' 次请求）') : '官方积分查询失败', r && r.ok ? 'ok' : 'err');
  } catch (e) {
    if (el) el.textContent = '查询失败：' + String(e);
  }
}

// ───────────────────────── 多客户端 ─────────────────────────
async function loadClientsStatus() {
  const el = document.getElementById('clients-list');
  if (!el) return;
  el.textContent = '检测中…';
  try {
    const r = await invoke('clients_status');
    const rows = (r && r.clients) || [];
    el.innerHTML = '<div style="font-size:11px;color:var(--muted);margin-bottom:4px;">已安装 ' + ((r && r.installedCount) || 0) + ' 个 · 完整支持 ' + ((r && r.supportedCount) || 0) + ' 个</div>' +
      rows.map(c => {
        const tag = c.installed ? (c.supported ? '✅ 支持' : '☑ 仅检测') : '－ 未安装';
        const uid = c.currentUid ? ('<div style="font-size:10px;color:var(--muted);word-break:break-all;">uid: ' + escapeHtml(String(c.currentUid)) + '</div>') : '';
        return '<div style="padding:5px 0;border-bottom:1px solid var(--line);">' +
          '<div style="display:flex;gap:6px;align-items:center;font-size:12px;"><b>' + escapeHtml(c.name || c.id || '') + '</b>' +
          '<span style="font-size:10px;color:var(--muted);">' + tag + (c.running ? ' · 运行中' : '') + '</span></div>' +
          '<div style="font-size:10px;color:var(--muted);word-break:break-all;">目录：' + escapeHtml(c.dataDir || '—') + '</div>' +
          uid +
          '<div style="font-size:10px;color:var(--muted);">' + escapeHtml(c.note || '') + '</div>' +
          '</div>';
      }).join('');
  } catch (e) {
    el.textContent = '检测失败：' + String(e);
  }
}

// ───────────────────────── 会话关联 ─────────────────────────
async function loadSessionLinks() {
  const el = document.getElementById('links-list');
  if (!el) return;
  el.textContent = '加载中…';
  try {
    const r = await invoke('session_links_list');
    if (!r || !r.ok) { el.textContent = '加载失败：' + ((r && r.error) || '未知'); return; }
    const groups = r.groups || [];
    if (!groups.length) {
      el.innerHTML = '<div style="font-size:11px;color:var(--muted);">暂无关联组。点下方「扫描可关联会话」查找跨账号的同名会话副本。</div>';
      return;
    }
    el.innerHTML = groups.map(g => {
      const ms = (g.members || []).map(m =>
        '<div style="display:flex;justify-content:space-between;gap:6px;font-size:11px;">' +
        '<span>' + escapeHtml(m.name || String(m.uid || '').slice(0, 8)) +
        (m.isLatest ? ' <span style="color:var(--green);">最新</span>' : (m.lagging ? ' <span style="color:var(--amber);">落后</span>' : '')) +
        (m.exists === false ? ' <span style="color:var(--red);">缺失</span>' : '') + '</span>' +
        '<span style="color:var(--muted);">' + __fmtTokens(m.used) + ' tok</span></div>'
      ).join('');
      return '<div style="padding:6px 0;border-bottom:1px solid var(--line);">' +
        '<div style="display:flex;align-items:center;gap:6px;font-size:12px;"><b>' + escapeHtml(g.title || '') + '</b>' +
        (g.inSync ? '<span style="color:var(--green);font-size:10px;">已同步</span>' : '<span style="color:var(--amber);font-size:10px;">' + (g.lagging || 0) + ' 个落后</span>') + '</div>' +
        ms +
        '<div style="margin-top:4px;display:flex;gap:6px;">' +
        '<button class="mini secondary" onclick="syncSessionLink(\'' + g.id + '\')">同步</button>' +
        '<button class="mini secondary" onclick="deleteSessionLink(\'' + g.id + '\')">解除</button>' +
        '</div></div>';
    }).join('');
  } catch (e) {
    el.textContent = '加载失败：' + String(e);
  }
}

async function scanSessionLinks() {
  const el = document.getElementById('links-candidates');
  if (!el) return;
  el.textContent = '扫描中…';
  try {
    const r = await invoke('session_links_scan');
    if (!r || !r.ok) { el.textContent = '扫描失败：' + ((r && r.error) || '未知'); return; }
    const cands = r.candidates || [];
    if (!cands.length) {
      el.innerHTML = '<div style="font-size:11px;color:var(--muted);">未发现跨账号的同名会话副本（需要同一标题的会话在两个及以上账号下存在）。</div>';
      return;
    }
    el.innerHTML = '<div style="font-size:11px;color:var(--muted);margin-bottom:4px;">发现 ' + cands.length + ' 组候选</div>' +
      cands.map(c => {
        const t = c.title || '';
        const ms = (c.members || []).map(m => escapeHtml(m.name || String(m.uid || '').slice(0, 8))).join(' / ');
        return '<div style="display:flex;justify-content:space-between;gap:6px;align-items:center;padding:3px 0;font-size:11px;">' +
          '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + escapeHtml(t) + '">' + escapeHtml(t) + ' <span style="color:var(--muted);">（' + ms + '）</span></span>' +
          '<button class="mini" onclick="createSessionLink(this.dataset.t)" data-t="' + escapeHtml(t) + '">建立关联</button></div>';
      }).join('');
  } catch (e) {
    el.textContent = '扫描失败：' + String(e);
  }
}

async function createSessionLink(title) {
  try {
    const r = await invoke('session_links_create', { title });
    NotifyCenter.push(r && r.ok ? ('已建立关联：' + title) : ('建立失败：' + ((r && r.error) || '未知')), r && r.ok ? 'ok' : 'err');
    if (r && r.ok) { scanSessionLinks(); loadSessionLinks(); }
  } catch (e) { NotifyCenter.push('建立失败：' + String(e), 'err'); }
}

async function syncSessionLink(id) {
  if (!confirm('将以最新成员为源，把元数据与用量同步到落后成员（写前自动备份 workbuddy.db）。继续？')) return;
  try {
    const r = await invoke('session_links_sync', { groupId: id });
    NotifyCenter.push(r && r.ok ? ('已同步 ' + r.synced + ' 个成员') : ('同步失败：' + ((r && r.error) || '未知')), r && r.ok ? 'ok' : 'err');
    if (r && r.ok) loadSessionLinks();
  } catch (e) { NotifyCenter.push('同步失败：' + String(e), 'err'); }
}

async function deleteSessionLink(id) {
  try {
    const r = await invoke('session_links_delete', { groupId: id });
    if (r && r.ok) { loadSessionLinks(); NotifyCenter.push('已解除关联', 'info'); }
  } catch (e) {}
}

// ───────────────────────── 注册 tab 懒加载 ─────────────────────────
try {
  if (typeof TAB_LOADERS === 'object') TAB_LOADERS.stats = () => loadUsageStats();
} catch (e) {}
