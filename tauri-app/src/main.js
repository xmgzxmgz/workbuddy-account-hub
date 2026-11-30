// WorkBuddy 账户中枢 — Tauri 桌面前端（调用 Rust Command 替代 fetch）
// 网络/账号操作全部走 Tauri invoke（无 Web 版）。
(function(){
  try { const el = document.getElementById('boot-log'); if (el) { el.textContent = '脚本入口已执行…'; el.className = 'show'; } }
  catch (e) {}
})();
window.onerror = function(msg, src, line, col, err) {
  const el = document.getElementById('boot-log');
  if (el) { el.textContent = '脚本错误 L' + line + ': ' + msg; el.className = 'show err'; }
  console.error('window.onerror', msg, 'line', line, err);
};
function rawInvoke(cmd, args = {}) {
  if (!window.__TAURI__ || !window.__TAURI__.core || typeof window.__TAURI__.core.invoke !== 'function') {
    return Promise.reject(new Error('Tauri API 尚未注入'));
  }
  return window.__TAURI__.core.invoke(cmd, args);
}
// 带超时保护的 invoke，避免启动时 IPC 未就绪导致无限挂起
function invokeWithTimeout(cmd, args = {}, ms = 8000) {
  return Promise.race([
    rawInvoke(cmd, args),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Tauri invoke 超时: ' + cmd)), ms))
  ]);
}
const invoke = rawInvoke;

function $(id) { return document.getElementById(id); }
function bootLog(msg, cls = '') {
  let el = $('boot-log');
  if (!el) {
    // 若 index.html 未就绪，动态创建一个可见条
    el = document.createElement('div');
    el.id = 'boot-log';
    el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;padding:6px 10px;background:#1b212b;color:#e6e6e6;font-size:12px;border-bottom:1px solid #2a2f3a;';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = 'show ' + cls;
  console.log('[boot]', msg);
}
// ===== 右上角历史消息中心（保存最近 100 条 toast/通知） =====
const NotifyCenter = {
  key: 'acc_hub_notifications_v1',
  max: 100,
  list() {
    try { return JSON.parse(localStorage.getItem(this.key)) || []; } catch (e) { return []; }
  },
  save(arr) {
    try { localStorage.setItem(this.key, JSON.stringify(arr.slice(0, this.max))); } catch (e) {}
    this.updateBadge();
  },
  push(msg, type) {
    const arr = this.list();
    arr.unshift({ t: Date.now(), msg: String(msg), type: type || '' });
    this.save(arr);
    this.render();
  },
  clear() {
    this.save([]);
    this.render();
  },
  updateBadge() {
    const n = this.list().length;
    const b = $('notify-badge');
    if (b) { b.textContent = n > 99 ? '99+' : String(n); b.style.display = n ? 'flex' : 'none'; }
  },
  render() {
    const list = $('notify-list'); if (!list) return;
    const arr = this.list();
    if (!arr.length) { list.innerHTML = '<div class="notify-empty">暂无消息</div>'; return; }
    list.innerHTML = arr.map((it, i) => {
      const time = new Date(it.t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const cls = 'notify-item' + (it.type === 'err' ? ' err' : it.type === 'ok' ? ' ok' : '');
      return `<div class="${cls}" onclick="showNotifyDetail(${i})"><div class="t">${time}</div><div class="m">${escapeHtml(it.msg)}</div></div>`;
    }).join('');
  }
};
function toggleNotify() {
  const d = $('notify-dropdown'); if (!d) return;
  const show = d.classList.toggle('show');
  if (show) NotifyCenter.render();
}
// ===== 顶栏「⋯ 更多」下拉（v0.6.19 界面瘦身）=====
function toggleMore() {
  const d = $('more-dropdown'); if (!d) return;
  d.classList.toggle('show');
}
function closeMore() {
  const d = $('more-dropdown'); if (d) d.classList.remove('show');
}
// 原始返回（调试）面板默认隐藏，只在需要排查时从「⋯」展开
function toggleRawPanel() {
  const p = $('raw-panel'); if (!p) return;
  const willShow = p.style.display === 'none' || !p.style.display;
  p.style.display = willShow ? 'block' : 'none';
  if (willShow) p.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// 点空白处关闭「⋯」菜单（与通知下拉同一行为）
document.addEventListener('click', (e) => {
  const wrap = $('more-wrap');
  if (wrap && !wrap.contains(e.target)) closeMore();
});
function clearNotify() { NotifyCenter.clear(); }
function showNotifyDetail(i) {
  const arr = NotifyCenter.list(); const it = arr[i]; if (!it) return;
  $('notify-detail-time').textContent = new Date(it.t).toLocaleString('zh-CN');
  $('notify-detail-body').textContent = it.msg;
  $('notify-detail').classList.add('show');
}
function closeNotifyDetail() { $('notify-detail').classList.remove('show'); }
// 点击页面其他区域关闭下拉
document.addEventListener('click', function(e) {
  const w = $('notify-wrap');
  if (w && !w.contains(e.target)) { const d = $('notify-dropdown'); if (d) d.classList.remove('show'); }
});

function toast(msg, type) {
  // 右下角动态弹窗：支持多条堆叠，停留更久（5000ms），可点击关闭
  NotifyCenter.push(msg, type);
  let box = $('toast-box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast-box';
    box.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:60;display:flex;flex-direction:column;gap:10px;align-items:flex-end;pointer-events:none;';
    document.body.appendChild(box);
  }
  const el = document.createElement('div');
  el.className = 'toast show' + (type ? ' ' + type : '');
  el.style.pointerEvents = 'auto';
  el.textContent = msg;
  box.appendChild(el);
  const timer = setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 280);
  }, 9000);
  el.onclick = () => { clearTimeout(timer); el.remove(); };
  // 最多保留 4 条，超出移除最旧
  while (box.children.length > 4) box.firstChild.remove();
}
function shortUid(u) { return u ? u.slice(0, 8) + '…' : '(空)'; }

