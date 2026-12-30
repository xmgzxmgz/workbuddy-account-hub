// core.js — 基础工具 / 消息中心 / 本地存储键（v0.6.38 由 main.js 拆出）
// ===== __HEADER__ =====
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
// v0.7.29：统一默认超时 8s→20s（Windows 多账号/慢盘下不少命令 8s 偏紧；get_all 单独 30s）
function invokeWithTimeout(cmd, args = {}, ms = 20000) {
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
    // v0.7.25：Windows 多账号 + 信封解密下 get_all 可达 5s+（#15），30s 从容且不冻 UI（已 async+offload）
    const j = await invokeWithTimeout('get_all', {}, 30000);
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
  const names = ['addModel','editModel','buildDailyReport','delModel','testModel','testCurrentForm','saveModel','closeModelModal','restartWB','loadAll','loadQuota','doCheckin','openReport','closeReport','copyReport','ensureSnapshot','backupAll','saveCurrentLogin','switchTo','openBackups','renderBackups','openBackupDetail','closeBackups','closeBackupDetail','loadBuddy','buddyDepart','buddyClaim','buddyDepartAll','buddyClaimAll','buddyDepartFor','buddyClaimFor','refreshBuddyAll','doCheckinAll','loadQuotaAll','qaCheckinFor','toggleAllKeys','refreshAll','uhRefresh','uhExportJson','uhExportCsv','loadMemoryAll','qaToggleRank','exportQuotaMd','applyQuotaAllFilters','toggleStar','openTagInput','saveWebhook','testWebhook','toggleAutoRefresh','runAutoRefresh','doCopySessions','toggleGateway','copyGatewayUrl','loadGrowthTasks','claimGrowthTask','repairSpaces','toggleMigrateSessions'];
  for (const n of names) {
    try {
      const fn = eval(n);
      if (typeof fn === 'function') window[n] = fn;
    } catch (e) { console.warn('[expose] skip', n, e && e.message); }
  }
  window.snapshotCurrent = ensureSnapshot; // 兼容旧内联引用（函数已重构为 ensureSnapshot）
})();

// 一键「刷新全部」：本地信息 + 网络部分 + 宠物面板一次性全部刷新（含宠物，避免只点宠物按钮才出）