const num2 = v => Number(v ?? 0);
const isTrial = a => Number(a.CapacityType) === 4;
const pad = n => String(n).padStart(2, '0');
function fmt(ms) {
  if (!ms) return '—';
  const t = ms < 1e12 ? ms * 1000 : ms;
  const d = new Date(t); if (isNaN(d)) return String(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function daysLeft(ms) {
  if (!ms) return null;
  const t = ms < 1e12 ? ms * 1000 : ms;
  const d = new Date(t); if (isNaN(d)) return null;
  return Math.ceil((d - Date.now()) / 86400000);
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }  // v0.6.27 补引号：内联 onclick/title 属性的注入面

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

// ===== 账号列展示（干净脱敏，避免 privacy 拆三段导致的乱码观感） =====
// 手机号 → 138****7093；中文昵称/名字原样；无昵称时回退脱敏 uid（3913••d3）
function acctUidMask(uid) {
  const s = String(uid == null ? '' : uid);
  if (!s) return '—';
  if (s.length <= 6) return s;
  return s.slice(0, 4) + '••' + s.slice(-2);
}
function acctLabel(a) {
  const nick = (a && (a.nickname || a.name)) || '';
  if (/^\d{11}$/.test(nick)) return nick.slice(0, 3) + '****' + nick.slice(-4); // 11 位手机号脱敏
  if (nick) return nick; // 昵称/中文名等原样显示
  return acctUidMask(a && a.uid);
}

// 手机号/数字账号脱敏：138****7093（长度不足或空直接原样/—）
function maskPhone(p) {
  const s = String(p == null ? '' : p);
  if (!s || s === '—') return '—';
  if (s.length <= 6) return s;
  return s.slice(0, 3) + '****' + s.slice(-4);
}

// ===== 侧边栏：账号管理（快照 / 切换） =====
let accountsCache = [];
function renderSidebar(j) {
  // 当前账号用「账号键」比较：企业版 key 是 <uid>@<eid>，与 uid 不同
  const cur = j.current_key || (j.login && j.login.uid);
  window.__currentKey = cur;
  if (j.login) {
    $('me-av').textContent = '👤';
    $('me-nm').innerHTML = escapeHtml(acctLabel({ nickname: j.login.nickname, uid: j.login.uid }));
    $('me-id').innerHTML = escapeHtml(acctUidMask(j.login.uid));
    const typeMap = { personal: '个人版', ultimate: '企业版', premium: '会员版', free: '免费版' };
    $('me-type').textContent = typeMap[j.login.type] || j.login.type || '—';
  }
  const al = $('acc-list'); al.innerHTML = '';
  const regs = j.registered_accounts || [];
  accountsCache = regs;
  showAccountList(regs, cur);

  const dl = $('dir-list'); dl.innerHTML = '';
  const dirs = (j.local_accounts && j.local_accounts.accounts) || [];
  if (!dirs.length) { dl.innerHTML = '<div class="empty">无本地目录</div>'; }
  dirs.forEach(d => {
    const div = document.createElement('div');
    div.className = 'dir' + (d.has_login ? ' has' : '') + (d.is_current ? ' active' : '');
    const tag = d.has_login ? '有登录态' : '空目录';
    div.innerHTML = `<span>📁 ${d.name}</span><span class="sz">${d.size} · ${tag}</span>`;
    div.title = d.name;
    div.onclick = () => selectDir(d, dirs);
    dl.appendChild(div);
  });
}

// ===== v0.6.28 调研同类项目引入：账户档案增强（邀请码 + 企业信用额度）=====
async function loadProfileExtras() {
  try {
    // v0.6.36：三个独立接口并行拉（此前串行 await，慢机器上档案附加行要等三次网络往返）
    const [inv, usg] = await Promise.all([
      invoke('get_invite').catch(() => null),
      invoke('enterprise_usage').catch(() => null),
    ]);
    const kv = $('kv-account'); if (!kv) return;
    let extra = '';
    // issue #8：5.12+ 双层架构（启动器 + versions/<ver>/WorkBuddy-app.exe）
    // —— 启动器带完整性校验、不再透传旧握手，切换必须先知道架构
    const arch = await invoke('client_arch').catch(() => null);
    if (arch && arch.version) {
      const isLauncher = !!arch.launcher;
      const canDirect = !!(arch.app_exe && arch.app_exe.length);
      extra += `<div class="item" data-extra="1"><span class="k">启动架构</span><span class="v">${isLauncher
        ? (canDirect ? '5.12+ 双层（已定位 app.exe，切换走直启）' : '<span style="color:var(--amber)">5.12+ 双层（未找到 app.exe，切换已禁用）</span>')
        : '单体（旧架构，劫持可用）'}</span></div>`;
      // 通知只推一次（renderAccount 每次重绘都会触发本函数，不能每次都弹）
      if (isLauncher && !canDirect && !window.__archWarned) {
        window.__archWarned = true;
        NotifyCenter.push(`⚠ 检测到客户端 ${arch.version} 新架构但缺少 WorkBuddy-app.exe：切换功能已禁用，避免登录态损坏。请在 ⚙ 设置里手动指定该文件。`, 'err');
      }
    }
    if (inv && inv.ok && inv.invite_code) {
      extra += `<div class="item" data-extra="1"><span class="k">邀请码</span><span class="v"><code>${escapeHtml(inv.invite_code)}</code> · 已邀 ${Number(inv.invited_count) || 0} 人
        <button class="mini" onclick="navigator.clipboard.writeText('${escapeHtml(inv.invite_code)}');toast('邀请码已复制','ok')">复制</button></span></div>`;
    }
    const j = window.__login || {};
    if (j.type === 'ultimate') {
      const d = usg && usg.body && usg.body.data;
      if (d && d.credit != null) {
        extra += `<div class="item" data-extra="1"><span class="k">企业信用</span><span class="v">剩余 ${Number(d.credit).toFixed(1)} · 已用 ${Number(d.used || 0).toFixed(1)}</span></div>`;
      }
    }
    // 幂等重绘：先删自己加过的行再追加。
    // 此前用 dataset.extrasDone 做一次性标志 —— 但标志挂在容器元素上永存，
    // 后续 renderAccount 重建 innerHTML 后不再追加，行就"消失"了（issue #8 反馈①）。
    kv.querySelectorAll('[data-extra]').forEach(n => n.remove());
    if (extra) kv.insertAdjacentHTML('beforeend', extra);
  } catch (e) { /* 静默：附加信息失败不影响主档案 */ }
}

let selectedDir = null;
function selectAccount(a, all) {
  document.querySelectorAll('#acc-list .acc').forEach(el => {
    // 用 dataset.uid（存的是账号键）比较，不能再用 .s 文本——它现在含企业 ID
    el.classList.toggle('active', el.dataset.uid === (a.key || a.uid));
  });
  showAccountDetail(a, all);
}
function selectDir(d, all) {
  selectedDir = d.name;
  document.querySelectorAll('#dir-list .dir').forEach(el => el.classList.remove('active'));
  event.currentTarget.classList.add('active');
  $('kv-account').innerHTML =
    `<div class="item"><span class="k">目录名</span><span class="v">${d.name}</span></div>` +
    `<div class="item"><span class="k">磁盘占用</span><span class="v">${d.size}</span></div>` +
    `<div class="item"><span class="k">是否含登录态</span><span class="v">${d.has_login ? '是' : '否'}</span></div>` +
    `<div class="item"><span class="k">当前登录</span><span class="v">${d.is_current ? '是' : '否'}</span></div>`;
  $('memo-foryou').textContent = d.has_login ? '该目录含独立登录态文件（workbuddy-desktop.info）。' : '该目录无登录态，可能是历史残留或空账号。';
}

function showAccountDetail(a, all) {
  // 修复：AccountInfo 无 lastLogin 字段（旧逻辑 `all.find(x => x.lastLogin)` 恒为 undefined，
  // 且 `shortUid(a.uid)` 与全量 uid 永不相等 → isCur 恒 false，当前账号也误显示"需切换"）。
  // 改判：AccountInfo.current 字段（后端 list_accounts 已带）或当前登录 uid。
  const curUid = (window.__login && window.__login.uid) || ((all.find(x => x.current) || {}).uid);
  const isCur = a.current === true || (curUid && a.uid === curUid);
  const items = [
    ['昵称', acctLabel(a)],
    ['UID', acctUidMask(a.uid)],
    ['手机号', maskPhone(a.phoneNumber)],
    ['账号类型', escapeHtml(a.type === 'personal' ? '个人' : '—')], ['最近登录', a.lastLogin ? '是' : '否'],
    ['创建者', a.isCreator ? '是' : '否'], ['管理员', a.isAdmin ? '是' : '否'],
  ];
  $('kv-account').innerHTML = items.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  $('kv-jwt').innerHTML = '<span class="empty">已选账号非当前登录态，JWT/积分需切换 WorkBuddy 登录后查看</span>';
  $('memo-foryou').textContent = isCur ? '（当前登录账号，刷新全部可加载记忆画像）' : '（需在 WorkBuddy 中切换到该账号后才能读取其记忆画像）';
  $('pkg-body').innerHTML = '';
  $('raw-out').innerHTML = '已选中账号：' + acctLabel(a) + ' (' + acctUidMask(a.uid) + ')\n<span class="dim">' +
    (isCur ? '即当前登录态，点「刷新全部」加载完整数据。' : '非当前登录态。本工具只读当前登录态文件，无法直接拉取该账号远程数据（需先在 WorkBuddy 切换账号）。') + '</span>';
}

// ===== 渲染各板块（与 web 版一致） =====
function renderAccount(j) {
  if (!j || !j.uid) {
    // 区分「真没登录」与「新版客户端加密登录态（$wbEncrypted）：token 读不出但文件在」
    if (window.__authEncrypted) {
      $('kv-account').innerHTML = '<span class="perm-denied">⚠ 登录态已加密（$wbEncrypted）且自动解密失败<br>未找到官方 WorkBuddy.exe —— <a href="#" onclick="openSettings();return false;" style="color:var(--amber);text-decoration:underline;">打开 ⚙ 设置手动指定路径</a></span>';
    } else {
      $('kv-account').innerHTML = '<span class="empty">未找到登录态</span>';
    }
    return;
  }
  const items = [
    ['昵称', acctLabel({ nickname: j.nickname, uid: j.uid })],
    ['UID', acctUidMask(j.uid)],
    ['UIN', maskPhone(j.uin)],
    ['账号类型', escapeHtml(j.type === 'personal' ? '个人账号' : (j.type || '—'))],
    ['手机号', maskPhone(j.phoneNumber)],
    ['最近登录', j.lastLogin ? '是' : '否'], ['管理员', j.isAdmin ? '是' : '否'],
  ];
  $('kv-account').innerHTML = items.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  const st = $('status-text'); if (st) st.innerHTML = '已读取 ' + acctLabel({ nickname: j.nickname, uid: j.uid }) + ' · ' + acctUidMask(j.uid);
}
function renderJwt(j) {
  if (!j || j.error) { $('kv-jwt').innerHTML = '<span class="empty">解析失败</span>'; $('jwt-ring').style.setProperty('--p', 0); return; }
  const items = [
    ['签发者', escapeHtml(j.issuer || '—')],
    ['主题', privacy(j.subject, { head: 6, tail: 4 })],
    ['受众', privacy(j.audience, { head: 4, tail: 4 })],
    ['授权方', escapeHtml(j.azp || '—')], ['邮箱验证', j.email_verified ? '是' : '否'],
    ['用户名', privacy(j.preferred_username, { head: 3, tail: 3, safe: !j.preferred_username })],
    ['签发时间', escapeHtml(j.issued_at || '—')], ['过期时间', escapeHtml(j.expires_at || '—')],
  ];
  $('kv-jwt').innerHTML = items.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v || '—'}</span></div>`).join('');
  const days = j.remaining_days ?? 0;
  const pct = Math.max(0, Math.min(100, Math.round(days / 90 * 100)));
  $('jwt-ring').style.setProperty('--p', pct);
  $('jwt-ring').style.setProperty('--c', days < 15 ? 'var(--red)' : (days < 30 ? 'var(--amber)' : 'var(--green)'));
  $('jwt-days').textContent = days;
  $('ov-jwt').textContent = days + ' 天';
  $('ov-jwt-m').textContent = '过期 ' + (j.expires_at || '—').slice(0, 10);
  // 2026-09-08 实测：本机 JWT 的 iat 每天都在变（客户端重新认证时自动续签），
  // 所以剩余天数总是 ≈60 天——这是官方会话机制，不是显示错误。如实标注避免误解。
  const note = $('jwt-note');
  if (note) {
    note.innerHTML = 'ℹ️ 剩余天数总是 ≈60 天属正常现象：官方 Keycloak 会话会自动续签，' +
      '客户端每次重新认证都会刷新 token（签发时间更新、剩余天数重置）。' +
      '只有长期不打开客户端、或官方吊销会话时剩余天数才会真正下降。';
  }
}
function renderEnv(j) {
  if (!j) { $('kv-env').innerHTML = '<span class="empty">无数据</span>'; return; }
  const items = [
    ['WorkBuddy 版本', j.version || '—'], ['构建号', j.build || '—'],
    ['安装大小', j.appSize || '—'], ['系统平台', j.platform], ['架构', j.arch], ['Node', j.node],
  ];
  $('kv-env').innerHTML = items.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v || '—'}</span></div>`).join('');
}
function parseQuota(body) {
  const data = body?.data?.Response?.Data;
  if (!data || !data.Accounts) return null;
  const accs = data.Accounts;
  const pkgs = accs.map(a => ({
    name: a.PackageName, resource_id: a.ResourceId, trial: isTrial(a),
    remain: num2(a.CapacityRemainPrecise ?? a.CapacityRemain),
    used: num2(a.CapacityUsedPrecise ?? a.CapacityUsed),
    size: num2(a.CapacitySizePrecise ?? a.CapacitySize),
    cycle_end: a.CycleEndTime, deduction_end: a.DeductionEndTime,
  }));
  const gift = pkgs.filter(p => !p.trial);
  const trial = pkgs.filter(p => p.trial);
  const sum = (arr, k) => arr.reduce((s, x) => s + x[k], 0);
  // 最早到期只看「还有剩余积分」的包；已用尽的包到期即失效，不参与任何展示
  let soonest = null;
  for (const a of gift) { if (!(a.remain > 0)) continue; const dl = daysLeft(a.deduction_end); if (dl === null) continue; if (!soonest || dl < soonest.dl) soonest = { dl, a }; }
  return {
    pkgs, gift, trial,
    giftRemain: sum(gift, 'remain'), giftUsed: sum(gift, 'used'), giftSize: sum(gift, 'size'),
    trialRemain: sum(trial, 'remain'),
    grandRemain: sum(pkgs, 'remain'), grandUsed: sum(pkgs, 'used'), grandSize: sum(pkgs, 'size'),
    soonest, usePct: sum(pkgs, 'size') > 0 ? Math.round(sum(pkgs, 'used') / sum(pkgs, 'size') * 100) : 0,
  };
}
// 后端标准化解析（packages + 汇总）适配为前端渲染所需的 q 结构
function adaptParsed(p) {
  const pkgs = (p.packages || []).map(x => ({
    name: x.name, resource_id: x.resource_id, trial: x.trial,
    remain: x.remain, used: x.used, size: x.size,
    cycle_end: x.cycle_end, deduction_end: x.deduction_end, is_unlimited: x.is_unlimited
  }));
  const gift = pkgs.filter(x => !x.trial), trial = pkgs.filter(x => x.trial);
  const sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  // 最早到期只看「还有剩余积分」的包；已用尽的包到期即失效，不参与任何展示
  let soonest = null;
  for (const a of gift) { if (!(a.remain > 0)) continue; const dl = daysLeft(a.deduction_end); if (dl === null) continue; if (!soonest || dl < soonest.dl) soonest = { dl, a }; }
  return {
    pkgs, gift, trial,
    giftRemain: sum(gift, 'remain'), giftUsed: sum(gift, 'used'), giftSize: sum(gift, 'size'),
    trialRemain: sum(trial, 'remain'),
    grandRemain: sum(pkgs, 'remain'), grandUsed: sum(pkgs, 'used'), grandSize: sum(pkgs, 'size'),
    soonest, usePct: (p.usePct != null ? p.usePct : 0), hasUnlimited: p.hasUnlimited
  };
}
function renderQuota(payload) {
  // 权限受限：计费读取仍被官方网关拒绝，给出清晰说明而非空白
  if (payload && payload.permission_denied) {
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('ov-gift', '—'); set('ov-gift-m', '读取被拦截');
    set('ov-trial', '—'); set('ov-trial-m', '读取被拦截');
    set('ov-grand', '—'); set('ov-grand-m', '读取被拦截');
    set('q-use', '—'); set('q-use-m', '—');
    set('q-count', '—'); set('q-expire', '受限');
    const en = $('expire-note'); if (en) en.innerHTML = '⚠ 该账号计费额度读取仍被官方网关拒绝（已自动附加浏览器 UA 仍失败，可能为账号权限或网关风控限制）。签到与宠物能量不受影响。';
    const tb = $('pkg-body'); if (tb) tb.innerHTML = '<tr><td colspan="8" class="perm-denied">计费读取被网关拒绝 · 当前无法读取额度</td></tr>';
    const track = $('axis-track'); if (track) track.querySelectorAll('.axis-dot').forEach(n => n.remove());
    window.__quota = null;
    return;
  }
  // 优先用后端标准化解析（parsed：含别名兼容/合并/企业不限量），失败回退前端 parseQuota 解析原始 body
  let q;
  if (payload && payload.parsed && Array.isArray(payload.parsed.packages)) {
    q = adaptParsed(payload.parsed);
  } else {
    q = parseQuota((payload && payload.body) ? payload.body : payload);
  }
  if (!q) return;
  const { pkgs, gift, trial, giftRemain, giftUsed, giftSize, trialRemain, grandRemain, grandUsed, grandSize, soonest, usePct } = q;
  // 已用尽（remain≤0）的包不参与任何展示：计数、时间轴、明细表全部过滤
  const visPkgs = pkgs.filter(p => p.remain > 0);
  const visGift = gift.filter(p => p.remain > 0);
  const visTrial = trial.filter(p => p.remain > 0);
  $('ov-gift').textContent = giftRemain.toFixed(2);
  $('ov-gift-m').textContent = `已用 ${giftUsed.toFixed(2)} / ${giftSize.toFixed(2)} · ${visGift.length} 包`;
  $('ov-trial').textContent = trialRemain.toFixed(2);
  $('ov-trial-m').textContent = `体验版 · ${visTrial.length} 个`;
  $('ov-grand').textContent = grandRemain.toFixed(2);
  $('ov-grand-m').textContent = `已用 ${grandUsed.toFixed(2)} / ${grandSize.toFixed(2)}`;
  $('q-use').textContent = usePct + '%';
  $('q-use-m').textContent = `${grandUsed.toFixed(2)} / ${grandSize.toFixed(2)}`;
  $('q-count').textContent = visPkgs.length;
  $('q-expire').textContent = soonest ? (soonest.dl <= 0 ? '已过期' : soonest.dl + ' 天') : '长期';
  const track = $('axis-track');
  const dots = visGift.map(p => {
    const dl = daysLeft(p.deduction_end);
    if (dl === null) return '';
    const pos = Math.max(6, Math.min(94, 6 + (dl / 90) * 88));
    const near = dl <= 30;
    const label = dl <= 0 ? '已过期' : (dl + '天');
    return `<div class="axis-dot ${near ? 'near' : ''}" style="left:${pos}%;"><div class="pt"></div><span class="d">${label}</span></div>`;
  }).join('');
  track.querySelectorAll('.axis-dot').forEach(n => n.remove());
  track.insertAdjacentHTML('beforeend', dots);
  const tb = $('pkg-body'); tb.innerHTML = '';
  for (const a of visPkgs) {
    const pct = a.size > 0 ? Math.round(a.used / a.size * 100) : 0;
    const dl = daysLeft(a.deduction_end);
    const pill = a.trial ? '<span class="pill trial">体验版</span>' : '<span class="pill gift">赠送包</span>';
    const exp = (dl !== null) ? (dl <= 30 ? `<span class="soon">${fmt(a.deduction_end)} (${dl}天)</span>` : fmt(a.deduction_end)) : '—';
    tb.appendChild(row([
      `${a.name || '—'}<div class="meta" style="color:var(--muted);font-size:10px;">${a.resource_id || ''}</div>`, pill,
      a.remain.toFixed(2), a.used.toFixed(2), a.size.toFixed(2),
      a.cycle_end || '—', exp,
      `<div class="bar"><i style="width:${pct}%"></i></div><span class="meta" style="color:var(--muted);font-size:10px;">${pct}%</span>`
    ]));
  }
  // 30 天内到期（v0.6.10 重构）：原实现把几十个包用「；」串成一行文字墙，可读性差。
  // 改为：摘要一行（数量/总额度/最近到期）+ 紧凑日期芯片（默认只展示最近 6 个）+ 点击展开全部。
  const seenRid = new Set();
  const soon = gift.filter(p => {
    const dl = daysLeft(p.deduction_end);
    if (dl === null || dl > 30) return false;
    if (!(p.remain > 0.004)) return false;          // 剩余≤0 的已用尽
    if (seenRid.has(p.resource_id)) return false;  // 同资源去重
    seenRid.add(p.resource_id);
    return true;
  }).sort((x, y) => daysLeft(x.deduction_end) - daysLeft(y.deduction_end));
  const $note = $('expire-note');
  if (!soon.length) {
    $note.textContent = '近期无待用套餐到期。';
  } else {
    const totalRemain = soon.reduce((s, p) => s + p.remain, 0);
    const firstDl = daysLeft(soon[0].deduction_end);
    const expChip = p => {
      const d = daysLeft(p.deduction_end);
      const md = (p.deduction_end || '').slice(5, 10).replace('-', '/');
      const rem = (+p.remain.toFixed(2)).toString();
      return `<span class="exp-chip${d <= 3 ? ' urgent' : ''}" title="${escapeHtml(p.name || '')}｜${fmt(p.deduction_end)}（${d} 天后到期）">${md}<b>余${rem}</b></span>`;
    };
    const PREVIEW = 6, rest = soon.length - PREVIEW;
    const allChips = soon.map(expChip).join('');
    $note.innerHTML =
      `<div class="exp-sum">⏰ 30 天内到期 <b>${soon.length}</b> 个包 · 共余 <b>${totalRemain.toFixed(2)}</b> · 最近 <b>${fmt(soon[0].deduction_end)}</b>（${firstDl} 天后）</div>` +
      `<div class="exp-chips">${soon.slice(0, PREVIEW).map(expChip).join('')}` +
      (rest > 0 ? `<span class="exp-toggle" onclick="const m=this.parentNode.parentNode.querySelector('#exp-more');const on=m.style.display==='none';m.style.display=on?'':'none';this.textContent=on?'◂ 收起':'▸ 展开全部 ${rest} 个';">▸ 展开全部 ${rest} 个</span>` : '') +
      `</div>` +
      (rest > 0 ? `<div class="exp-chips" id="exp-more" style="display:none">${allChips}</div>` : '');
  }
  window.__quota = q;
  // Batch C：趋势记录 + 预算条（单账号视图）
  const _quid = payload && payload.login && payload.login.uid;
  if (_quid) { recordTrend(_quid, q.grandRemain); renderTrend(_quid); }
  renderBudgetBar(q);
}
function row(cells) { const tr = document.createElement('tr'); tr.innerHTML = cells.map((c, i) => `<td class="${i >= 2 && i <= 4 ? 'num' : ''}">${c}</td>`).join(''); return tr; }
function renderCheckin(body) {
  const d = body?.data;
  if (!d) return;
  $('ck-active').textContent = d.active ? '是' : '否';
  $('ck-today').textContent = d.today_checked_in ? '已签 ✓' : '未签';
  $('ck-today').style.color = d.today_checked_in ? 'var(--green)' : 'var(--fg)';
  $('ck-streak').textContent = (d.streak_days || 0) + ' 天';
  $('ck-credit').textContent = (d.today_credit || 0);
  const dates = (d.checkin_dates || []).slice(-16);
  // 修复：旧代码用 toISOString()（UTC 日期），北京时间 0-8 点会与本地日期错位一天。
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  $('ck-timeline').innerHTML = dates.length ? dates.map(dt => {
    const isToday = dt === today;
    return `<span class="chip ${isToday ? 'today' : 'done'}">${dt.slice(5)}</span>`;
  }).join('') : '<span class="empty">暂无记录</span>';
}
function renderMemory(body) {
  const d = body?.data;
  if (!d) { $('kv-memory').innerHTML = '<span class="empty">无数据</span>'; return; }
  const items = [
    ['用户 ID', acctUidMask(d.user_id)],
    ['用户名', escapeHtml(acctLabel({ nickname: d.user_name }))],
    ['更新时间', (d.updated_at || d.updatedAt || '—')], ['版本', d.version ?? '—'],
  ];
  $('kv-memory').innerHTML = items.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v || '—'}</span></div>`).join('');
  const raw = d.foryou_prompt || d.memory || '';
  const ptCls = keysRevealed ? 'privacy-text show' : 'privacy-text';
  $('memo-foryou').innerHTML = raw ? `<span class="${ptCls}">${escapeHtml(raw)}</span>` : '(空)';
  const box = $('memory-sections'); box.innerHTML = '';
  const bodyHtml = txt => `<div class="sec-body"><span class="${ptCls}">${escapeHtml(txt)}</span></div>`;
  if (raw) {
    const parts = raw.split(/^##\s+/m).filter(Boolean);
    parts.forEach(p => {
      const nl = p.indexOf('\n');
      const title = (nl > 0 ? p.slice(0, nl) : p).trim();
      const content = (nl > 0 ? p.slice(nl + 1) : '').trim();
      const det = document.createElement('details');
      det.className = 'sec'; det.open = false;
      det.innerHTML = `<summary>${escapeHtml(title)}</summary>${bodyHtml(content)}`;
      box.appendChild(det);
    });
    if (!parts.length) {
      const det = document.createElement('details'); det.className = 'sec'; det.open = false;
      det.innerHTML = `<summary>记忆内容</summary>${bodyHtml(raw)}`;
      box.appendChild(det);
    }
  } else { box.innerHTML = '<span class="empty">无记忆画像</span>'; }
  window.__memoryRaw = raw;
}

// ===== 导出报告（与 web 版一致） =====
function buildReport() {
  const L = window.__login || {};
  const q = window.__quota || {};
  const lines = [];
  lines.push('# WorkBuddy 账户快照');
  lines.push(`生成时间：${new Date().toLocaleString()}`);
  lines.push('');
  lines.push('## 账户');
  lines.push(`- 昵称/手机号：${L.nickname || '—'}`);
  lines.push(`- UID：${L.uid || '—'}`);
  lines.push(`- UIN：${L.uin || '—'}`);
  lines.push(`- 类型：${L.type === 'personal' ? '个人账号' : '—'}`);
  lines.push(`- 登录态剩余：${($('jwt-days').textContent || '—')} 天（过期 ${($('ov-jwt-m').textContent || '').replace('过期 ', '')}）`);
  if (q.pkgs) {
    // 已用尽的包不展示：明细与包数只统计 remain>0
    const visPkgsMd = q.pkgs.filter(p => p.remain > 0);
    const visGiftMd = q.gift.filter(p => p.remain > 0);
    const visTrialMd = q.trial.filter(p => p.remain > 0);
    lines.push(''); lines.push('## 积分额度');
    lines.push(`- 权益赠送包剩余：${q.giftRemain.toFixed(2)}（已用 ${q.giftUsed.toFixed(2)} / ${q.giftSize.toFixed(2)}，${visGiftMd.length} 包）`);
    lines.push(`- 体验版剩余：${q.trialRemain.toFixed(2)}（${visTrialMd.length} 个）`);
    lines.push(`- 全部剩余：${q.grandRemain.toFixed(2)}（已用 ${q.grandUsed.toFixed(2)} / ${q.grandSize.toFixed(2)}）`);
    lines.push(`- 总使用率：${q.usePct}%`);
    lines.push(`- 最早到期：${($('q-expire').textContent || '—')}`);
    lines.push('- 套餐明细：');
    visPkgsMd.forEach(p => {
      const dl = daysLeft(p.deduction_end);
      lines.push(`  - ${p.name} [${p.trial ? '体验版' : '赠送包'}] 剩余 ${p.remain.toFixed(2)} / ${p.size.toFixed(2)}，抵扣到期 ${p.deduction_end || '—'}${dl !== null ? ` (${dl}天)` : ''}`);
    });
  }
  const ck = window.__checkin || {};
  if (ck.data) {
    lines.push(''); lines.push('## 每日签到');
    lines.push(`- 活动进行中：${ck.data.active ? '是' : '否'}`);
    lines.push(`- 今日：${ck.data.today_checked_in ? '已签 ✓' : '未签'}`);
    lines.push(`- 连续：${ck.data.streak_days || 0} 天 · 今日得 ${ck.data.today_credit || 0}`);
    const dates = (ck.data.checkin_dates || []).slice(-8);
    if (dates.length) lines.push(`- 最近：${dates.join('、')}`);
  }
  const raw = window.__memoryRaw || '';
  if (raw) {
    lines.push(''); lines.push('## AI 记忆画像摘要');
    const parts = raw.split(/^##\s+/m).filter(Boolean);
    if (parts.length) parts.forEach(p => { const nl = p.indexOf('\n'); lines.push(`- ${nl > 0 ? p.slice(0, nl).trim() : p.trim()}`); });
    else lines.push(raw.slice(0, 200));
  }
  lines.push(''); lines.push('---'); lines.push('由 WorkBuddy 账户中枢（桌面端）生成');
  return lines.join('\n');
}
function openReport() { $('report-out').value = buildReport(); $('report-modal').classList.add('show'); }
function closeReport() { $('report-modal').classList.remove('show'); }
function copyReport() {
  const t = $('report-out'); t.select();
  navigator.clipboard?.writeText(t.value).then(
    () => { const b = document.querySelector('#report-modal .modal-foot button:last-child'); const o = b.textContent; b.textContent = '已复制 ✓'; setTimeout(() => b.textContent = o, 1500); },
    () => { document.execCommand('copy'); }
  );
}
if ($('report-modal')) $('report-modal').addEventListener('click', e => { if (e.target.id === 'report-modal') closeReport(); });

// ===== 账号操作 =====
// 备份所有已登记账号：当前账号全新备份（含最新登录态），其余账号归档其保存的快照。
// 登录态默认自动保存（App 启动时已调用 ensure_snapshot），无需手动「记住」。
async function backupAll() {
  try {
    toast('正在备份所有账号…');
    const rows = await invoke('backup_all');
    if (!rows || !rows.length) { toast('未发现可备份的账号'); return; }
    const okN = rows.filter(r => r.ok).length;
    const fails = rows.filter(r => !r.ok);
    toast('已备份 ' + okN + '/' + rows.length + ' 个账号' + (fails.length ? '，' + fails.length + ' 个失败（多为未保存过登录态）' : ''));
  } catch (e) { toast('备份失败: ' + e); }
}

// 启动时自动保存当前账号登录态（默认自动保存，无需手动操作）
async function ensureSnapshot() {
  try {
    const r = await invoke('ensure_snapshot');
    // existed=false 说明刚刚为「新出现的登录形态」建了快照（例如用户刚在客户端
    // 登录了企业版）。此时要刷新账号列表，让这个形态立刻出现在侧栏。
    if (r && r.existed === false) {
      bootLog('已自动保存新的登录态：' + (r.uid || ''), 'ok');
      refreshAccounts();
    }
    return r;
  } catch (e) { /* 无登录态时忽略 */ return null; }
}

// 手动保存「当前官方登录账号」的登录态（accessToken 等）到中枢保险库，
// 使其可切换/可备份。适用于：在官方客户端刚登录某账号后，点一下即可固化。
async function saveCurrentLogin() {
  try {
    const m = await invoke('snapshot_current');
    if (!m || m.uid == null) { toast('未读取到当前登录账号'); return; }
    toast('已保存当前账号登录态：' + (m.uid || '') + (m.auth_included ? '（含 token）' : ''));
    refreshAccounts();
  } catch (e) { toast('保存失败: ' + e); }
}

// ===== 账号切换 =====
// 切换中的账号，防止重复点击（切换较慢，重复点会叠加 IPC）
let switchingUid = null;
async function switchTo(uid) {
  // 一键切换：切换前自动备份当前账号（含 workbuddy.db 会话库）→ 写入目标登录态（真实 token + 真实 uid）
  // → 把源账号在 workbuddy.db 里的会话/自动化归属搬迁到目标账号名下（"搬"语义，用户核心诉求）
  // → 重启 WorkBuddy 以新登录态生效。切换前若 WorkBuddy 正在运行，后端会先优雅退出再换入（无需前端确认）。
  if (switchingUid) { toast('正在切换 ' + shortUid(switchingUid) + '，请稍候…'); return; }
  try {
    // 直接切换，不弹确认框；后端 switch_account 已在 WorkBuddy 运行时先优雅退出，避免回写覆盖。
    switchingUid = uid;
    try { showAccountList(accountsCache, (window.__login || {}).uid); } catch (e) {}
    toast('正在切换 ' + shortUid(uid) + '…');
    let r;
    try {
      r = await invoke('switch_account', { uid, allowUnverifiedWrite: false });
    } catch (e) {
      const msg = String(e);
      // 5.12+ 双层架构：auth.info 写回路径未经验证 → 弹确认框，用户接受才带 allow 重试
      if (msg.startsWith('UNVERIFIED_WRITE:')) {
        const ver = msg.split(':')[1].split('|')[0];
        const detail = msg.split('|').slice(1).join('|');
        const ok = await confirmModal(detail, `5.12+ 写回未验证（${ver}）——确认切换？`, '仍要切换');
        if (!ok) { switchingUid = null; try { showAccountList(accountsCache, (window.__login || {}).uid); } catch (e2) {} return; }
        r = await invoke('switch_account', { uid, allowUnverifiedWrite: true });
      } else { throw e; }
    }
    if (r) {
      toast('已切换到 ' + shortUid(r.uid) + ' ✅ WorkBuddy 正在重启生效…', 'ok');
      // 重启由后端 switch_account 同步完成（Rust 直接 launch_workbuddy），无需前端定时器，
      // 避免双开 WorkBuddy 实例。
      refreshAccounts();
      setTimeout(() => loadAll(), 1500);
    }
  } catch (e) {
    toast('切换失败: ' + e, 'err');
  } finally {
    switchingUid = null;
  }
}

// （切换确认弹窗已移除：v0.5.24 起 switchTo 直接切换，不再弹确认框）

async function refreshAccounts() {
  let data;
  try { data = await invoke('list_accounts'); } catch { return; }
  // 缓存账号元数据（供后续渲染与切换复用）
  if (data) window.__accountsMeta = data;
  // list_accounts 返回完整账号清单（登记表 + vault 兜底 + 当前），
  // 这里把 has_snapshot 合并进 accountsCache，并且如果清单比此前多出了账号
  // （例如后端从此前"单账号"进阶到"双账号"枚举），主动重绘侧边栏让它们立即可见，
  // 而不必等用户手动点「刷新全部」。
  const freshAccs = data.accounts || [];
  if (freshAccs.length) {
    // 用新清单重算账号列表（保留旧 UI 数据，仅补齐 has_snapshot）
    const merged = [];
    const byKey = new Map();
    accountsCache.forEach(a => byKey.set(a.key || a.uid, a));
    freshAccs.forEach(f => {
      const k = f.key || f.uid;
      const old = byKey.get(k);
      // 同一 uid 的个人版/企业版是两条记录，必须按 key 合并，否则会互相吞掉
      merged.push(old ? { ...old, ...f } : {
        key: k, uid: f.uid, form: f.form, enterprise_id: f.enterprise_id,
        nickname: f.nickname, has_snapshot: f.has_snapshot,
      });
    });
    // 当前账号保持 active（若在清单里）
    const j = window.__login || {};
    const cur = data.current_key || j.uid;
    const changed = merged.length !== accountsCache.length
      || merged.some(m => !accountsCache.find(x => (x.key || x.uid) === (m.key || m.uid)));
    if (changed) { accountsCache = merged; showAccountList(merged, cur); }
    else { accountsCache.forEach(a => {
      const hit = freshAccs.find(x => (x.key || x.uid) === (a.key || a.uid));
      if (hit) a.has_snapshot = hit.has_snapshot;
    }); }
  }
}

// 复用 renderSidebar 里的账号侧栏绘制逻辑，但只重绘账号列表（不重设其它区块）
function showAccountList(accs, cur) {
  const al = $('acc-list'); if (!al) return;
  al.innerHTML = '';
  if (!accs.length) { al.innerHTML = '<div class="empty">无已登记账号</div>'; return; }
  // v0.6.38：可用（有快照）在前；未登录的折叠成一行（点开展开）
  const avail = accs.filter(a => a.has_snapshot);
  const nosnap = accs.filter(a => !a.has_snapshot);
  const renderAccNode = a => {
    const k = a.key || a.uid;          // 账号键：个人版=<uid>，企业版=<uid>@<eid>
    const div = document.createElement('div');
    div.className = 'acc' + (k === cur ? ' active' : '');
    const initial = (a.nickname || a.uid || '?').slice(0, 2);
    const isCur = k === cur;
    const snapped = a.has_snapshot;
    const isSwitching = switchingUid === k;
    const badge = isCur
      ? '<span class="cur">当前</span>'
      : (snapped
        ? `<button class="mini" ${isSwitching ? 'disabled style="opacity:.5;cursor:default;"' : ''} onclick="event.stopPropagation();switchTo('${k}')">${isSwitching ? '切换中…' : '切换'}</button>`
        : '<span class="mini" style="background:var(--line);color:var(--muted);padding:3px 9px;border-radius:6px;font-size:10.5px;" title="该账号尚未在 WorkBuddy 中登录保存过登录态，无法直接切换">未登录</span>');
    const meta = getMeta(a.uid);
    // 行内只留一个「⋯」，把星标/标签/删除收进浮动菜单：
    // 4 个按钮并排在 262px 侧栏里会把昵称和 UID 全挤成省略号（见 v0.6.23 修复）。
    const moreBtn = `<button class="mini" title="更多操作" onclick="event.stopPropagation();openAccMenu(event,'${k}')">⋯</button>`;
    // 星标状态不能在行内用按钮表达了，改成名字前的小星号，信息不丢
    const starMark = meta.star ? '<span style="color:var(--amber);margin-right:3px;">★</span>' : '';
    const tagTip = meta.tags.length ? ` title="标签：${meta.tags.join(', ')}"` : '';
    // 企业版徽标：同一账号的两个形态在列表里必须一眼可分（个人版不标，避免噪声）
    const formBadge = a.form === 'enterprise'
      ? '<span class="badge ent" title="企业版 · ' + escapeHtml(a.enterprise_id || '') + '">企业</span>' : '';
    const subTxt = a.form === 'enterprise' && a.enterprise_id
      ? acctUidMask(a.uid) + ' · ' + escapeHtml(a.enterprise_id)
      : acctUidMask(a.uid);
    div.dataset.uid = k;
    div.title = k;
    div.innerHTML = `
      <div class="dot">${initial}</div>
      <div class="info"><div class="n"${tagTip}>${starMark}${escapeHtml(a.nickname ? acctLabel(a) : '(无昵称)')}${formBadge}</div><div class="s">${subTxt}</div></div>
      ${badge}
      <div class="acc-actions">${moreBtn}</div>`;
    div.onclick = () => selectAccount(a, accs);
    return div;
  };
  avail.forEach(a => al.appendChild(renderAccNode(a)));
  if (nosnap.length) {
    const fold = document.createElement('div');
    fold.className = 'empty';
    fold.style.cssText = 'cursor:pointer;padding:7px 10px;font-size:11px;user-select:none;';
    fold.innerHTML = `▸ 未登录（${nosnap.length}）— 无快照不可切换`;
    fold.title = '这些账号在登记表里但本机没有登录态快照';
    const wrap = document.createElement('div');
    wrap.style.display = 'none';
    fold.onclick = () => {
      const open = wrap.style.display === 'none';
      wrap.style.display = open ? '' : 'none';
      fold.innerHTML = (open ? '▾' : '▸') + ` 未登录（${nosnap.length}）— 无快照不可切换`;
    };
    al.appendChild(fold);
    al.appendChild(wrap);
    nosnap.forEach(a => wrap.appendChild(renderAccNode(a)));
  }
  accountsCache = accs;
}

// ===== 历史备份页 =====
let backupsCache = [];           // [{uid, ts, file_count, auth_included, bytes, local_files, is_latest}]
function escBack(ts) { return String(ts).replace(/[^0-9a-zA-Z_-]/g, '_'); }
function fmtBytes(b) {
  if (!b) return '0 B';
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
  return (b / 1048576).toFixed(2) + ' MB';
}
function fmtTs(ts) {
  if (!ts) return ts || '—';
  const n = /^[0-9]+$/.test(ts) ? Number(ts) : NaN;
  if (!isNaN(n) && ts.length >= 10) {
    // ts 为毫秒（13 位）或秒（10 位），统一转 Date
    const d = new Date(ts.length >= 13 ? n : n * 1000);
    if (!isNaN(d)) return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  return ts;
}
async function openBackups() {
  try { backupsCache = await invoke('list_backups'); }
  catch (e) { backupsCache = []; toast('读取备份失败: ' + e); }
  $('bk-modal').classList.add('show');
  renderBackups();
}

async function renderBackups() {
  const box = $('bk-list');
  box.innerHTML = '';
  if (!backupsCache || !backupsCache.length) {
    box.innerHTML = '<div class="empty">暂无历史备份。\n点侧边栏当前账号的「快照当前」，或切换账号时系统会自动为当前账号生成备份。</div>';
    return;
  }
  // 按 uid 分组
  const groups = {};
  backupsCache.forEach(b => { (groups[b.uid] = groups[b.uid] || []).push(b); });
  Object.keys(groups).forEach(uid => {
    const items = groups[uid].sort((a, b) => (b.ts > a.ts ? 1 : -1));
    const sec = document.createElement('div');
    sec.style.marginBottom = '14px';
    sec.innerHTML = `<div style="font-size:11px;color:var(--muted);margin:6px 2px 6px;font-weight:600;">账号 ${escapeHtml(acctUidMask(uid))} · ${items.length} 份</div>`;
    const list = document.createElement('div');
    items.forEach(b => {
      const row = document.createElement('div');
      row.className = 'bk-row';
      row.innerHTML = `
        <span class="bk-dot"></span>
        <div class="bk-info">
          <div class="bk-t">${fmtTs(b.ts)}${b.is_latest ? ' <span class="badge bk-latest">最新</span>' : ''}</div>
          <div class="bk-s">${b.file_count ?? 0} 文件${b.auth_included ? ' · 含登录态' : ''} · 共 ${fmtBytes(b.bytes)}</div>
        </div>
        <button class="mini secondary" onclick="event.stopPropagation();openBackupDetail('${escBack(b.uid)}','${escBack(b.ts)}')">详情</button>`;
      list.appendChild(row);
    });
    sec.appendChild(list);
    box.appendChild(sec);
  });
}

async function openBackupDetail(uid, ts) {
  let meta;
  try { meta = await invoke('backup_detail', { uid, ts }); }
  catch (e) { toast('读取备份详情失败: ' + e); return; }
  if (!meta) return;
  const head = $('bk-detail-head');
  head.innerHTML = `备份详情 · ${escapeHtml(acctUidMask(uid))} @ ${fmtTs(ts)}${meta.is_latest ? ' <span class="badge bk-latest">最新</span>' : ''}`;
  const kv = [
    ['备份时间', fmtTs(meta.ts)],
    ['UID', acctUidMask(meta.uid)],
    ['文件数量', (meta.file_count ?? 0) + ' 个'],
    ['含登录态', meta.auth_included ? '是（auth.info）' : '否'],
    ['总大小', fmtBytes(meta.bytes)],
  ];
  const kvBox = $('bk-detail-kv');
  kvBox.innerHTML = kv.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  const tree = (meta.local_files || []).join('\n') || '（无文件）';
  const treeBox = $('bk-detail-tree');
  treeBox.innerHTML = escapeHtml(tree);
  $('bk-detail-modal').classList.add('show');
}

function closeBackups() { $('bk-modal').classList.remove('show'); }
function closeBackupDetail() { $('bk-detail-modal').classList.remove('show'); }
if ($('bk-modal')) $('bk-modal').addEventListener('click', e => { if (e.target.id === 'bk-modal') closeBackups(); });
if ($('bk-detail-modal')) $('bk-detail-modal').addEventListener('click', e => { if (e.target.id === 'bk-detail-modal') closeBackupDetail(); });

// ===== 宠物旅行（buddy travel） =====
let buddyLocations = [];       // 可选地点列表 [{location_id,name,hour,reward,desc}]
let buddyLog = [];             // 本次会话操作日志 [{t,msg,cls}]
let buddyTimer = null;         // 自动轮询定时器

function buddyLogAdd(msg, cls) {
  buddyLog.unshift({ t: new Date(), msg, cls: cls || 'info' });
  const box = $('buddy-log');
  if (!box) return;
  const line = document.createElement('div');
  line.className = 'line';
  const t = `${pad(buddyLog[0].t.getHours())}:${pad(buddyLog[0].t.getMinutes())}:${pad(buddyLog[0].t.getSeconds())}`;
  line.innerHTML = `<span class="t">${t}</span><span class="${cls || 'info'}">${escapeHtml(msg)}</span>`;
  box.prepend(line);
  while (box.children.length > 60) box.lastChild?.remove();
}
// 注：原 buddyLogInit() 已删除——它负责「清空容器再回填历史日志」，但从无调用点，
// 且 buddyLogAdd 会直接把新条目 prepend 到容器里，历史本就保留在 DOM 中，重建无意义。

// 从 status 响应中安全取 data（body 可能是 JSON 字符串或已解析对象）
function buddyData(body, field) {
  if (body === null || body === undefined) return undefined;
  const d = (typeof body === 'object' && 'data' in body) ? body.data : body;
  return d && field ? d[field] : d;
}
// 安全解析 body：可能已是对象，也可能是 JSON 字符串；解析失败原样返回，不抛异常
// （旧代码在多处裸 JSON.parse，后端返回非 JSON 文本时会直接 throw 使整个面板报错）
function parseBody(b) {
  if (typeof b === 'string') { try { return JSON.parse(b); } catch { return b; } }
  return b;
}
function setBuddyState(state, loc, desc, arriveAt) {
  const tag = $('buddy-state-tag'); if (!tag) return;
  const av = $('buddy-avatar');
  const map = {
    idle: ['休息中', 'idle', '🐱', '宠物在家休息，可以派它出去旅行赚积分。'],
    traveling: ['旅行中', 'traveling', '🧳', desc || '宠物正在旅途中，即将到达目的地。'],
    arrived: ['已到达 🎉', 'arrived', '🎁', desc || '宠物已到达目的地，可以领取旅行奖励了！'],
  };
  const m = map[state] || map.idle;
  tag.textContent = m[0]; tag.className = 'st-tag ' + m[1];
  av.textContent = m[2]; av.className = 'buddy-avatar ' + (m[1] === 'idle' ? '' : m[1]);
  $('buddy-desc').textContent = desc || m[3];
  $('buddy-countdown').style.display = (state === 'traveling' && arriveAt) ? 'flex' : 'none';
  // 按钮可用性
  $('btn-buddy-depart').disabled = state !== 'idle';
  if (state === 'idle') { $('btn-buddy-depart').textContent = '📤 派出宠物'; }
  const claimBtn = $('btn-buddy-claim');
  if (state === 'arrived') { claimBtn.disabled = false; claimBtn.innerHTML = '🎁 领取奖励'; }
  else { claimBtn.disabled = true; claimBtn.innerHTML = '🎁 领取奖励'; }
}
function buddyCountdownTick() {
  const c = $('buddy-countdown'); if (!c || c.style.display === 'none') return;
  const at = parseInt(c.dataset.at || 0, 10);
  if (!at) return;
  const remain = at - Date.now();
  if (remain <= 0) { c.textContent = '即将到达 ⌛'; loadBuddy(); return; }
  const s = Math.floor(remain / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  c.textContent = `⏱ 还有 ${h}时 ${m}分 ${sec}秒 到达`;
}

async function loadBuddy() {
  // v0.6.30：企业形态下成长系统 403，后端已自动降级用个人版快照——
  // 在标题上标明数据来源，避免用户以为企业版也有宠物
  try {
    const cur = (accountsCache || []).find(a => (a.key || a.uid) === window.__currentKey);
    const tag = document.querySelector('#buddy-panel-tag');
    if (tag) tag.textContent = (cur && cur.form === 'enterprise')
      ? '/activity/growth/buddy/travel · 企业形态，显示个人版宠物'
      : '/activity/growth/buddy/travel';
  } catch (e) {}
  let ok = false;
  try {
    const [st, cfg] = await Promise.all([
      invoke('buddy_status').catch(e => ({ error: String(e) })),
      invoke('buddy_config').catch(e => ({ error: String(e) })),
    ]);
    if (st && st.error) { buddyLogAdd('读取状态失败: ' + st.error, 'err'); return false; }
    // 地点配置
    if (cfg && !cfg.error && cfg.status === 200) {
      const cfgBody = parseBody(cfg.body);
      const rawLocs = buddyData(cfgBody, 'locations') || buddyData(cfgBody, 'config') || [];
      buddyLocations = (Array.isArray(rawLocs) ? rawLocs : []).map(l => {
        const hMin = l.duration_hours_min ?? l.hour_min ?? l.duration_hour ?? 0;
        const hMax = l.duration_hours_max ?? l.hour_max ?? l.duration_hours ?? hMin;
        const rMin = l.reward_credit_min ?? l.reward_min ?? l.reward_credit ?? 0;
        const rMax = l.reward_credit_max ?? l.reward_max ?? rMin;
        return {
          id: String(l.location_id ?? l.id ?? ''),
          name: l.name || l.location_name || '',
          hour: hMin, hourMax: hMax,
          reward: rMin, rewardMax: rMax,
          desc: l.description || l.desc || '',
        };
      }).filter(l => l.id !== '' && l.id !== null && l.id !== undefined);
      renderBuddyLocs();
    }
    // 状态
    if (st.status === 200) {
      const sBody = parseBody(st.body);
      const d = buddyData(sBody);
      renderBuddy(d);
      ok = true;
      refreshBuddyAll();   // 当前账号宠物加载完后，顺带拉取全部账号宠物状态
      loadPetEnergyAll();  // 同时拉取全部账号宠物能量（盲盒抽奖前置）
    } else if (st.status && st.status !== 200) {
      buddyLogAdd('状态接口返回 ' + st.status, 'err');
    }
  } catch (e) {
    buddyLogAdd('加载宠物失败: ' + e, 'err');
    toast('宠物加载失败: ' + e);
  }
  return ok;
}

function renderBuddy(d) {
  const state = (d && d.state) || 'idle';
  const loc = (d && (typeof d.location === 'object' ? d.location : null)) || {};
  const locName = loc.name || d.location_name || (typeof d.location === 'string' ? d.location : '') || '—';
  const arriveAt = d && d.arrive_at ? (d.arrive_at < 1e12 ? d.arrive_at * 1000 : d.arrive_at) : 0;
  const dailyLimit = !!(d && d.daily_limit_reached);
  const durationH = (d && (d.duration_hours ?? d.duration_hour)) || 0;
  const rewardFor = d && d.reward_credit;
  let desc = '';
  if (state === 'traveling') desc = `正在前往「${locName}」，旅程约 ${durationH} 小时，预计 +${rewardFor ?? '?'} 积分。`;
  else if (state === 'arrived') desc = `已到达「${locName}」，可领取 ${rewardFor !== undefined ? rewardFor + ' 积分' : '奖励'}！`;
  else if (state === 'idle') desc = '宠物在家休息，选个地点派它出去旅行赚积分吧。';
  setBuddyState(state, locName, desc, arriveAt);
  $('buddy-loc').textContent = state === 'idle' ? '窝里休息 🏠' : locName;
  $('bd-today').textContent = dailyLimit ? '已派' : '未派';
  $('bd-credit').textContent = rewardFor !== undefined ? rewardFor : '—';
  $('bd-dur').textContent = durationH ? durationH + 'h' : '—';
  $('bd-next').textContent = dailyLimit ? '明日可派' : (rewardFor !== undefined ? rewardFor + ' 分' : '—');
  $('buddy-tip').textContent = dailyLimit ? '今日已派出，明日再来' : (state === 'idle' ? '可派出' : '');
  if (state === 'traveling' && arriveAt) {
    const c = $('buddy-countdown');
    c.dataset.at = arriveAt;
    c.style.display = 'flex';
    buddyCountdownTick();
  } else {
    $('buddy-countdown').style.display = 'none';
  }
  buddyLogAdd(`状态：${state}${locName !== '—' ? '（' + locName + '）' : ''}`, state === 'arrived' ? 'ok' : 'info');
}

function renderBuddyLocs() {
  const box = $('buddy-locs');
  if (!buddyLocations.length) { box.innerHTML = '<span class="empty">暂无可选地点</span>'; return; }
  box.innerHTML = '';
  buddyLocations.forEach(l => {
    const div = document.createElement('div');
    div.className = 'buddy-loc';
    div.title = '点击派出宠物到此地';
    const hTxt = l.hourMax && l.hourMax !== l.hour ? `${l.hour}-${l.hourMax}h` : (l.hour + 'h');
    const rTxt = l.rewardMax && l.rewardMax !== l.reward ? `${l.reward}-${l.rewardMax} 积分` : `+${l.reward} 积分`;
    div.innerHTML = `
      <div class="ln">📍 ${escapeHtml(l.name)}</div>
      <div class="lm">${escapeHtml(l.desc || `旅行 ${hTxt} 后返回`)}</div>
      <div class="lr">${rTxt} <small>· ${hTxt}</small></div>`;
    div.onclick = () => buddyDepart(l.id, l.name);
    box.appendChild(div);
  });
}

async function buddyDepart(locationId, name) {
  const btn = $('btn-buddy-depart');
  const id = String(locationId ?? (buddyLocations.length ? buddyLocations[0].id : ''));
  if (!id) { toast('无可派地点'); return; }
  const org = btn.textContent; btn.disabled = true; btn.textContent = '派出中…';
  try {
    const r = await invoke('buddy_depart', { locationId: id });
    const b = parseBody(r.body);
    if (r.error) { buddyLogAdd('派出失败: ' + r.error, 'err'); toast('派出失败: ' + r.error); }
    else if (r.status === 200) {
      buddyLogAdd(`已派出到「${name || id}」`, 'ok');
      toast(`宠物已出发前往「${name || id}」！`);
      loadBuddy();
    } else {
      const em = (b && (b.message || b.msg)) || ('HTTP ' + r.status);
      buddyLogAdd('派出失败(' + r.status + '): ' + em, 'err');
      toast('派出失败: ' + em);
    }
  } catch (e) { buddyLogAdd('派出出错: ' + e, 'err'); toast('派出出错: ' + e); }
  btn.disabled = false; btn.textContent = org;
}

async function buddyClaim() {
  const btn = $('btn-buddy-claim');
  btn.disabled = true;
  try {
    const r = await invoke('buddy_claim');
    const b = parseBody(r.body);
    if (r.error) { buddyLogAdd('领取失败: ' + r.error, 'err'); toast('领取失败: ' + r.error); }
    else if (r.status === 200) {
      const got = b && (b.credit || b.reward || b.amount);
      buddyLogAdd(`已领取奖励${got !== undefined ? '：+' + got + ' 积分' : ''}`, 'ok');
      toast('宠物奖励已领取 🎉');
      loadBuddy();
    }     else if (r.status === 400) {
      const em = (b && (b.msg || b.message)) || '暂无待领取的奖励';
      buddyLogAdd('领取未成功: ' + em, 'info');
      toast(em);
      loadBuddy();   // 刷新按钮/状态（避免 400 后按钮状态滞留）
    } else {
      const em = (b && (b.message || b.msg)) || ('HTTP ' + r.status);
      buddyLogAdd('领取失败(' + r.status + '): ' + em, 'err');
      toast('领取失败: ' + em);
    }
  } catch (e) { buddyLogAdd('领取出错: ' + e, 'err'); toast('领取出错: ' + e); loadBuddy(); }
  // 修复：失败/无奖励可领时不再永久禁用按钮（旧代码末尾恒 `disabled=true`，400/异常后按钮
  // 永远灰掉，必须手动刷新才恢复）。统一恢复后交由 setBuddyState 按 state 决定可用性。
  btn.disabled = false; btn.textContent = '🎁 领取奖励';
}

// ===== 多账号批量：签到 + 宠物（每个账号用各自 vault 快照登录态分别请求） =====

// ===== 登录态健康预检 / RT 续期（v0.6.16，issue #3 问题 B / C）=====
// 三态语义：ok 正常 · expiring 将过期 · revoked 已被服务端吊销（JWT 未到期却 401，签到必然失败）
const PF_STYLE = {
  ok:       { color: 'var(--green)', text: '正常' },
  expiring: { color: 'var(--amber)', text: '即将过期' },
  revoked:  { color: 'var(--red)',   text: '已被吊销 · 需重登' },
  expired:  { color: 'var(--red)',   text: 'AT 已到期' },
  error:    { color: 'var(--muted)', text: '探测失败' },
  no_login: { color: 'var(--muted)', text: '无登录态' },
};
function pfRender(rows) {
  const tb = $('pf-tbody');
  if (!tb) return;
  if (!rows || !rows.length) {
    tb.innerHTML = '<tr><td colspan="5" class="empty">没有可选账号</td></tr>';
    return;
  }
  tb.innerHTML = rows.map(r => {
    const st = PF_STYLE[r.state] || PF_STYLE.error;
    const days = (r.at_days_left === null || r.at_days_left === undefined)
      ? '—' : Number(r.at_days_left).toFixed(1) + ' 天';
    const cur = r.current ? ' <span class="badge cur">当前</span>' : '';
    // 当前登录账号不提供一键续期：客户端在跑时会和它抢同一个 refreshToken
    const canFix = (r.state === 'revoked' || r.state === 'expiring' || r.state === 'expired') && !r.current;
    const act = canFix ? `<button class="mini" onclick="refreshOneToken('${r.key || r.uid}')">续期</button>` : '';
    const label = r.label && r.label !== st.text ? ` <span style="opacity:.7;">${escapeHtml(r.label)}</span>` : '';
    // 区域标识（issue #4）：海外版账号走国际网关、额度体系独立，标出来避免误判
    const region = r.region === 'global'
      ? ' <span class="badge ent">国际版</span>'
      : '';
    return `<tr><td>${escapeHtml(r.nickname || (r.uid || '').slice(0, 8))}${cur}${region}</td>`
      + `<td style="color:${st.color};font-weight:700;">${st.text}${label}</td>`
      + `<td>${days}</td>`
      + `<td style="color:var(--muted);">${escapeHtml(r.detail || '')}</td>`
      + `<td>${act}</td></tr>`;
  }).join('');
}
async function loadPreflight() {
  toast('正在预检全部账号登录态…');
  const j = await invoke('preflight_accounts').catch(e => ({ ok: false, error: String(e) }));
  if (!j || !j.ok) { toast('预检失败: ' + ((j && j.error) || '未知错误')); return; }
  pfRender(j.accounts || []);
  const s = j.summary || {};
  const bad = (s.revoked || 0) + (s.expired || 0);
  toast(`预检完成：正常 ${s.ok || 0} · 将过期 ${s.expiring || 0} · 需重登 ${bad}`);
}
async function refreshOneToken(uid) {
  if (!await confirmModal('续期会用该账号的 refreshToken 换新 token。\n\n⚠ 服务端会立刻轮换 refreshToken（旧 RT 作废），Hub 已自动备份快照，写回失败时该账号需重新登录。', '确认续期', '续期')) return;
  toast('续期中…');
  const j = await invoke('refresh_account', { uid }).catch(e => ({ ok: false, error: String(e) }));
  if (j && j.ok) { toast(j.result.message, 'ok'); loadPreflight(); }
  else toast('续期失败: ' + ((j && j.error) || '未知错误'), 'err');
}
async function refreshAllTokens() {
  if (!await confirmModal('批量续期只处理「即将过期 / 已被吊销」且非当前登录的账号。\n\n⚠ 每个账号的 refreshToken 都会被轮换（旧 RT 作废），Hub 会先备份快照。', '批量续期', '开始续期')) return;
  toast('批量续期中，请稍候…');
  const j = await invoke('refresh_all_accounts').catch(e => ({ ok: false, error: String(e) }));
  if (!j || !j.ok) { toast('批量续期失败: ' + ((j && j.error) || '未知错误')); return; }
  const rows = j.results || [];
  const okN = rows.filter(x => x.ok).length;
  toast(`批量续期完成：成功 ${okN} / 尝试 ${j.attempted || rows.length}`, okN ? 'ok' : 'err');
  loadPreflight();
}

// ===== 账号行「⋯」菜单 =====
let accMenuEl = null;
function closeAccMenu() {
  if (accMenuEl) { accMenuEl.remove(); accMenuEl = null; }
}
function openAccMenu(ev, key) {
  ev.stopPropagation();
  closeAccMenu();
  const a = (accountsCache || []).find(x => (x.key || x.uid) === key) || { uid: key, key };
  const uid = a.uid || key;                    // 星标/标签挂在 uid 上，个人版与企业版共享
  const meta = getMeta(uid);
  const isCur = key === ((window.__login || {}).uid) || key === window.__currentKey;
  const del = isCur ? '' :
    `<div class="mi danger" onclick="event.stopPropagation();closeAccMenu();deleteAccount('${key}')">🗑 删除${a.form === 'enterprise' ? '企业版' : ''}账号</div>`;
  const m = document.createElement('div');
  m.className = 'acc-menu';
  m.innerHTML =
    `<div class="mi" onclick="event.stopPropagation();closeAccMenu();toggleStar('${uid}')">${meta.star ? '★ 取消星标' : '☆ 星标'}</div>`
    + `<div class="mi" onclick="event.stopPropagation();closeAccMenu();openTagInput('${uid}')">🏷 设置标签</div>`
    + del;
  document.body.appendChild(m);
  const r = ev.currentTarget.getBoundingClientRect();
  // 贴右侧展开，但不能溢出窗口
  m.style.left = Math.max(8, Math.min(r.right - 140, window.innerWidth - 148)) + 'px';
  m.style.top = Math.min(r.bottom + 4, window.innerHeight - 130) + 'px';
  accMenuEl = m;
}
document.addEventListener('click', () => closeAccMenu());

// ===== 通用确认对话框（v0.6.27）：替换 5 处原生 confirm()——
// 系统对话框与深色卡片风格脱节，且多行后果说明靠 \n 硬凑 ====
let __confirmResolve = null;
function confirmModal(msg, title = '请确认', okText = '确定') {
  return new Promise(resolve => {
    // 防重入：上一个还没答就又来一个，先把旧的当「取消」处理
    if (__confirmResolve) __confirmResolve(false);
    __confirmResolve = resolve;
    $('confirm-title').textContent = title;
    $('confirm-body').textContent = msg;   // textContent：内容不需要 HTML，也杜绝注入
    $('confirm-ok').textContent = okText;
    $('confirm-modal').classList.add('show');
  });
}
function confirmDismiss(v) {
  $('confirm-modal').classList.remove('show');
  const r = __confirmResolve; __confirmResolve = null;
  if (r) r(v);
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

// ===== 成长任务（v0.6.29）：展示进度 + 领取已完成任务的奖励 =====
async function loadGrowthTasks() {
  const box = $('gt-list'); if (!box) return;
  box.textContent = '加载中…';
  const r = await invoke('growth_tasks').catch(e => ({ ok: false, error: String(e) }));
  if (!r || !r.ok) {
    box.innerHTML = `<span class="empty">${escapeHtml((r && r.error) || '加载失败')}</span>`;
    return;
  }
  const pg = $('gt-progress'); if (pg) pg.textContent = `${r.done}/${r.total} 已完成`;
  box.innerHTML = (r.tasks || []).map(t => {
    const done = t.status && t.status !== 'available';
    const btn = done
      ? `<button class="mini" onclick="claimGrowthTask(${Number(t.task_id) || 0})">领取</button>`
      : '<span class="empty" style="font-size:10px;">待完成</span>';
    return `<div class="item"><span class="k">${escapeHtml(t.title || '')}`
      + (t.level_name ? ` <span style="color:var(--muted);font-size:10px;">· ${escapeHtml(t.level_name)}</span>` : '')
      + `</span><span class="v">${btn}</span></div>`;
  }).join('') || '<span class="empty">没有任务</span>';
}

async function claimGrowthTask(taskId) {
  const r = await invoke('growth_task_claim', { taskId }).catch(e => ({ ok: false, error: String(e) }));
  if (r && r.ok) { toast('奖励已领取', 'ok'); loadGrowthTasks(); }
  else toast('领取失败: ' + ((r && r.error) || '未知'), 'err');
}

// ===== 高级工具面板（v0.6.29：webhook / 自动续期 / 会话复制 / OpenAI 网关）=====
const TOOLS_KEY = 'acc_hub_tools_v1';
function toolsCfg() { try { return JSON.parse(localStorage.getItem(TOOLS_KEY)) || {}; } catch (e) { return {}; } }
function saveToolsCfg(patch) {
  const c = Object.assign(toolsCfg(), patch);
  try { localStorage.setItem(TOOLS_KEY, JSON.stringify(c)); } catch (e) {}
  return c;
}

function renderToolsPanel() {
  const c = toolsCfg();
  const kind = $('wh-kind'), url = $('wh-url');
  if (kind) kind.value = c.whKind || 'bark';
  if (url && !url.value) url.value = c.whUrl || '';
  const ar = $('ar-state'), arBtn = $('ar-btn');
  if (ar) ar.textContent = c.autoRefresh ? '已开启（每 30 分钟扫描）' : '已关闭';
  if (arBtn) arBtn.textContent = c.autoRefresh ? '关闭守护' : '开启守护';
  const gwS = $('gw-state'), gwU = $('gw-url'), gwBtn = $('gw-btn');
  if (gwS) gwS.textContent = c.gwRunning ? '运行中' : '未启动';
  if (gwU) gwU.textContent = c.gwRunning ? `http://127.0.0.1:${c.gwPort || 8787}/v1` : '—';
  if (gwBtn) gwBtn.textContent = c.gwRunning ? '停止网关' : '启动网关';
  // 会话复制的账号下拉
  for (const id of ['cp-from', 'cp-to']) {
    const el = $(id); if (!el) continue;
    const cur = el.value;
    el.innerHTML = (accountsCache || []).map(a =>
      `<option value="${escapeHtml(a.key || a.uid)}">${escapeHtml(acctLabel(a))}${a.form === 'enterprise' ? '（企业）' : ''}</option>`).join('');
    if (cur) el.value = cur;
  }
}

function saveWebhook() {
  const url = ($('wh-url') || {}).value || '';
  saveToolsCfg({ whKind: ($('wh-kind') || {}).value || 'bark', whUrl: url.trim() });
  if ($('wh-state')) $('wh-state').textContent = '已保存';
}

async function pushWebhook(title, body) {
  const c = toolsCfg();
  if (!c.whUrl) return { ok: false, error: '未配置 webhook' };
  return invoke('send_webhook', { kind: c.whKind || 'bark', url: c.whUrl, title, body }).catch(e => ({ ok: false, error: String(e) }));
}

async function testWebhook() {
  saveWebhook();
  const r = await pushWebhook('账户中枢测试', '如果你收到这条消息，说明 webhook 配置成功。');
  if ($('wh-state')) $('wh-state').textContent = r && r.ok ? '✓ 已发送' : ('✗ ' + ((r && r.error) || '失败'));
}

let arTimer = null;
function toggleAutoRefresh() {
  const c = toolsCfg();
  const on = !c.autoRefresh;
  saveToolsCfg({ autoRefresh: on });
  if (arTimer) { clearInterval(arTimer); arTimer = null; }
  if (on) {
    arTimer = setInterval(() => { runAutoRefresh(true); }, 30 * 60 * 1000);  // 30 分钟
    NotifyCenter.push('自动续期守护已开启：每 30 分钟扫描一次，仅续期 7 天内过期且非当前登录的账号', 'ok');
  } else {
    NotifyCenter.push('自动续期守护已关闭', '');
  }
  renderToolsPanel();
}

async function runAutoRefresh(silent) {
  const r = await invoke('auto_refresh_sweep', { days: 7 }).catch(e => ({ ok: false, error: String(e) }));
  if (!r || r.ok === false) { if (!silent) toast('续期扫描失败: ' + ((r && r.error) || '未知')); return; }
  const msg = `续期扫描：成功 ${r.refreshed} · 失败 ${r.failed} · 跳过 ${r.skipped}`;
  if (!silent) toast(msg, r.failed ? 'err' : 'ok');
  NotifyCenter.push(msg + ((r.results || []).filter(x => !x.ok && x.error).map(x => `\n✗ ${x.nickname || x.key}: ${x.error}`).join('')), r.failed ? 'err' : 'ok');
  if (r.refreshed || r.failed) pushWebhook('账户中枢 · 续期结果', msg);
  refreshAccounts();
}

async function doCopySessions() {
  const from = ($('cp-from') || {}).value, to = ($('cp-to') || {}).value;
  if (!from || !to) { toast('请选择源账号与目标账号'); return; }
  if (from === to) { toast('源与目标不能相同'); return; }
  const ok = await confirmModal('会为每个会话生成一个带「（副本）」标记的新会话，归到目标账号名下。\n源账号的会话不受影响。复制前会自动备份 workbuddy.db。', '确认复制会话？', '复制');
  if (!ok) return;
  const r = await invoke('copy_sessions', { fromKey: from, toKey: to }).catch(e => ({ ok: false, error: String(e) }));
  if ($('cp-state')) $('cp-state').textContent = r && r.ok ? `✓ 已复制 ${r.copied} 条` : ('✗ ' + ((r && r.error) || '失败'));
  toast(r && r.ok ? `已复制 ${r.copied} 条会话` : ('复制失败: ' + ((r && r.error) || '')), r && r.ok ? 'ok' : 'err');
}

async function toggleGateway() {
  const c = toolsCfg();
  if (c.gwRunning) {
    await invoke('stop_gateway').catch(() => {});
    saveToolsCfg({ gwRunning: false });
    NotifyCenter.push('OpenAI 网关已停止（本进程内的监听会保持到退出，重启 Hub 彻底释放端口）', '');
  } else {
    const r = await invoke('start_gateway', { port: 8787 }).catch(e => ({ ok: false, error: String(e) }));
    if (!r || !r.ok) { toast('网关启动失败: ' + ((r && r.error) || '')); return; }
    saveToolsCfg({ gwRunning: true, gwPort: r.port });
    NotifyCenter.push(`OpenAI 网关已启动：${r.base_url}\n账号选择用请求头 X-WB-Account（账号键或 uid 前缀）`, 'ok');
  }
  renderToolsPanel();
}

function copyGatewayUrl() {
  const c = toolsCfg();
  if (!c.gwRunning) { toast('网关未启动'); return; }
  navigator.clipboard.writeText(`http://127.0.0.1:${c.gwPort || 8787}/v1`);
  toast('已复制网关地址', 'ok');
}

// ===== 今日战报（v0.6.28，自 wokbuddy-demon「战报」启发）=====
// 汇总：账号数 / 最早到期积分 / 临期告警 / 邀请码 → 推送通知中心 + 弹窗展示
function buildDailyReport() {
  const accs = accountsCache || [];
  const L = [];
  L.push(`📅 ${new Date().toLocaleDateString('zh-CN')} 今日战报`);
  L.push(`━━━━━━━━━━━━━━`);
  L.push(`👤 账号：共 ${accs.length} 个（当前登录：${acctLabel(window.__login || {}) || '—'}）`);
  let ok = 0, snap = 0;
  accs.forEach(a => { if (a.has_snapshot) snap++; });
  L.push(`💾 已保存登录态：${snap} 个`);
  const rec = (typeof pickExpiryFirst === 'function') ? pickExpiryFirst(lastQuotaAllResults) : null;
  if (rec) {
    L.push(`⏰ 最早到期积分：${rec.nick} · ${new Date(rec.ms).toLocaleDateString('zh-CN')}（余 ${rec.remain}）`);
  } else {
    L.push(`⏰ 积分到期：暂无数据（点「查询全部额度」后更新）`);
  }
  // 临期扫描：3 天内到期的积分包
  let warns = 0;
  for (const r of (lastQuotaAllResults || [])) {
    const e = (typeof acctEarliest === 'function') ? acctEarliest(r) : null;
    if (e && e.ms - Date.now() < 3 * 24 * 3600 * 1000) {
      L.push(`⚠️ 临期告警：${acctLabel(r)} 的积分 ${new Date(e.ms).toLocaleDateString('zh-CN')} 到期（余 ${e.remain}）`);
      warns++;
    }
  }
  if (lastQuotaAllResults && lastQuotaAllResults.length && !warns) L.push(`✅ 临期扫描：3 天内无到期积分包`);
  const msg = L.join('\n');
  NotifyCenter.push(msg, warns ? 'err' : 'ok');
  toast(warns ? `战报已生成：${warns} 条临期告警` : '战报已生成，见右上角 🔔', warns ? 'err' : 'ok');
  // 同时在报告弹窗展示（复用 raw-out 区域）
  if (toolsCfg().whUrl) pushWebhook('账户中枢 · 今日战报', msg);
  const ro = $('raw-out');
  if (ro) ro.innerHTML = `<pre style="white-space:pre-wrap;font-size:12px;line-height:1.7;">${escapeHtml(msg)}</pre>`;
}

// ===== 删除 / 恢复账号（失效账号清理）=====
async function deleteAccount(uid) {
  const a = (accountsCache || []).find(x => x.uid === uid) || { uid };
  const name = a.nickname || uid.slice(0, 8);
  const ok = await confirmModal(
    `· 登录态快照与历史备份会移到回收站（vault/.trash），不是永久删除\n` +
    `· 删除后它不再出现在 Hub 列表里，但不会退出 WorkBuddy、不影响客户端\n` +
    `· 需要时可还原：⚙ 设置 →「已删除账号」\n` +
    `· 当前登录的账号不能删（需先切换）`,
    `删除账号「${name}」？`, '删除');
  if (!ok) return;
  const r = await invoke('delete_account', { uid }).catch(e => ({ error: String(e) }));
  if (r && r.error) { toast('删除失败: ' + r.error, 'err'); return; }
  toast(`已删除「${name}」${r && r.history_moved ? '（含历史备份）' : ''}，可在设置里还原`, 'ok');
  // 本地缓存移除，立即重绘，再向后台核对一次
  accountsCache = (accountsCache || []).filter(x => x.uid !== uid);
  showAccountList(accountsCache, (window.__login || {}).uid);
  refreshAccounts();
}
async function loadIgnoredAccounts() {
  const box = $('ignored-list');
  if (!box) return;
  box.textContent = '读取中…';
  try {
    const rows = await invoke('list_ignored_accounts');
    if (!rows || !rows.length) { box.innerHTML = '<span class="empty">没有已删除的账号</span>'; return; }
    box.innerHTML = rows.map(r => {
      const name = escapeHtml(r.nickname || String(r.uid).slice(0, 8));
      const can = r.restorable
        ? `<button class="mini" onclick="restoreAccount('${r.uid}')">还原</button>`
        : '<span class="empty" style="font-size:11px;">回收站已清空</span>';
      return `<div class="item"><span class="k">${name}</span><span class="v">${can}</span></div>`;
    }).join('');
  } catch (e) { box.textContent = '读取失败：' + e; }
}
async function restoreAccount(uid) {
  const r = await invoke('restore_account', { uid }).catch(e => ({ error: String(e) }));
  if (r && r.error) { toast('还原失败: ' + r.error, 'err'); return; }
  toast(r && r.restored ? '已还原账号' : '已解除隐藏（回收站里没有快照）', 'ok');
  loadIgnoredAccounts();
  refreshAccounts();
}

// ===== 签到历史持久化（v0.6.38）：按日存 localStorage，重启不丢 =====
// 结构：{ 'YYYY-MM-DD': { ok: n, skipped: n, fail: n, accounts: {uid: 'ok'|'skipped'|'fail'} } }
function ckHistKey() { return 'acc_hub_checkin_hist_v1'; }
function ckHist() { try { return JSON.parse(localStorage.getItem(ckHistKey())) || {}; } catch { return {}; } }
function ckHistSave(h) { try { localStorage.setItem(ckHistKey(), JSON.stringify(h)); } catch {} }
function ckHistRecord(results) {
  if (!results || !results.length) return;
  const t = new Date(), ds = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  const h = ckHist();
  const day = h[ds] || { ok: 0, skipped: 0, fail: 0, accounts: {} };
  for (const r of results) {
    if (!r.uid) continue;
    const st = r.skipped ? 'skipped' : (r.ok ? 'ok' : 'fail');
    day.accounts[r.uid] = st;
  }
  day.ok = Object.values(day.accounts).filter(x => x === 'ok').length;
  day.skipped = Object.values(day.accounts).filter(x => x === 'skipped').length;
  day.fail = Object.values(day.accounts).filter(x => x === 'fail').length;
  h[ds] = day;
  // 只留 180 天
  const keys = Object.keys(h).sort();
  while (keys.length > 180) delete h[keys.shift()];
  ckHistSave(h);
}
// 本月签到天数：当天 accounts 非空即算"签过"（含 skipped=服务端已签）
function ckMonthStats() {
  const t = new Date();
  const prefix = `${t.getFullYear()}-${pad(t.getMonth() + 1)}`;
  const h = ckHist();
  let days = 0, okDays = 0;
  for (const ds of Object.keys(h)) {
    if (!ds.startsWith(prefix)) continue;
    const d = h[ds];
    if (Object.keys(d.accounts || {}).length) {
      days++;
      if (d.ok > 0) okDays++;
    }
  }
  const total = t.getDate();   // 本月已过天数
  return { days, okDays, total };
}

async function doCheckinAll() {
  toast('正在签到所有已登录账号…');
  const r = await invoke('checkin_all').catch(e => ({ error: String(e) }));
  if (r && r.error) { toast('批量签到失败: ' + r.error); return; }
  renderCheckinAll(r.results || []);
  ckHistRecord(r.results || []);   // v0.6.38：持久化
  const s = r.summary || {};
  const relogin = (r.results || []).filter(x => x.needs_relogin).length;
  toast(`批量签到完成：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`
    + (relogin ? ` · 需重新登录 ${relogin}` : ''));
  renderCheckinMonth();
  if (relogin) loadPreflight();
}

// 月度统计行（签到历史表格上方）
function renderCheckinMonth() {
  const box = $('ck-month'); if (!box) return;
  const st = ckMonthStats();
  const pct = st.total ? Math.round(st.days / st.total * 100) : 0;
  box.innerHTML = `<span>本月签到 <b style="color:var(--green)">${st.days}</b> / ${st.total} 天（成功率 ${pct}%）</span>` +
    `<span>其中全部成功 <b>${st.okDays}</b> 天</span>` +
    `<span class="empty">历史保存在本机，仅保留 180 天</span>`;
}

function renderCheckinAll(results) {
  const tb = $('ck-all-tbody'); if (!tb) return;
  if (!results.length) { tb.innerHTML = '<tr><td colspan="4" class="empty">无已登录账号</td></tr>'; return; }
  tb.innerHTML = results.map(r => {
    const nick = acctLabel(r);
    const uid = r.uid;
    const skipped = r.skipped;
    // issue #3 问题 B：被服务端吊销 / AT 到期的账号与普通失败/频控区分开，
    // 单独标成「需重登」，否则用户会误以为是网络问题反复重试。
    if (r.needs_relogin) {
      return `<tr>
        <td><b>${escapeHtml(nick || uid)}</b><br><span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span></td>
        <td><span class="soon">需重新登录</span></td>
        <td style="color:var(--red)">${r.state === 'expired' ? '已到期' : '已吊销'}</td>
        <td style="color:var(--muted)">${escapeHtml(r.error || '服务端不再接受该账号 token')}</td>
      </tr>`;
    }
    // 修复：无登录态快照等「未执行」情形后端标记 skipped=true（与宠物批量口径一致），
    // 渲染为「跳过」而非「失败」，并显示具体原因
    const state = r.error
      ? (r.skipped ? '<span class="pill" style="background:rgba(138,147,166,.18);color:var(--muted)">跳过</span>' : '<span class="soon">失败</span>')
      : (skipped ? '<span class="pill">已签到</span>'
      : (r.ok ? '<span class="ok">成功</span>' : '<span class="soon">未成功</span>'));
    const statusTxt = r.error ? (r.skipped ? '跳过' : '—') : (skipped ? '已签' : (r.ok ? '新签' : '—'));
    const msg = r.error ? escapeHtml(r.error) : (r.message || (skipped ? '今日已签到' : '签到成功'));
    return `<tr>
      <td><b>${escapeHtml(nick || uid)}</b><br><span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span></td>
      <td>${state}</td>
      <td>${statusTxt}</td>
      <td style="color:var(--muted)">${msg}</td>
    </tr>`;
  }).join('');
}

// ===== 全部账号额度（每个账号用各自 vault 快照登录态查官方计费三接口） =====
// 补齐 dashboard 只能看当前登录态单账号的局限：覆盖全部已登记账号，与本地消耗视图形成双视图。
async function loadQuotaAll() {
  try {
    const r = await invoke('quota_all').catch(e => ({ error: String(e) }));
    if (r && r.error) { toast('查询全部额度失败: ' + r.error); return; }
    renderQuotaAll(r.results || []);
    const s = r.summary || {};
    toast(`全部额度查询：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`);
    // v0.6.28 临期通知：3 天内到期的积分包写入通知中心（页内 qa-suggest 只在推荐切换时出现）
    for (const row of (r.results || [])) {
      const e = acctEarliest(row);
      if (e && e.ms - Date.now() < 3 * 24 * 3600 * 1000) {
        NotifyCenter.push(`⚠️ ${acctLabel(row)} 的积分包 ${new Date(e.ms).toLocaleDateString('zh-CN')} 到期（余 ${e.remain}），用完再切可减少浪费`, 'err');
      }
    }
  } catch (e) { toast('查询全部额度失败: ' + e); }
}

// ===== 积分池智能调度（提醒式，参考 changexbc/workbuddy-switch 的保守策略） =====
// 全池算出「remain>0 且未过期的最早积分包」所属账号，与当前登录账号比较：
// 只有推荐账号比当前账号早到期 ≥24h（或当前账号无紧迫到期积分）才提示，
// 避免 prompt 缓存（按账号维度）频繁失效造成隐性浪费。切换复用现有 switchTo
// （自动备份当前账号 → 优雅退出 WorkBuddy → 换入目标登录态 → 自动重启）。
const POOL_ADVANCE_MS = 24 * 3600 * 1000;

// 单账号：remain>0、未过期、非不限量、非体验版包里最早的到期时间 → { ms, remain } | null
function acctEarliest(r) {
  const q = (r.parsed && Array.isArray(r.parsed.packages)) ? adaptParsed(r.parsed) : parseQuota(r.body);
  if (!q) return null;
  let best = null;
  for (const p of (q.pkgs || [])) {
    if (p.is_unlimited || p.trial) continue;
    if (!(Number(p.remain) > 0)) continue;
    if (!p.deduction_end) continue;
    const t = new Date(p.deduction_end < 1e12 ? p.deduction_end * 1000 : p.deduction_end);
    const ms = t.getTime();
    if (isNaN(ms) || ms <= Date.now()) continue;
    if (!best || ms < best.ms) best = { ms, remain: Number(p.remain) };
  }
  return best;
}

// 全池推荐：最早过期时间最小者；并列取总余量大者。返回 { uid, nick, ms, remain, grand } | null
function pickExpiryFirst(results) {
  let best = null;
  for (const r of results || []) {
    if (!r || r.uid == null || r.permission_denied) continue;
    if (r.error && !r.body) continue;
    const e = acctEarliest(r);
    if (!e) continue;
    const q = (r.parsed && Array.isArray(r.parsed.packages)) ? adaptParsed(r.parsed) : parseQuota(r.body);
    const grand = q ? q.grandRemain : 0;
    if (!best || e.ms < best.ms || (e.ms === best.ms && grand > best.grand)) {
      best = { uid: r.uid, nick: acctLabel(r), ms: e.ms, remain: e.remain, grand };
    }
  }
  return best;
}

function renderPoolSuggest(results) {
  const box = $('qa-suggest'); if (!box) return;
  const rec = pickExpiryFirst(results);
  const curUid = (window.__login || {}).uid;
  if (!rec || rec.uid === curUid) { box.innerHTML = ''; return; }
  const cur = (results || []).find(x => x && x.uid === curUid);
  const curE = cur ? acctEarliest(cur) : null;
  // 当前账号有紧迫积分且与推荐差距 <24h → 不打扰（缓存保护阈值）
  if (curE && (curE.ms - rec.ms) < POOL_ADVANCE_MS) { box.innerHTML = ''; return; }
  const curTxt = curE ? fmt(curE.ms) : null;
  box.innerHTML =
    `<div class="pool-suggest">🎯 积分池调度建议：切到 <b>${escapeHtml(rec.nick || rec.uid)}</b>` +
    ` — 积分 <b>${fmt(rec.ms)}</b> 最早过期（余 ${fmtQty(rec.remain)}）` +
    (curTxt ? `，当前账号最早 ${curTxt}` : '，当前账号无紧迫到期积分') +
    ` <button class="mini" onclick="poolSwitchTo('${rec.uid}')">⚡ 一键切换</button></div>`;
}

// 提醒式调度入口：复用现有 switchTo（防重入 + 自动备份 + 优雅退出 + 自动重启）
async function poolSwitchTo(uid) { await switchTo(uid); }

function renderQuotaAll(results, opts) {
  opts = opts || {};
  const tb = $('qa-tbody'); if (!tb) return;
  if (!results || !results.length) { tb.innerHTML = '<tr><td colspan="7" class="empty">无已登录账号</td></tr>'; return; }
  // 全量加载时记录原始结果，供搜索/排名过滤重渲染（不覆盖）
  if (opts.full !== false) {
    lastQuotaAllResults = results;
    // v0.6.38：批量额度成功也喂趋势记录（此前只有单账号 get_quota 记，批量路径数据更全）
    for (const r of results) {
      const q = (r.parsed && Array.isArray(r.parsed.packages)) ? adaptParsed(r.parsed) : parseQuota(r.body);
      if (q && q.grandRemain != null && r.uid) recordTrend(r.uid, q.grandRemain);
    }
  }
  let rows = results.slice();
  // 排名模式：1=按全部剩余额度降序、2=按最快过期升序（仅影响展示顺序）
  if (opts.rank === 2) {
    rows.sort((a, b) => {
      const ea = acctEarliest(a), eb = acctEarliest(b);
      return (ea ? ea.ms : Infinity) - (eb ? eb.ms : Infinity);
    });
  } else if (opts.rank) {
    rows.sort((a, b) => {
      const qa = (a.parsed && Array.isArray(a.parsed.packages)) ? adaptParsed(a.parsed) : parseQuota(a.body);
      const qb = (b.parsed && Array.isArray(b.parsed.packages)) ? adaptParsed(b.parsed) : parseQuota(b.body);
      return ((qb && qb.grandRemain) || 0) - ((qa && qa.grandRemain) || 0);
    });
  }
  let sg = 0, st = 0, sq = 0, cnt = 0;
  const rankNo = !!opts.rank;
  tb.innerHTML = rows.map((r, idx) => {
    const nick = acctLabel(r);
    const uid = r.uid;
    const nameCell = (rankNo ? `<b style="color:var(--amber)">#${idx + 1}</b> ` : '') + `<b>${escapeHtml(nick || uid)}</b><br><span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span>`;
    if (r.permission_denied) {
      const tip = escapeHtml(r.permission_msg || '该账号计费额度读取仍被官方网关拒绝（可能为账号权限或网关风控限制）');
      return `<tr><td>${nameCell}</td><td colspan="6" class="perm-denied" title="${tip}">⚠ 计费读取被网关拒绝<small style="display:block;color:var(--muted);font-weight:400;font-size:10px;">可能为账号权限或风控限制 · 签到/能量不受影响</small></td></tr>`;
    }
    if (r.error && !r.body) {
      const msg = r.skipped ? '无登录态快照' : escapeHtml(r.error);
      return `<tr><td>${nameCell}</td><td colspan="6" style="color:var(--muted)">${msg}</td></tr>`;
    }
    const q = (r.parsed && Array.isArray(r.parsed.packages)) ? adaptParsed(r.parsed) : parseQuota(r.body);
    if (!q) {
      return `<tr><td>${nameCell}</td><td colspan="6" style="color:var(--red)">解析失败 / 无数据</td></tr>`;
    }
    cnt++;
    sg += q.giftRemain; st += q.trialRemain; sq += q.grandRemain;
    const typ = r.status === 200 ? '<span class="ok">✓</span>' : (r.error ? '<span class="soon">失败</span>' : (r.skipped ? '跳过' : '—'));
    const exp = q.soonest ? qaExpChip(q.soonest.dl) : '长期';
    const ckBtn = `<button class="mini" onclick="qaCheckinFor('${uid}')">签到</button>`;
    const curUid = (window.__login || {}).uid;
    const swBtn = (uid === curUid) ? '<span class="pool-cur">当前</span>'
      : `<button class="mini" title="切到此账号对话（自动备份当前账号并重启 WorkBuddy）" onclick="poolSwitchTo('${uid}')">切换</button>`;
    return `<tr>
      <td>${nameCell}</td>
      <td>${typ}</td>
      <td class="num">${q.giftRemain.toFixed(2)}</td>
      <td class="num">${q.trialRemain.toFixed(2)}</td>
      <td class="num">${q.grandRemain.toFixed(2)}</td>
      <td>${exp}</td>
      <td style="white-space:nowrap;">${ckBtn} ${swBtn}</td>
    </tr>`;
  }).join('');
  // 积分池调度建议（基于全量结果，不受搜索过滤影响）
  if (opts.full !== false) renderPoolSuggest(results);
  // 过滤（搜索）时保留全量汇总，避免数字随筛选跳变
  if (opts.full !== false) {
    $('qa-count').textContent = cnt;
    $('qa-gift').textContent = sg.toFixed(2);
    $('qa-trial').textContent = st.toFixed(2);
    $('qa-grand').textContent = sq.toFixed(2);
  }
}

// 到期预警配色：红 ≤7 天，橙 ≤30 天，绿 充裕
function qaExpChip(dl) {
  if (dl <= 0) return '<span class="soon">已过期</span>';
  if (dl <= 7) return `<span class="soon">${dl} 天</span>`;
  if (dl <= 30) return `<span style="color:var(--amber);font-weight:600;">${dl} 天</span>`;
  return `<span style="color:var(--green);">${dl} 天</span>`;
}

// ===== Batch C：趋势 / 预算 / 排名 / 搜索 / 星标 / 标签 / 导出（纯前端，localStorage 持久化） =====
let qaRankMode = 0; // 0=关 1=按剩余额度 2=按最快过期（积分池调度视角）
let lastQuotaAllResults = null;

// ---- 账号星标 / 标签（按 UID，localStorage） ----
const META_KEY = 'wbah_account_meta_v1';
function loadMetaMap() { try { return JSON.parse(localStorage.getItem(META_KEY) || '{}'); } catch { return {}; } }
function saveMetaMap(m) { try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch {} }
function getMeta(uid) { return Object.assign({ star: false, tags: [] }, loadMetaMap()[uid] || {}); }
function setMeta(uid, patch) { const m = loadMetaMap(); m[uid] = Object.assign({ star: false, tags: [] }, m[uid] || {}, patch); saveMetaMap(m); }
function toggleStar(uid) { const cur = getMeta(uid); setMeta(uid, { star: !cur.star }); if (accountsCache) showAccountList(accountsCache, (window.__login || {}).uid); return getMeta(uid).star; }
function setTagsFor(uid, tags) { const arr = Array.isArray(tags) ? tags : String(tags || '').split(',').map(s => s.trim()).filter(Boolean); setMeta(uid, { tags: arr }); if (accountsCache) showAccountList(accountsCache, (window.__login || {}).uid); }
function openTagInput(uid) {
  let v;
  try { v = (typeof window.prompt === 'function') ? window.prompt('设置标签（逗号分隔）：', getMeta(uid).tags.join(', ')) : null; }
  catch { v = null; }
  if (v === null || v === undefined) { if (v === null) toast('标签未改动'); return; }
  setTagsFor(uid, v); toast('标签已保存');
}

// ---- 额度趋势（本地按日追加，最多 90 点） ----
function trendKey(uid) { return 'wbah_trend_' + uid; }
function recordTrend(uid, remain) {
  if (!uid) return;
  const t = new Date(), ds = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  let arr = []; try { arr = JSON.parse(localStorage.getItem(trendKey(uid)) || '[]'); } catch {}
  if (!Array.isArray(arr)) arr = [];
  const last = arr[arr.length - 1];
  if (last && last.date === ds) last.remain = remain; else arr.push({ date: ds, ts: t.getTime(), remain });
  if (arr.length > 90) arr = arr.slice(-90);
  try { localStorage.setItem(trendKey(uid), JSON.stringify(arr)); } catch {}
}
function getTrend(uid) { try { return JSON.parse(localStorage.getItem(trendKey(uid)) || '[]'); } catch { return []; } }
function fmtQty(n) {
  if (n == null || isNaN(n)) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 1000) return v.toFixed(0);
  if (Math.abs(v) >= 100) return v.toFixed(1);
  return v.toFixed(2);
}
function renderTrend(uid) {
  const svg = $('q-trend'); if (!svg) return;
  const info = $('q-trend-info');
  const arr = getTrend(uid);
  if (!arr.length) {
    if (info) info.innerHTML = '<span class="empty">暂无趋势数据（打开/刷新额度后记录）</span>';
    svg.innerHTML = '';
    return;
  }
  // v0.6.38：显示已记录天数（批量查询也会写入，数据密度比以前高）
  const W = 680, H = 130, p = 10;
  const vals = arr.map(x => x.remain);
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals), span = (max - min) || 1;
  const n = arr.length;
  const X = i => p + (n === 1 ? (W / 2 - p) : (i / (n - 1)) * (W - 2 * p));
  const Y = v => H - p - ((v - min) / span) * (H - 2 * p);
  const pts = arr.map((x, i) => `${X(i).toFixed(1)},${Y(x.remain).toFixed(1)}`).join(' ');
  const area = `${X(0).toFixed(1)},${(H - p).toFixed(1)} ${pts} ${X(n - 1).toFixed(1)},${(H - p).toFixed(1)}`;
  svg.innerHTML =
    `<polygon points="${area}" fill="rgba(61,220,151,.10)"/>` +
    `<polyline points="${pts}" fill="none" stroke="var(--green)" stroke-width="1.8" vector-effect="non-scaling-stroke"/>` +
    arr.map((x, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(x.remain).toFixed(1)}" r="2.2" fill="var(--green)" vector-effect="non-scaling-stroke"/>`).join('');
  // 文字信息放 HTML 行，避免被 preserveAspectRatio=none 拉伸变形
  const last = arr[n - 1];
  if (info) {
    info.innerHTML =
      `<span>峰值 <b style="color:var(--green);">${fmtQty(max)}</b></span>` +
      `<span>当前 <b>${fmtQty(last.remain)}</b></span>` +
      `<span>区间 <b>${arr[0].date.slice(5)} ~ ${last.date.slice(5)}</b></span>` +
      `<span>记录 <b>${n}</b> 天</span>`;
  }
}
function renderBudgetBar(q) {
  const fill = $('q-budget-fill'), txt = $('q-budget-txt');
  if (!fill || !txt || !q) return;
  const used = q.giftUsed || 0, size = q.giftSize || 0;
  const pct = size > 0 ? Math.min(100, Math.round(used / size * 100)) : 0;
  fill.style.width = pct + '%';
  txt.textContent = `赠送包已用 ${used.toFixed(2)} / ${size.toFixed(2)}（${pct}%）`;
}

// ---- 搜索 + 排名（基于最近一次 quota_all 结果重渲染） ----
function applyQuotaAllFilters() {
  if (!lastQuotaAllResults) return;
  const q = (($('qa-search') && $('qa-search').value) || '').trim().toLowerCase();
  let rows = lastQuotaAllResults.slice();
  if (q) rows = rows.filter(r => (r.nickname || '').toLowerCase().includes(q) || (r.uid || '').toLowerCase().includes(q));
  renderQuotaAll(rows, { full: false, rank: qaRankMode });
}
function qaToggleRank() {
  qaRankMode = (qaRankMode + 1) % 3;
  applyQuotaAllFilters();
  toast(['已关闭排名', '已按剩余额度排名', '已按最快过期排名（积分池调度视角）'][qaRankMode]);
}

// ---- 导出脱敏 Markdown ----
function exportQuotaMd() {
  if (!lastQuotaAllResults) { toast('请先查询全部额度', 'err'); return; }
  const lines = ['# WorkBuddy 账户中枢 · 额度导出（脱敏）', '', `> 导出时间：${new Date().toLocaleString('zh-CN')}`, ''];
  for (const r of lastQuotaAllResults) {
    const uidm = r.uid ? acctUidMask(r.uid) : '?';
    const nick = acctLabel(r) || '?';
    if (r.permission_denied) { lines.push(`- **${nick}** (\`${uidm}\`)：计费读取被官方网关拒绝（可能为账号权限或风控限制，无法读取额度）`); continue; }
    if (r.error && !r.body) { lines.push(`- **${nick}** (\`${uidm}\`)：${r.skipped ? '无登录态快照' : (r.error || '失败')}`); continue; }
    const q = (r.parsed && Array.isArray(r.parsed.packages)) ? adaptParsed(r.parsed) : parseQuota(r.body);
    if (!q) { lines.push(`- **${nick}** (\`${uidm}\`)：解析失败 / 无数据`); continue; }
    lines.push(`- **${nick}** (\`${uidm}\`)：赠送包剩余 ${q.giftRemain.toFixed(2)} · 体验版 ${q.trialRemain.toFixed(2)} · 全部剩余 ${q.grandRemain.toFixed(2)} · 使用率 ${q.usePct}%`);
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `workbuddy-quota-${new Date().toISOString().slice(0, 10)}.md`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('已导出脱敏额度 Markdown');
}

// 多账号到期时间轴已移除（v0.5.8）：到期预警改用额度表格内彩色 chip 表达。

async function qaCheckinFor(uid) {
  try {
    const r = await invoke('checkin_for', { uid });
    if (r && r.error) { toast('签到失败: ' + r.error, 'err'); return; }
    if (r.skipped) { toast('今日已签到'); }
    else if (r.status === 200) { toast('签到成功 ✅'); }
    else { toast('签到未完成（' + (r.status || '?') + '）'); }
    loadQuotaAll();   // 刷新该行：重查额度
  } catch (e) { toast('签到失败: ' + e, 'err'); }
}

// ===== 全部账号 AI 记忆画像（每个账号用各自 vault 快照登录态查 /api/memory/profile） =====
// 补齐单账号记忆面板只能看当前登录态的局限，覆盖全部已登记账号。
async function loadMemoryAll() {
  try {
    const r = await invoke('memory_all').catch(e => ({ error: String(e) }));
    if (r && r.error) { toast('查询全部记忆失败: ' + r.error, 'err'); return; }
    renderMemoryAll(r.results || []);
    const s = r.summary || {};
    toast(`全部记忆查询：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`);
  } catch (e) { toast('查询全部记忆失败: ' + e, 'err'); }
}

function renderMemoryAll(results) {
  const box = $('memory-all'); if (!box) return;
  if (!results || !results.length) { box.innerHTML = '<span class="empty">无已登录账号</span>'; return; }
  box.innerHTML = results.map(r => {
    const nick = acctLabel(r);
    const uid = r.uid;
    const head = `<div class="mem-head">🗂 <b>${escapeHtml(nick || uid)}</b> <span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span></div>`;
    if (r.error && !r.body) { const msg = r.skipped ? '无登录态快照' : escapeHtml(r.error); return `<div class="mem-card">${head}<div class="sec-body" style="margin-top:6px;color:var(--muted)">${msg}</div></div>`; }
    const d = r.body?.data;
    if (!d) { return `<div class="mem-card">${head}<div class="sec-body" style="margin-top:6px;color:var(--red)">无数据 / 解析失败</div></div>`; }
    const items = [
      ['用户 ID', acctUidMask(d.user_id)],
      ['用户名', escapeHtml(acctLabel({ nickname: d.user_name }))],
      ['更新时间', (d.updated_at || d.updatedAt || '—')], ['版本', d.version ?? '—'],
    ];
    const kv = items.map(([k, v]) => `<div class="item"><span class="k">${k}</span><span class="v">${v || '—'}</span></div>`).join('');
    const raw = d.foryou_prompt || d.memory || '';
    let sec = '';
    if (raw) {
      const parts = raw.split(/^##\s+/m).filter(Boolean);
      sec = parts.map(p => {
        const nl = p.indexOf('\n');
        const title = (nl > 0 ? p.slice(0, nl) : p).trim();
        const content = (nl > 0 ? p.slice(nl + 1) : '').trim();
        return `<details class="sec"><summary>${escapeHtml(title)}</summary><div class="sec-body">${escapeHtml(content)}</div></details>`;
      }).join('');
      if (!parts.length) sec = `<details class="sec"><summary>记忆内容</summary><div class="sec-body">${escapeHtml(raw)}</div></details>`;
    } else sec = '<span class="empty">无记忆画像</span>';
    const memo = raw ? `<span class="${keysRevealed ? 'privacy-text show' : 'privacy-text'}">${escapeHtml(raw)}</span>` : '(空)';
    return `<div class="mem-card">${head}<div class="kv" style="margin:8px 0;">${kv}</div><div class="memo" style="margin-bottom:6px;">${memo}</div>${sec}</div>`;
  }).join('');
}

async function refreshBuddyAll() {
  const r = await invoke('buddy_all_status').catch(e => ({ error: String(e) }));
  if (r && r.error) { buddyLogAdd('批量宠物状态失败: ' + r.error, 'err'); return; }
  renderBuddyAll(r.accounts || []);
}

function renderBuddyAll(accounts) {
  const tb = $('buddy-all-tbody'); if (!tb) return;
  if (!accounts.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">无账号</td></tr>'; return; }
  tb.innerHTML = accounts.map(a => {
    const nick = acctLabel(a);
    const uid = a.uid;
    const noLogin = !a.has_login;
    const stateBadge = noLogin ? '<span class="soon">无登录态</span>'
      : (a.error ? '<span class="soon">错误</span>'
      : ({ idle: '<span class="pill">休息中</span>', traveling: '<span class="pill gift">旅行中</span>', arrived: '<span class="pill" style="background:rgba(39,192,138,.18);color:var(--green)">已到达</span>', unknown: '<span class="pill">未知</span>' }[a.state] || escapeHtml(a.state || '?')));
    const loc = a.location ? escapeHtml(String(a.location)) : '—';
    const reward = (a.reward_credit !== undefined && a.reward_credit !== null) ? (typeof a.reward_credit === 'object' ? JSON.stringify(a.reward_credit) : a.reward_credit) : '—';
    const arrive = a.arrive_at ? new Date((a.arrive_at < 1e12 ? a.arrive_at * 1000 : a.arrive_at)).toLocaleString() : '—';
    const idle = a.state === 'idle' && a.has_login && !a.error;
    const arrived = a.state === 'arrived' && a.has_login && !a.error;
    const departBtn = `<button class="mini" ${idle ? '' : 'disabled'} onclick="buddyDepartFor('${uid}')">派出</button>`;
    const claimBtn = `<button class="mini" ${arrived ? '' : 'disabled'} onclick="buddyClaimFor('${uid}')">领取</button>`;
    return `<tr>
      <td><b>${escapeHtml(nick || uid)}</b><br><span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span></td>
      <td>${stateBadge}</td>
      <td>${loc}</td>
      <td>${escapeHtml(String(reward))}</td>
      <td class="num" style="font-size:10px;">${arrive}</td>
      <td style="white-space:nowrap;">${departBtn} ${claimBtn}</td>
    </tr>`;
  }).join('');
}

// 批量派出/逐行派出的目标地点：与单账号「派出宠物」按钮一致，统一用宠物面板默认第一地点
function allLocId() {
  return buddyLocations.length ? buddyLocations[0].id : '';
}

async function buddyDepartAll() {
  const lid = allLocId();
  if (!lid) { toast('请先选择派出地点'); return; }
  const btn = $('btn-buddy-depart-all'); if (btn) btn.disabled = true;
  buddyLogAdd('开始一键派出全部账号宠物 → ' + lid, 'info');
  const r = await invoke('buddy_all_depart', { locationId: String(lid) }).catch(e => ({ error: String(e) }));
  if (btn) btn.disabled = false;
  if (r && r.error) { toast('批量派出失败: ' + r.error); buddyLogAdd('批量派出失败: ' + r.error, 'err'); return; }
  // 先把逐账号结果渲染到表格（含成功/跳过/失败与原因），稍后 refreshBuddyAll 刷新为实时状态
  renderBuddyDepartAll(r.results || []);
  const s = r.summary || {};
  toast(`派出完成：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`);
  buddyLogAdd(`一键派出全部：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`, 'ok');
  setTimeout(refreshBuddyAll, 1800);
}

// 渲染「一键派出全部」的逐账号结果（三级：成功 / 跳过 / 失败，并说明跳过原因）
function renderBuddyDepartAll(results) {
  const tb = $('buddy-all-tbody'); if (!tb) return;
  if (!results.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">无已登录账号</td></tr>'; return; }
  tb.innerHTML = results.map(r => {
    const nick = acctLabel(r);
    const uid = r.uid;
    let outcome, reason;
    if (r.error) { outcome = '<span class="soon">请求失败</span>'; reason = r.error; }
    else if (r.skipped) { outcome = '<span class="pill" style="background:rgba(138,147,166,.18);color:var(--muted)">跳过</span>'; reason = r.reason || r.message || '—'; }
    else if (r.ok) { outcome = '<span class="ok">派出成功</span>'; reason = r.reason || r.message || '已出发'; }
    else { outcome = '<span class="soon">失败</span>'; reason = r.reason || r.message || ('HTTP ' + (r.status || '?')); }
    return `<tr>
      <td><b>${escapeHtml(nick || uid)}</b><br><span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span></td>
      <td>${outcome}</td>
      <td colspan="3" style="color:var(--muted)">${escapeHtml(String(reason))}</td>
      <td style="white-space:nowrap;">—</td>
    </tr>`;
  }).join('');
}

async function buddyClaimAll() {
  const btn = $('btn-buddy-claim-all'); if (btn) btn.disabled = true;
  buddyLogAdd('开始一键领取全部账号奖励', 'info');
  const r = await invoke('buddy_all_claim').catch(e => ({ error: String(e) }));
  if (btn) btn.disabled = false;
  if (r && r.error) { toast('批量领取失败: ' + r.error); buddyLogAdd('批量领取失败: ' + r.error, 'err'); return; }
  renderBuddyDepartAll(r.results || []);
  const s = r.summary || {};
  toast(`领取完成：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`);
  buddyLogAdd(`一键领取全部：成功 ${s.ok || 0} · 跳过 ${s.skipped || 0} · 失败 ${s.fail || 0}`, 'ok');
  setTimeout(refreshBuddyAll, 1800);
}

async function buddyDepartFor(uid) {
  const lid = allLocId();
  if (!lid) { toast('请先选择派出地点'); return; }
  buddyLogAdd('派出账号 ' + acctUidMask(uid) + ' → ' + lid, 'info');
  const r = await invoke('buddy_depart_for', { uid: uid, locationId: String(lid) }).catch(e => ({ error: String(e) }));
  if (r && r.error) { toast('派出失败: ' + r.error); buddyLogAdd('派出失败: ' + r.error, 'err'); return; }
  if (r.skipped) {
    toast('已跳过: ' + (r.reason || '无法派出'));
    buddyLogAdd('账号 ' + acctUidMask(uid) + ' 跳过: ' + (r.reason || ''), 'info');
  } else if (r.ok) {
    buddyLogAdd('账号 ' + acctUidMask(uid) + ' 派出成功', 'ok');
  } else {
    const em = r.reason || r.message || JSON.stringify(r.body || '');
    toast('派出失败: ' + em);
    buddyLogAdd('账号 ' + acctUidMask(uid) + ' 派出失败: ' + String(em).slice(0, 80), 'err');
  }
  setTimeout(refreshBuddyAll, 1200);
}

async function buddyClaimFor(uid) {
  buddyLogAdd('领取账号 ' + acctUidMask(uid) + ' 奖励', 'info');
  const r = await invoke('buddy_claim_for', { uid: uid }).catch(e => ({ error: String(e) }));
  if (r && r.error) { toast('领取失败: ' + r.error); buddyLogAdd('领取失败: ' + r.error, 'err'); return; }
  if (r.skipped) {
    toast('无需领取: ' + (r.reason || '无待领取奖励'));
    buddyLogAdd('账号 ' + acctUidMask(uid) + ' 跳过领取: ' + (r.reason || ''), 'info');
  } else if (r.ok) {
    buddyLogAdd('账号 ' + acctUidMask(uid) + ' 领取成功', 'ok');
  } else {
    const em = r.reason || r.message || JSON.stringify(r.body || '');
    toast('领取失败: ' + em);
    buddyLogAdd('账号 ' + acctUidMask(uid) + ' 领取失败: ' + String(em).slice(0, 80), 'err');
  }
  setTimeout(refreshBuddyAll, 1200);
}

// ===== 宠物能量 / 盲盒抽奖（growth center） =====
let petEnergyCache = {};   // uid -> { affordable, max_open_count }

function petLogAdd(msg, cls) {
  const box = $('pet-energy-log'); if (!box) return;
  box.style.display = 'block';
  const t = new Date().toLocaleTimeString();
  const line = document.createElement('div');
  line.className = 'line ' + (cls || 'info');
  line.innerHTML = `<span class="t">${t}</span>${escapeHtml(msg)}`;
  box.prepend(line);
}

async function loadPetEnergyAll() {
  const r = await invoke('pet_energy_all').catch(e => ({ error: String(e) }));
  if (r && r.error) { toast('查询宠物能量失败: ' + r.error); petLogAdd('查询失败: ' + r.error, 'err'); return; }
  renderPetEnergyAll(r.accounts || []);
}

function renderPetEnergyAll(accounts) {
  const tb = $('pet-energy-tbody'); if (!tb) return;
  petEnergyCache = {};
  if (!accounts.length) { tb.innerHTML = '<tr><td colspan="6" class="empty">无账号</td></tr>'; return; }
  tb.innerHTML = accounts.map(a => {
    const uid = a.uid;
    const nick = acctLabel(a);
    const uidCell = `<td><b>${escapeHtml(nick || uid)}</b><br><span style="font-size:10px;color:var(--muted)">${acctUidMask(uid)}</span></td>`;
    if (!a.has_login) {
      return `<tr>${uidCell}<td colspan="5" class="soon">无登录态</td></tr>`;
    }
    if (a.error) {
      return `<tr>${uidCell}<td colspan="5" class="soon">${escapeHtml(String(a.error))}</td></tr>`;
    }
    const balance = (a.energy_balance !== undefined && a.energy_balance !== null) ? a.energy_balance : 0;
    const cost = (a.cost_per_open !== undefined && a.cost_per_open !== null) ? a.cost_per_open : 0;
    const affordable = a.affordable || 0;
    const maxOpen = a.max_open_count || 0;
    const full = !!a.is_full;
    petEnergyCache[uid] = { affordable, max_open_count: maxOpen };
    const statusBadge = full
      ? '<span class="pill" style="background:rgba(39,192,138,.18);color:var(--green)">能量已满 ✅</span>'
      : '<span class="pill">未满</span>';
    const drawBtn = `<button class="mini" ${full ? '' : 'disabled'} onclick="petDrawFor('${uid}')">抽盲盒${affordable > 1 ? (' ×' + affordable) : ''}</button>`;
    return `<tr>
      ${uidCell}
      <td class="num">${balance}</td>
      <td class="num">${cost}</td>
      <td class="num">${affordable}</td>
      <td>${statusBadge}</td>
      <td style="white-space:nowrap;">${drawBtn}</td>
    </tr>`;
  }).join('');
}

async function petDrawFor(uid) {
  const info = petEnergyCache[uid];
  let count = 1;
  if (info) {
    const cap = info.max_open_count && info.max_open_count > 0 ? info.max_open_count : info.affordable;
    count = Math.max(1, Math.min(info.affordable || 1, cap || info.affordable || 1));
  }
  petLogAdd('为账号 ' + acctUidMask(uid) + ' 抽取 ' + count + ' 个盲盒…', 'info');
  const r = await invoke('pet_draw_for', { uid: uid, count: count }).catch(e => ({ ok: false, error: String(e) }));
  if (!r || r.error) {
    const em = (r && r.error) ? r.error : '未知错误';
    toast('抽盲盒失败: ' + em);
    petLogAdd('账号 ' + acctUidMask(uid) + ' 抽奖失败: ' + em, 'err');
    return;
  }
  petLogAdd('账号 ' + acctUidMask(uid) + ' 抽奖成功 🎉', 'ok');
  toast('抽盲盒成功（账号 ' + acctUidMask(uid) + '）');
  setTimeout(loadPetEnergyAll, 800);   // 刷新能量（消耗后已变化）
}

// 自动轮询：旅行中每 20s 同步状态，到达后自动领取
function startBuddyPoll() {
  if (buddyTimer) clearInterval(buddyTimer);
  buddyTimer = setInterval(async () => {
    try {
      const r = await invoke('buddy_status');
      if (r && r.error) return;
      if (r && r.status === 200) {
        const b = parseBody(r.body);
        const d = buddyData(b);
        if (d && d.state === 'arrived') {
          buddyLogAdd('检测到宠物已到达，自动领取奖励…', 'ok');
          await buddyClaim();
        } else if (d && d.arrive_at) {
          const at = d.arrive_at < 1e12 ? d.arrive_at * 1000 : d.arrive_at;
          if (at <= Date.now() && d.state === 'traveling') {
            buddyLogAdd('旅程时间到，刷新状态…', 'info');
            loadBuddy();
          }
        }
      }
    } catch (e) { /* 静默，避免频繁打扰 */ }
  }, 20000);
}

// ===== 数据加载 =====
async function loadAll() {
  try {
    bootLog('启动加载：开始…');
    const ro = $('raw-out'); if (ro) ro.textContent = '请求中…';

    // 登录态默认自动保存（防数据丢失）
    try { ensureSnapshot(); bootLog('启动加载：快照已确认'); }
    catch (e) { bootLog('启动加载：快照忽略 ' + e.message, 'err'); }

    // get_all 现在只返回本地信息（昵称/UID/账号列表/环境/JWT），瞬时返回，
    // 不再被网络请求卡住 —— 这是「进软件加载不出昵称」的根因修复点。
    bootLog('启动加载：请求 get_all…');
    const j = await invokeWithTimeout('get_all', {}, 5000);
    bootLog('启动加载：get_all 返回 ' + (j && typeof j), 'ok');
    if (ro) ro.textContent = JSON.stringify(j, null, 2);

    window.__authEncrypted = !!(j && j.auth_encrypted && j.auth_encrypted.hit);
    if (window.__authEncrypted) bootLog('登录态为加密格式（$wbEncrypted），无法直接读取 token', 'err');
    window.__login = j.login || {};
    try { renderSidebar(j); bootLog('启动加载：侧边栏已渲染'); }
    catch (e) { bootLog('启动加载：侧边栏渲染失败 ' + e.message, 'err'); }

    try { renderAccount(j.login); bootLog('启动加载：账户信息已渲染'); }
    catch (e) { bootLog('启动加载：账户信息渲染失败 ' + e.message, 'err'); }

    try { renderJwt(j.jwt); bootLog('启动加载：JWT 已渲染'); }
    catch (e) { bootLog('启动加载：JWT 渲染失败 ' + e.message, 'err'); }

    try { renderEnv(j.env); bootLog('启动加载：本机环境信息正常（版本/平台/Node 已加载）'); }
    catch (e) { bootLog('启动加载：环境渲染失败 ' + e.message, 'err'); }

    $('updated').textContent = ' · 本地已加载 ' + new Date().toLocaleTimeString();
    refreshAccounts();
    loadModels();
    // 网络部分（额度/签到/记忆）独立分批加载，互不阻塞，失败不影响本地信息
    loadNetworkParts();
  } catch (e) {
    bootLog('启动加载失败：' + e, 'err');
    const ro = $('raw-out'); if (ro) ro.textContent = '错误：' + e;
    throw e; // 让 bootBootstrap 的重试机制接管
  }  loadProfileExtras();
  renderToolsPanel();
}

// 额度/签到/记忆分开独立拉取（后端各自带 15s 超时），
// 任一部分慢/失败都不会卡住其余，更不会卡住本地昵称。
// 启动初期网络/后端可能未就绪，失败时自动重试（最多 4 次，间隔递增），
// 避免「打开软件后额度/签到/记忆空白，要点刷新全部才出来」。
let checkinInFlight = false;
// 自动签到（v0.5.10）：进入软件即触发一次 + 每 3h 轮询（对标 WorkDaddy daemon.js:6669 每3h setInterval + 开面板触发）
// 防重入对标 daemon.js:2218 claimInFlight；后端 do_checkin_as 已幂等（已签返回 skipped）
function autoCheckin() {
  if (checkinInFlight) return;
  checkinInFlight = true;
  invoke('checkin_all').then(r => {
    if (r && r.summary) console.info('auto checkin:', r.summary);
  }).catch(e => { console.warn('auto checkin err', e); })
    .finally(() => { checkinInFlight = false; });
}
function loadNetworkParts() {
  // 回调可能同步返回 false（如无登录态时），必须包一层 Promise.resolve 再 .then，
  // 否则 false.then 抛 TypeError 并沿同步链炸掉整个启动加载（他人机器无登录态必现）
  const retry = (fn, tries, onFail) => {
    Promise.resolve(fn()).then(ok => {
      if (!ok) {
        if (tries < 4) setTimeout(() => retry(fn, tries + 1, onFail), 800 * (tries + 1));
        else if (onFail) onFail();
      }
    });
  };
  const quotaFail = (msg) => {
    // 4 次重试都失败 → 必须让用户看到原因，否则就是"额度一片空白"（v0.6.31）
    const tb = $('pkg-body');
    if (tb) tb.innerHTML = `<tr><td colspan="8" class="perm-denied">额度加载失败：${escapeHtml(msg)}<br>点右上角「刷新全部」重试，或到 🩺 健康 tab 做一次预检看具体原因</td></tr>`;
    const en = $('expire-note'); if (en) en.innerHTML = '⚠ 额度加载失败：' + escapeHtml(msg);
    bootLog('额度加载失败：' + msg, 'err');
  };
  retry(() => invoke('get_quota').then(j => {
    if (j && (j.status === 200 || j.permission_denied)) { renderQuota(j); return true; }
    if (j && j.error) window.__quotaErr = j.error;
    return false;   // 静默重试，避免启动时反复弹 toast
  }).catch(e => { window.__quotaErr = String(e); return false; }), 0, () => quotaFail(window.__quotaErr || '接口无响应'));

  retry(() => invoke('get_checkin').then(j => {
    if (j && j.status === 200) { window.__checkin = j.body || {}; renderCheckin(parseBody(j.body)); return true; }
    return false;
  }).catch(e => { console.warn('checkin err', e); return false; }), 0);

  // 全部账号额度：覆盖 dashboard 单账号局限，启动时自动拉取（失败重试）
  retry(() => invoke('quota_all').then(j => {
    if (j && j.ok && (j.results || []).length) { renderQuotaAll(j.results); return true; }
    return false;
  }).catch(e => { console.warn('quota_all err', e); return false; }), 0);

  retry(() => invoke('get_memory').then(j => {
    if (j && j.status === 200) { renderMemory(parseBody(j.body)); return true; }
    return false;
  }).catch(e => { console.warn('memory err', e); return false; }), 0);

  // 用量与对话历史：进入软件默认获取（无需手动点刷新）
  retry(() => {
    const cur = (window.__login && window.__login.uid) || '';
    if (!cur) return Promise.resolve(false);  // 无登录态：静默跳过，不视为错误
    return uhRefresh(cur, true).then(() => true).catch(() => false);
  }, 0);

  // 自动签到已按用户要求撤销（v0.5.16）：不再启动即触发、也不再每 3h 轮询系统级定时。
  // 仅保留手动「一键签到」按钮（调用 checkin_all）。这同时避免了后台无 GUI 时仍保活/轮询的行为。
}
// （主客户端检测提示条已移除：v0.5.23 起不再暴露 workbuddy_running / app_running，启动即不再弹此 banner）


async function loadQuota() {
  $('raw-out').textContent = '请求中…';
  try {
    const j = await invoke('get_quota');
    $('raw-out').textContent = JSON.stringify(j, null, 2);
    if (j.status === 200 || j.permission_denied) renderQuota(j);
  } catch (e) { $('raw-out').textContent = '错误：' + e; }
}
async function doCheckin() {
  $('raw-out').textContent = '签到中…';
  try {
    const j = await invoke('do_checkin');
    $('raw-out').textContent = JSON.stringify(j, null, 2);
    toast(j.skipped ? '今日已签到' : (j.error ? '签到失败: ' + j.error : '签到完成'));
    loadAll();
  } catch (e) { $('raw-out').textContent = '错误：' + e; }
}

// ===== API 管理（自定义 + 官方 + 当前使用） =====

let editingId = null;          // null=新增；否则为编辑中的模型 id
let customModelsCache = [];    // 掩码列表（展示用）
let customResp = {};           // 自定义 API 原始响应（含 ok/error/path）
let officialCache = [];        // 官方模型清单
let currentCache = null;       // 当前使用模型探测结果
let keysRevealed = false;      // 全局眼睛：true=显示所有 Key 中段

async function loadModels() {
  let custom, official, current;
  try { custom = await invoke('list_custom_models'); }
  catch (e) { custom = { ok: false, error: String(e) }; }
  try { official = await invoke('official_models'); }
  catch (e) { official = []; }
  try { current = await invoke('current_model'); }
  catch (e) { current = null; }
  customResp = (custom && typeof custom === 'object') ? custom : { ok: false, error: '返回格式异常' };
  customModelsCache = (customResp.models && Array.isArray(customResp.models)) ? customResp.models : [];
  officialCache = Array.isArray(official) ? official : [];
  currentCache = current;
  renderApiPanel();
}

function renderApiPanel() {
  // 路径
  $('api-path').textContent = (customResp.path || '~/.workbuddy/models.json');
  // 当前使用
  const cur = currentCache && currentCache.ok ? currentCache.model_id : null;
  if (cur) {
    $('api-current').innerHTML = `<span class="dot"></span> 当前使用：<b>${escapeHtml(cur)}</b><span style="color:var(--muted);font-size:11px;">（探测自本机 WorkBuddy 状态 · 官方渠道）</span>`;
  } else {
    $('api-current').innerHTML = `<span style="color:var(--muted);">当前使用：未能探测（打开过 WorkBuddy 后刷新）</span>`;
  }
  // 自定义列表
  const box = $('api-list');
  if (customResp.ok === false) {
    box.innerHTML = `<span class="empty" style="color:var(--red);">${escapeHtml(customResp.error || '读取失败')}</span>`;
    return;
  }
  if (!customModelsCache.length) { box.innerHTML = '<span class="empty">暂无自定义模型，点「+ 新增」添加</span>'; return; }
  box.innerHTML = '';
  customModelsCache.forEach(m => {
    const initial = (m.name || m.id || '?').slice(0, 2);
    const sid = escId(m.id);
    // Key 属于隐私数据，统一走 privacy()（中段高斯模糊，全局眼睛控制）
    let keyHtml;
    if (m._hasKey) {
      const fullKey = m.apiKey || '****';
      keyHtml = `<span class="key-sec">${privacy(fullKey, { head: 6, tail: 4 })}</span>`;
    } else {
      keyHtml = `<span class="key-sec"><span class="psec"><span class="pre">无 Key</span></span></span>`;
    }
    const row = document.createElement('div');
    row.className = 'api-row';
    row.innerHTML = `
      <div class="av">${escapeHtml(initial)}</div>
      <div class="info">
        <div class="n">${escapeHtml(m.name || m.id)}${cur === m.id ? '<span class="badge cur">当前</span>' : ''}<span class="badge">${escapeHtml(m.vendor || m.provider || 'Custom')}</span></div>
        <div class="s">${escapeHtml(m.id)} · ${privacy(m.url, { head: 8, tail: 4, safe: !m.url })} · ${keyHtml} · ctx ${m.contextWindow || m.maxInputTokens || '?'}</div>
        <div class="tst" id="tst-${sid}"></div>
      </div>
      <div class="ops">
        <button class="mini secondary" onclick="testModel('${sid}')">测试</button>
        <button class="mini secondary" onclick="editModel('${sid}')">编辑</button>
        <button class="mini" style="background:var(--red);" onclick="delModel('${sid}')">删除</button>
      </div>`;
    box.appendChild(row);
  });
  // 官方列表
  const ob = $('official-list');
  if (!officialCache.length) { ob.innerHTML = '<span class="empty">加载失败或无内置模型</span>'; return; }
  ob.innerHTML = '';
  officialCache.forEach(m => {
    const row = document.createElement('div');
    row.className = 'api-row';
    const isCur = cur === m.id;
    row.innerHTML = `
      <div class="av" style="background:rgba(43,108,255,.15);color:#7ea6ff;">官</div>
      <div class="info">
        <div class="n">${escapeHtml(m.name)}${isCur ? '<span class="badge cur">当前使用</span>' : ''}<span class="badge builtin">官方内置</span></div>
        <div class="s">${escapeHtml(m.id)} · ${escapeHtml(m.vendor || '')}</div>
      </div>
      <div class="ops"><span class="badge">不可编辑</span></div>`;
    ob.appendChild(row);
  });
}

function escId(id) { return String(id).replace(/[^a-zA-Z0-9_-]/g, '_'); }

// 把 key 拆成 前缀(pre)+中段(mid)+后缀(suf)，仅中段做高斯模糊
// 全局小眼睛：一次性切换所有隐私数据（Key/UID/Token 等）中段的 模糊/清晰
function toggleAllKeys() {
  keysRevealed = !keysRevealed;
  const btn = $('eye-global');
  if (btn) {
    btn.classList.toggle('off', !keysRevealed);
    btn.title = keysRevealed ? '点击恢复隐私模糊' : '显示所有隐私数据中段（Key/UID/Token 等）';
    btn.innerHTML = keysRevealed ? '🙈 隐私' : '👁 隐私';
  }
  // 统一控制所有隐私分段中段
  document.querySelectorAll('.psec .mid').forEach(m => {
    m.classList.toggle('show', keysRevealed);
  });
  // 整段隐私文本（记忆画像等）：默认模糊，眼睛打开时清晰
  document.querySelectorAll('.privacy-text').forEach(m => {
    m.classList.toggle('show', keysRevealed);
  });
  // API 区 key 也是隐私分段，重渲染刷新其内容（或由 DOM 切换覆盖，这里兜底）
  if (typeof renderApiPanel === 'function') renderApiPanel();
}

function openModelModal(title) {
  $('model-modal-title').textContent = title;
  $('mf-err').style.display = 'none';
  $('model-modal').classList.add('show');
}
function closeModelModal() { $('model-modal').classList.remove('show'); editingId = null; }

function addModel() {
  editingId = null;
  ['mf-name', 'mf-id', 'mf-url', 'mf-key', 'mf-provider', 'mf-label'].forEach(i => $(i).value = '');
  $('mf-id').disabled = false;
  $('mf-ctx').value = '128000'; $('mf-max').value = '8192';
  $('mf-tool').checked = true; $('mf-img').checked = false; $('mf-reason').checked = false;
  openModelModal('新增自定义 API');
}
function editModel(id) {
  const m = customModelsCache.find(x => x.id === id);
  if (!m) return toast('未找到模型');
  editingId = id;
  $('mf-name').value = m.name || '';
  $('mf-id').value = m.id || '';
  $('mf-id').disabled = true;
  $('mf-url').value = m.url || '';
  $('mf-key').value = '';                 // 留空 = 保持原 key
  $('mf-provider').value = m.provider || m.vendor || '';
  $('mf-label').value = m.label || '';
  $('mf-ctx').value = m.contextWindow || m.maxInputTokens || 128000;
  $('mf-max').value = m.maxTokens || m.maxOutputTokens || 8192;
  $('mf-tool').checked = m.supportsToolCall !== false;
  $('mf-img').checked = m.supportsImages === true;
  $('mf-reason').checked = m.supportsReasoning === true;
  openModelModal('编辑：' + m.name);
}
async function delModel(id) {
  const m = customModelsCache.find(x => x.id === id);
  if (!await confirmModal('WorkBuddy 重启后该模型将不可用。', `删除自定义 API「${m ? m.name : id}」？`, '删除')) return;
  invoke('delete_custom_model', { id }).then(r => {
    toast(r.ok ? '已删除' : '删除失败');
    loadModels();
  }).catch(e => toast('删除失败: ' + e));
}
function testModel(id) {
  const m = customModelsCache.find(x => x.id === id);
  if (!m) return;
  const el = $('tst-' + escId(id));
  if (el) el.textContent = '测试中…';
  invoke('test_custom_model', { model: m }).then(r => {
    if (el) el.innerHTML = r.ok
      ? `<span class="ok">✓ ${r.status} · ${r.ms}ms · ${r.model ? escapeHtml(String(r.model)) : ''}</span>`
      : `<span class="err">✗ ${escapeHtml(r.error || ('HTTP ' + r.status))}</span>`;
  }).catch(e => { if (el) el.innerHTML = `<span class="err">✗ ${escapeHtml(e)}</span>`; });
}
function testCurrentForm() {
  const err = $('mf-err');
  err.style.display = 'none';
  const name = $('mf-name').value.trim(), id = $('mf-id').value.trim(),
    url = $('mf-url').value.trim(), key = $('mf-key').value.trim();
  if (!id || !url) { err.textContent = '请填写 模型 ID 和 API 地址'; err.style.display = 'block'; return; }
  err.textContent = '测试中…'; err.style.display = 'block';
  const m = { id, name, url, apiKey: key };
  invoke('test_custom_model', { model: m }).then(r => {
    err.textContent = r.ok ? '✓ 连接成功 (' + r.ms + 'ms' + (r.model ? ' · ' + r.model : '') + ')' : '✗ ' + (r.error || ('HTTP ' + r.status));
    err.style.color = r.ok ? 'var(--green)' : 'var(--red)';
  }).catch(e => { err.textContent = '✗ ' + e; err.style.color = 'var(--red)'; });
}
async function saveModel() {
  const err = $('mf-err');
  err.style.display = 'none';
  const name = $('mf-name').value.trim(), id = $('mf-id').value.trim(),
    url = $('mf-url').value.trim(), key = $('mf-key').value.trim(),
    provider = $('mf-provider').value.trim(), label = $('mf-label').value.trim(),
    ctx = parseInt($('mf-ctx').value) || 128000, max = parseInt($('mf-max').value) || 8192;
  if (!id || !url) { err.textContent = '请填写 模型 ID 和 API 地址'; err.style.display = 'block'; return; }
  // 修复：新增时必须填 API Key（否则会存出永远测不通的模型）；编辑留空 = 保持原 key
  if (!editingId && !key) { err.textContent = '新增模型必须填写 API Key'; err.style.display = 'block'; return; }
  const payload = {
    name: name || id, id,
    url, apiKey: key,
    supportsToolCall: $('mf-tool').checked,
    supportsImages: $('mf-img').checked,
    supportsReasoning: $('mf-reason').checked,
  };
  if (provider) payload.provider = provider;
  if (label) payload.label = label;
  payload.contextWindow = ctx;
  payload.maxTokens = max;
  try {
    if (editingId) {
      await invoke('update_custom_model', { id: editingId, patch: payload });
      toast('已保存');
    } else {
      await invoke('add_custom_model', { model: payload });
      toast('已新增');
    }
    closeModelModal();
    loadModels();
  } catch (e) { err.textContent = String(e); err.style.display = 'block'; }
}
async function restartWB() {
  if (!await confirmModal('会关闭当前 WorkBuddy 窗口再启动。', '重启 WorkBuddy 使模型配置生效？', '重启')) return;
  try { await invoke('restart_workbuddy'); toast('已发送重启 WorkBuddy'); }
  catch (e) { toast('重启失败: ' + e); }
}

// 暴露给 inline onclick（安全：未定义的函数跳过，不影响其余，更不阻断 bootBootstrap）
(function expose(){
  const names = ['addModel','editModel','buildDailyReport','delModel','testModel','testCurrentForm','saveModel','closeModelModal','restartWB','loadAll','loadQuota','doCheckin','openReport','closeReport','copyReport','ensureSnapshot','backupAll','saveCurrentLogin','switchTo','openBackups','renderBackups','openBackupDetail','closeBackups','closeBackupDetail','loadBuddy','buddyDepart','buddyClaim','buddyDepartAll','buddyClaimAll','buddyDepartFor','buddyClaimFor','refreshBuddyAll','doCheckinAll','loadQuotaAll','qaCheckinFor','toggleAllKeys','refreshAll','uhRefresh','uhExportJson','uhExportCsv','loadMemoryAll','qaToggleRank','exportQuotaMd','applyQuotaAllFilters','toggleStar','openTagInput','saveWebhook','testWebhook','toggleAutoRefresh','runAutoRefresh','doCopySessions','toggleGateway','copyGatewayUrl','loadGrowthTasks','claimGrowthTask','repairSpaces'];
  for (const n of names) {
    try {
      const fn = eval(n);
      if (typeof fn === 'function') window[n] = fn;
    } catch (e) { console.warn('[expose] skip', n, e && e.message); }
  }
  window.snapshotCurrent = ensureSnapshot; // 兼容旧内联引用（函数已重构为 ensureSnapshot）
})();

// 一键「刷新全部」：本地信息 + 网络部分 + 宠物面板一次性全部刷新（含宠物，避免只点宠物按钮才出）
// ===== 设置面板（v0.6.13）：WorkBuddy.exe 自动检测 / 手选兜底 =====
function openSettings() {
  $('settings-modal').classList.add('show');
  loadExeSettings();
}
function closeSettings() { $('settings-modal').classList.remove('show'); }
function showSetErr(msg) { const el = $('set-err'); el.textContent = msg; el.style.display = 'block'; }
async function loadExeSettings() {
  const eff = $('set-effective'), err = $('set-err');
  eff.textContent = '读取中…'; err.style.display = 'none';
  try {
    const j = await invoke('get_exe_settings');
    if (j.effective) {
      eff.innerHTML = '<span style="color:#7bc47f;">✓ 已检测到</span> <code>' + escapeHtml(j.effective) + '</code>';
    } else {
      eff.innerHTML = '<span style="color:var(--red);">✗ 未检测到 WorkBuddy.exe</span>（客户端未运行且无标准安装）——请在下方手动指定';
    }
    $('set-manual').value = j.manual || '';
    $('set-candidates').innerHTML = (j.candidates || []).map(c =>
      (c.exists ? '✓' : '✗') + ' ' + escapeHtml(c.path)).join('<br>');
  } catch (e) {
    eff.textContent = '读取失败：' + e;
  }
}
async function browseExe() {
  try {
    const j = await invoke('pick_workbuddy_exe');
    if (j.ok && j.path) $('set-manual').value = j.path;
    else if (j.cancelled) return;
    else showSetErr(j.error || '选择失败');
  } catch (e) { showSetErr(String(e)); }
}
async function saveExeSetting() {
  const path = $('set-manual').value.trim();
  if (!path) { showSetErr('路径为空：如需恢复自动检测请点「恢复自动检测」'); return; }
  try {
    const j = await invoke('save_exe_setting', { path });
    if (j.ok) { closeSettings(); bootLog('已保存 WorkBuddy 路径，重新加载…', 'ok'); loadAll(); }
    else showSetErr(j.error || '保存失败');
  } catch (e) { showSetErr(String(e)); }
}
async function clearExeSetting() {
  try {
    const j = await invoke('save_exe_setting', { path: '' });
    if (j.ok) { closeSettings(); bootLog('已清除手动路径，恢复自动检测', 'ok'); loadAll(); }
    else showSetErr(j.error || '清除失败');
  } catch (e) { showSetErr(String(e)); }
}

// ===== 登录态路径诊断（v0.6.16，issue #3）=====
// 「切换报成功但账号没变」的两个根因都体现在这里：
//   1) 写回的目标文件不是客户端真正在读的那个（多份 workbuddy-desktop*.info）
//   2) 登录态是 $wbEncrypted 加密落盘，而 Hub 无法取得 at-rest 密钥
async function loadAuthPathReport() {
  const el = $('set-auth');
  el.textContent = '检测中…';
  try {
    const r = await invoke('get_auth_path_report');
    const fmtTs = ms => {
      if (!ms) return '—';
      const d = new Date(Number(ms)), p = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    };
    const rows = (r.candidates || []).map(c => {
      const pick = r.active === c.path;
      const mark = pick ? '<b style="color:#7bc47f;">▶ 命中</b>' : '&nbsp;&nbsp;&nbsp;';
      const badges = [
        c.exact_name ? '精确名' : '备份/其他',
        c.has_token ? '含token' : '<span style="color:var(--red);">无token</span>',
        fmtTs(c.mtime_ms),
        (c.size / 1024).toFixed(1) + 'KB',
      ].join(' · ');
      return `${mark} <code>${escapeHtml(c.path)}</code><br>&nbsp;&nbsp;&nbsp;&nbsp;<span style="opacity:.75;">${badges}</span>`;
    }).join('<br>');
    const sealLine = r.seal_ready
      ? '<span style="color:#7bc47f;">✓ 可加密回写</span>（敏感字段会封成 $wbEncrypted 再落盘）'
      : '<span style="color:var(--red);">✗ 无 at-rest 密钥</span>（加密登录态下无法安全回写，切换会被阻止）';
    el.innerHTML = `<div style="margin-bottom:6px;">当前活跃登录态：<code>${escapeHtml(r.active || '未找到')}</code></div>`
      + `<div style="margin-bottom:6px;">回写能力：${sealLine}</div>`
      + `<div style="opacity:.8;">平台 ${escapeHtml(r.platform || '')} · 候选 ${(r.candidates || []).length} 个</div><hr style="border:0;border-top:1px solid var(--line);margin:7px 0;">`
      + rows;
  } catch (e) {
    el.textContent = '检测失败：' + e;
  }
}

function refreshAll() { loadAll(); loadBuddy(); }

// ===== 用量与对话历史面板 =====
async function uhCurrentUid() {
  try { const r = await invoke('list_accounts'); return (r && r.current_uid) ? r.current_uid : ''; }
  catch { return ''; }
}
function uhFmtTs(ms) {
  if (!ms || ms <= 0) return '—';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return String(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function uhFmtNum(n) {
  try { return Number(n).toLocaleString('en-US'); } catch { return String(n); }
}
async function uhRefresh(forceUid, silent) {
  let uid = forceUid || $('uh-uid').value.trim();
  if (!uid) uid = await uhCurrentUid();
  if (!uid) { if (!silent) toast('无法获取当前账号 UID', 'err'); return; }
  const limit = Math.max(1, Math.min(500, parseInt($('uh-limit').value || '50', 10) || 50));
  try {
    const r = await invoke('usage_summary', { uid, limit });
    const data = JSON.parse(r);
    const rows = data.conversations || [];
    const tb = $('uh-rows');
    tb.innerHTML = '';
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="5" style="padding:10px;color:var(--muted);">该账号暂无对话消耗记录</td></tr>';
    } else {
      for (const c of rows) {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid var(--line)';
        const title = (c.title || '(无标题)').replace(/[<>&]/g, '');
        tr.innerHTML = `<td style="padding:6px 8px;">${title}</td>`
          + `<td style="padding:6px 8px;color:var(--muted);">${c.model || '—'}</td>`
          + `<td style="padding:6px 8px;text-align:right;">${uhFmtNum(c.used || 0)}</td>`
          + `<td style="padding:6px 8px;text-align:right;">${(c.credits || 0).toFixed(2)}</td>`
          + `<td style="padding:6px 8px;color:var(--muted);">${uhFmtTs(c.last_activity_at)}</td>`;
        tb.appendChild(tr);
      }
    }
    $('uh-totals').textContent = `共 ${data.count} 条 · 总消耗 token ${uhFmtNum(data.total_used || 0)} · 总费用 ${(data.total_credits || 0).toFixed(2)} 积分 · 账号 ${uid}`;
  } catch (e) { if (!silent) toast('刷新用量失败: ' + e, 'err'); }
}
async function uhExportJson() {
  let uid = $('uh-uid').value.trim();
  if (!uid) uid = await uhCurrentUid();
  if (!uid) { toast('无法获取当前账号 UID', 'err'); return; }
  try {
    const r = await invoke('export_conversation_history', { uid, include_deleted: false, with_usage: true });
    const blob = new Blob([r], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'conversation_history_' + uid + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('已导出对话历史（JSON 已下载，含消耗）', 'ok');
  } catch (e) { toast('导出失败: ' + e, 'err'); }
}
async function uhExportCsv() {
  let uid = $('uh-uid').value.trim();
  if (!uid) uid = await uhCurrentUid();
  if (!uid) { toast('无法获取当前账号 UID', 'err'); return; }
  try {
    const r = await invoke('export_conversation_history', { uid, include_deleted: false, with_usage: true });
    const data = JSON.parse(r);
    const rows = data.conversations || [];
    const head = ['id', 'title', 'model', 'status', 'used', 'size', 'credits', 'created_at', 'updated_at', 'last_activity_at', 'deleted_at'];
    const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = [head.join(',')];
    for (const c of rows) lines.push(head.map(k => esc(c[k])).join(','));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'conversation_history_' + uid + '.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('已导出对话历史（CSV 已下载）', 'ok');
  } catch (e) { toast('导出 CSV 失败: ' + e, 'err'); }
}

// ==== 启动时序优化 ====
// 问题：webview 首次初始化时 invoke 可能偶发失败 / 后端刚就绪，导致
// 本地信息、网络部分（额度/签到/记忆）、宠物面板不自动显示，要点「刷新全部」或再点宠物才出来。
// 方案：分阶段自动加载 + 失败自动重试，保证用户打开即见全部数据，无需手动操作。
function bootBootstrap() {
  // 初始化右上角消息徽标
  try { NotifyCenter.updateBadge(); } catch (e) {}
  // 真正判断 Tauri IPC 是否就绪：window.__TAURI__.core.invoke 必须存在
  function ready() {
    try { return !!(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function'); }
    catch { return false; }
  }
  async function tryLoadAll(retries = 0) {
    if (!ready()) {
      bootLog('等待 Tauri IPC 注入… (' + retries + ')');
      if (retries < 40) { setTimeout(() => tryLoadAll(retries + 1), 250); return; }
      bootLog('Tauri IPC 未注入，停止自动加载', 'err');
      return;
    }
    bootLog('Tauri IPC 已就绪，开始加载…', 'ok');
    try {
      await loadAll();
      bootLog('启动加载完成', 'ok');
      // 诊断条常驻会遮挡 UI，加载成功后 4 秒自动隐藏（失败时保留便于排查）
      setTimeout(() => { const el = $('boot-log'); if (el) el.classList.remove('show'); }, 4000);
    } catch (e) {
      bootLog('启动加载失败，5秒后重试：' + e.message, 'err');
      if (retries < 8) setTimeout(() => tryLoadAll(retries + 1), 5000);
    }
  }
  async function tryBuddy(retries = 0) {
    if (!ready()) { if (retries < 40) setTimeout(() => tryBuddy(retries + 1), 250); return; }
    try {
      const ok = await loadBuddy();
      if (!ok && retries < 6) setTimeout(() => tryBuddy(retries + 1), 2000);
      else if (ok) bootLog('宠物面板加载完成', 'ok');
    } catch (e) {
      if (retries < 6) setTimeout(() => tryBuddy(retries + 1), 2000);
    }
  }
  tryLoadAll();
  setTimeout(() => tryBuddy(), 800);
  setTimeout(() => {
    if (ready()) startBuddyPoll(); // 自动轮询 + 到达自动领奖
  }, 3000);
}
bootLog('脚本末尾：准备调用 bootBootstrap');
bootBootstrap();
bootLog('脚本末尾：bootBootstrap 已调用');

// ===== 冒烟测试钩子（v0.6.38）：无头 Chrome 断言用，不改变运行行为 =====
window.__smoke = {
  fns: ['showTab','renderAccount','renderJwt','renderEnv','renderQuota','renderQuotaAll',
        'renderCheckinAll','renderCheckinMonth','loadBuddy','loadGrowthTasks','loadMemoryAll',
        'loadPreflight','doCheckinAll','buildDailyReport','switchTo','renderToolsPanel',
        'recordTrend','renderTrend','showAccountList','repairSpaces','copyGatewayUrl'],
  has: (n) => typeof window[n] === 'function',
  tabs: ['account','checkin','quota','health','pet','memory','tools'],
};

// ===== 顶栏功能 tab（v0.6.28）：替代上下滚动找功能 =====
// 点击只显示对应分组的区块。折叠状态被尊重：tab 切换不会展开被折叠的区块。
function guessTab(text) {
  const t = (text || '').replace(/[\s🌐🩺🐾🎁·]/g, '');
  if (t.includes('账户信息')) return 'account';
  if (t.includes('签到')) return 'checkin';
  if (t.includes('额度')) return 'quota';
  if (t.includes('登录态健康')) return 'health';
  if (t.includes('宠物') || t.includes('盲盒') || t.includes('成长任务')) return 'pet';
  if (t.includes('工具') || t.includes('自动化')) return 'tools';
  if (t.includes('记忆')) return 'memory';
  if (t.includes('API') || t.includes('用量')) return 'tools';
  if (t.includes('工具') || t.includes('自动化')) return 'tools';
  return 'account';
}
// tab 懒加载（v0.6.31）：这三个 tab 的数据原本只在点按钮时才拉，
// 用户切过去看到的是空表，误以为"没数据/坏了"。改成首次进入自动加载。
const __tabLoaded = {};
const TAB_LOADERS = {
  quota: () => loadQuotaAll(),
  health: () => loadPreflight(),
  memory: () => loadMemoryAll(),
  pet: () => loadBuddy(),
  tools: () => { try { loadModels(); } catch (e) {} },
};
function showTab(tab) {
  document.querySelectorAll('.section-title').forEach(t => {
    if (!t.dataset.tab) t.dataset.tab = guessTab(t.textContent);
    // 嵌套在 panel 里的子标题（可选地点/操作日志）随父区块显隐，不单独处理
    if (!t.parentElement || t.parentElement.classList.contains('panel')) return;
    const show = t.dataset.tab === tab;
    // v0.6.32：主动进入某个 tab 时，自动展开其下被折叠的区块——
    // 否则「额度」「记忆」「工具」等 tab 只剩一个标题，整片区域是黑的（用户实录）。
    if (show && t.classList.contains('collapsed')) t.classList.remove('collapsed');
    t.style.display = show ? '' : 'none';
    const folded = t.classList.contains('foldable') && t.classList.contains('collapsed');
    let el = t.nextElementSibling;
    while (el && !(el.classList && el.classList.contains('section-title'))) {
      el.style.display = (!show || folded) ? 'none' : '';
      el = el.nextElementSibling;
    }
  });
  // 顶部概览卡（权益/登录态剩余）归「账户」tab：其他 tab 下不占首屏
  const ov = document.getElementById('overview');
  if (ov) ov.style.display = tab === 'account' ? '' : 'none';
  document.querySelectorAll('.tabs-bar .tab-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === tab));
  window.scrollTo(0, 0);
  // 首次进入该 tab → 自动拉一次数据（延后 60ms 让显隐先完成，避免在隐藏容器里渲染）
  if (!__tabLoaded[tab]) {
    __tabLoaded[tab] = 1;
    const fn = TAB_LOADERS[tab];
    if (fn) setTimeout(() => { try { fn(); } catch (e) { console.warn('tab load', tab, e); } }, 60);
  }
}

bootLog('脚本末尾：bootBootstrap 已调用');

showTab('account');
if (toolsCfg().autoRefresh) { arTimer = setInterval(() => { runAutoRefresh(true); }, 30 * 60 * 1000); }
// ===== B 方案：低频区块默认折叠（v0.6.27）=====
// 首屏只保留核心（账户信息 / 签到 / 额度趋势 / 登录态健康），
// 批量与长尾功能（全部账号*、宠物、AI 记忆、API、用量）默认收起，点击标题展开。
// 不改任何渲染逻辑：面板照常填充，仅切换 display，展开后数据即刻可见。
(function setupFoldableSections() {
  const DEFAULT_FOLD = ['全部账号签到', '全部账号额度', '全部账号宠物', '宠物能量',
    'AI 记忆', 'API 管理', '用量与对话历史'];
  document.querySelectorAll('.section-title').forEach(t => {
    const txt = t.textContent || '';
    if (!DEFAULT_FOLD.some(k => txt.includes(k))) return;
    // 收集该标题到下一个 section-title 之间的所有元素（panel / grid / 操作栏都算）——
    // 不同区块的紧邻结构不一样：有的直接跟 .panel，有的裹在 .grid 里，有的是匿名 div，
    // 只认 .panel 会漏掉大半区块（实测 7 个只折了 2 个）。
    let el = t.nextElementSibling; const group = [];
    while (el && !(el.classList && el.classList.contains('section-title'))) {
      group.push(el);
      el = el.nextElementSibling;
    }
    if (!group.length) return;
    t.classList.add('foldable');
    t.addEventListener('click', () => {
      t.classList.toggle('collapsed');
      group.forEach(g => g.style.display = t.classList.contains('collapsed') ? 'none' : '');
    });
    // 默认收起
    t.classList.add('collapsed');
    group.forEach(g => g.style.display = 'none');
  });
})();

// 登录态形态定时兜底（v0.6.25）
// ensure_snapshot 只在启动时调用一次；如果用户在客户端里登录了另一个身份
// （典型：个人版 → 企业版），之后又切换走，那份登录态就从没被保存过，等于白登录一场。
// 这里每 30 秒轻量检查一次：只有「当前账号键还没有快照」时才会真正写盘，幂等且开销极小。
setInterval(() => {
  // v0.6.27：切换进行中（WB 已被杀、auth 半写）暂停轮询，避免把中间态存成快照
  if (switchingUid) return;
  ensureSnapshot();
}, 30000);

function esc(s){ const d=document.createElement('div'); d.textContent=String(s==null?'':s); return d.innerHTML; }
