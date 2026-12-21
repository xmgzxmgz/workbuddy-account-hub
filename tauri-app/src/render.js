// render.js — 渲染与交互（v0.6.38 由 main.js 拆出）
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
    // v0.7.2：type 强制化——真实数据里 44% 通知无 type（图标全问号）。
    // 缺省按内容推断：含 ✗/失败/失效/错误 → err；✓/成功 → ok；其余 info。
    msg = String(msg);
    if (!type) {
      if (/✗|失败|失效|错误|拒绝|损坏|警告|⚠/.test(msg)) type = 'err';
      else if (/✓|成功|完成|已恢复|已修复/.test(msg)) type = 'ok';
      else type = 'info';
    }
    const arr = this.list();
    arr.unshift({ t: Date.now(), msg, type });
    this.save(arr);
    this.render();
    if (type === 'err') { this.pinIssue(msg); this.saveErr(arr.filter(x => x.type === 'err')); }
  },
  // v0.7.4：err 独立持久通道（50 条上限）——不被"正在切换…"这类瞬时 info 挤出。
  // 上轮锐评实锤：100 条混池里 err 45 条，一条"成功 1"能顶掉一条"RT 已失效"。
  errKey: 'acc_hub_errors_v1',
  errList() { try { return JSON.parse(localStorage.getItem(this.errKey)) || []; } catch { return []; } },
  saveErr(arr) { try { localStorage.setItem(this.errKey, JSON.stringify(arr.slice(0, 50))); } catch {} },
  // ---- 待处理清单（v0.7.2）：错误通知不再一闪而过，钉住直到用户处理 ----
  issuesKey: 'acc_hub_issues_v1',
  issues() { try { return JSON.parse(localStorage.getItem(this.issuesKey)) || []; } catch { return []; } },
  saveIssues(a) { try { localStorage.setItem(this.issuesKey, JSON.stringify(a.slice(0, 50))); } catch {} this.renderIssues(); },
  // 以消息里的账号指纹（uid 前 8 位或昵称）做去重键
  pinIssue(msg) {
    const m = String(msg).match(/([0-9a-f]{8}-[0-9a-f]{4}|[0-9a-f]{8})/) || String(msg).match(/([一-龥·]{2,6}):/);
    const key = m ? m[1] : String(msg).slice(0, 40);
    const arr = this.issues().filter(x => x.key !== key);
    arr.unshift({ t: Date.now(), key, msg: String(msg).slice(0, 160), resolved: false });
    this.saveIssues(arr);
  },
  resolveIssue(key) {
    this.saveIssues(this.issues().map(x => x.key === key ? { ...x, resolved: true } : x));
    this.renderIssues();
  },
  toggleErrFilter() {
    const el = $('notify-only-err');
    if (el) el.classList.toggle('active');
    this.render();
  },
  renderIssues() {
    const box = $('issues-list'); if (!box) return;
    const arr = this.issues().filter(x => !x.resolved);
    if (!arr.length) { box.innerHTML = '<div class="empty">✓ 无待处理问题</div>'; return; }
    box.innerHTML = '<div class="empty" style="color:var(--amber)">⚠ ' + arr.length + ' 个待处理</div>' +
      arr.map(x => `<div style="display:flex;gap:6px;align-items:center;font-size:11px;padding:4px 6px;border-bottom:1px solid var(--line);">
        <span style="flex:1;color:var(--red)">✗ ${escapeHtml(x.msg.slice(0, 80))}</span>
        <button class="mini" onclick="NotifyCenter.resolveIssue('${x.key.replace(/'/g, '')}')">已处理</button>
      </div>`).join('');
    // v0.7.5 修：移除 this.updateBadge()（updateBadge↔renderIssues 互递归致爆栈）
  },
  clear() {
    this.save([]);
    this.render();
  },
  updateBadge() {
    // v0.7.5 修：此处原调 renderIssues()，而 renderIssues 末尾又调 updateBadge()
    // → 无限互递归（Maximum call stack size exceeded），push 一次就爆栈。
    // 改为单向：updateBadge → renderIssues，renderIssues 不再回调。
    const n = this.list().length;
    const b = $('notify-badge');
    if (b) { b.textContent = n > 99 ? '99+' : String(n); b.style.display = n ? 'flex' : 'none'; }
  },
  render() {
    const list = $('notify-list'); if (!list) return;
    const arr = this.list();
    const errs = this.errList();
    const onlyErr = $('notify-only-err')?.classList.contains('active');
    const view = onlyErr ? errs : arr;
    const head = errs.length
      ? `<div style="padding:6px 10px;font-size:11px;border-bottom:1px solid var(--line);display:flex;gap:8px;">
           <span id="notify-only-err" class="${onlyErr ? 'active' : ''}" style="cursor:pointer;color:${onlyErr ? 'var(--amber)' : 'var(--muted)'}" onclick="NotifyCenter.toggleErrFilter()">⚠ 仅看错误（${errs.length}）</span>
         </div>` : '';
    list.innerHTML = head + (view.length ? '' : '<div class="notify-empty">暂无消息</div>') + view.map((it, i) => {
      const time = new Date(it.t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const cls = 'notify-item' + (it.type === 'err' ? ' err' : it.type === 'ok' ? ' ok' : '');
      return `<div class="${cls}" onclick="showNotifyDetail(${i})"><div class="t">${time}</div><div class="m">${escapeHtml(it.msg)}</div></div>`;
    }).join('');
  }
};
// v0.7.4：消息中心"仅看错误"过滤
function toggleNotifyErrFilter() { /* 由 NotifyCenter.toggleErrFilter 调 */ }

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
        // v0.7.2：企业账号趋势喂 credit（官方三接口 grandRemain 恒 0，喂它画出来是 0 点死线）
        const uid = (window.__login || {}).uid;
        if (uid) recordTrend(uid, d.credit);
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

// ===== 账号切换 =====
// 切换中的账号，防止重复点击（切换较慢，重复点会叠加 IPC）
let switchingUid = null;
// ===== 5.12+ 写回确认的「记住选择」====
// 上游每次切换都弹 UNVERIFIED_WRITE 确认。这里按客户端系列（major.minor，如 5.13）记住
// 用户点过「仍要切换」——同一系列内不再询问；跨系列（5.13 → 5.14）重新确认一次。
// 记忆只在前端 localStorage，清掉站点数据即恢复每次询问。
const UNVERIFIED_ACK_KEY = 'wb_hub_unverified_write_ack';
function unverifiedAckFamily(ver) {
  const p = String(ver || '').split('.');
  return p.length >= 2 ? p[0] + '.' + p[1] : String(ver || '');
}
function unverifiedAcked(ver) {
  try { return !!((JSON.parse(localStorage.getItem(UNVERIFIED_ACK_KEY)) || {})[unverifiedAckFamily(ver)]); } catch { return false; }
}
function rememberUnverifiedAck(ver) {
  try {
    const m = JSON.parse(localStorage.getItem(UNVERIFIED_ACK_KEY)) || {};
    m[unverifiedAckFamily(ver)] = new Date().toISOString();
    localStorage.setItem(UNVERIFIED_ACK_KEY, JSON.stringify(m));
  } catch {}
}
// 先按「不允许未验证写回」调用；后端在动任何东西之前就会抛 UNVERIFIED_WRITE（switch_account_full
// 的安全阀第二层，位于 guard_target / quit_workbuddy 之前），这次失败没有副作用。
// 已确认过的系列直接带 allow 重试；没确认过的原样抛出，交给调用处弹框。
async function invokeSwitch(uid, migrate) {
  try {
    return await invoke('switch_account', { uid, allowUnverifiedWrite: false, migrateSessions: migrate });
  } catch (e) {
    const msg = String(e);
    if (!msg.startsWith('UNVERIFIED_WRITE:') || !unverifiedAcked(msg.split(':')[1].split('|')[0])) throw e;
    return await invoke('switch_account', { uid, allowUnverifiedWrite: true, migrateSessions: migrate });
  }
}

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
    // v0.7.17 修：`migrate` 必须声明在 try **外面**。
    // v0.7.5 把它写成 try 块内的 `const`，而下面 `UNVERIFIED_WRITE` 的重试在 `catch`
    // 里引用它 —— 块级作用域不可跨块，于是 catch 一进来就抛
    // `ReferenceError: migrate is not defined`，重试的那次 invoke 根本没发出。
    // 触发条件恰好是「5.12+ 双层架构（必走 UNVERIFIED_WRITE 确认）」，
    // 所以旧客户端测不出来、5.12+ 上切换 100% 失败。
    const migrate = !!toolsCfg().migrateSessions;
    try {
      // v0.7.5 修：此前漏传 migrateSessions → 后端 unwrap_or(false) 恒为 false，
      // v0.7.1 的"会话跟随默认开启"实际从未生效（用户报"会话不跟着走"）。
      r = await invokeSwitch(uid, migrate);
    } catch (e) {
      const msg = String(e);
      // v0.7.6：切换前体检（借鉴 Manager 的 account_risk_events 熔断设计）
      // TARGET_REVOKED / TARGET_PAUSED / TARGET_NO_LOGIN —— 明确拒绝，不写回死 token
      // v0.7.21：新增 TARGET_PROBE_FAILED —— 体检探测失败（WAF 403 / 429 / 网络异常）也拒绝切换。
      // 此前这类状态直接放行，切到 RT 已吊销的号 → 客户端 401 → 强制登出 → 对话全消失。
      if (msg.startsWith('TARGET_REVOKED:') || msg.startsWith('TARGET_PAUSED:') || msg.startsWith('TARGET_NO_LOGIN:') || msg.startsWith('TARGET_PROBE_FAILED:')) {
        const detail = msg.split('|').slice(1).join('|');
        const kind = msg.split(':')[0];
        const titleMap = {
          TARGET_REVOKED: '目标账号登录态已失效 — 已拒绝切换',
          TARGET_PAUSED: '目标账号已熔断 — 已拒绝切换',
          TARGET_NO_LOGIN: '目标账号无登录态快照 — 已拒绝切换',
          TARGET_PROBE_FAILED: '无法确认目标账号登录态 — 已拒绝盲切',
        };
        switchingUid = null;
        try { showAccountList(accountsCache, (window.__login || {}).uid); } catch (e2) {}
        await confirmModal(detail, titleMap[kind] || '已拒绝切换', '我知道了');
        NotifyCenter.push('已阻止一次会掉登录态的切换：' + shortUid(uid) + ' 登录态无效', 'err');
        return;
      }
      // 5.12+ 双层架构：auth.info 写回路径未经验证 → 弹确认框，用户接受才带 allow 重试
      if (msg.startsWith('UNVERIFIED_WRITE:')) {
        const ver = msg.split(':')[1].split('|')[0];
        const detail = msg.split('|').slice(1).join('|');
        const ok = await confirmModal(detail, `5.12+ 写回未验证（${ver}）——确认切换？`, `仍要切换（${unverifiedAckFamily(ver)}.x 系列不再提示）`);
        if (!ok) { switchingUid = null; try { showAccountList(accountsCache, (window.__login || {}).uid); } catch (e2) {} return; }
        rememberUnverifiedAck(ver);
        r = await invoke('switch_account', { uid, allowUnverifiedWrite: true, migrateSessions: migrate });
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
    const msg = String(e);
    // v0.7.9：客户端没退干净是最常见的瞬时失败（退出要几秒）。
    // 自动等 3 秒重试一次，仍失败才报错——避免用户手动关客户端再点。
    if (/未能完全退出|not.*exit|still running/i.test(msg) && !window.__switchRetried) {
      window.__switchRetried = true;
      toast('WorkBuddy 尚未退出，3 秒后自动重试…');
      try {
        await new Promise(r => setTimeout(r, 3000));
        const retry = await invokeSwitch(uid, !!toolsCfg().migrateSessions);
        window.__switchRetried = false;
        if (retry) {
          toast('已切换到 ' + shortUid(retry.uid) + ' ✅（自动重试成功）', 'ok');
          NotifyCenter.push('切换 ' + shortUid(uid) + ' 首次失败（客户端未退净），自动重试成功', 'ok');
          refreshAccounts(); setTimeout(() => loadAll(), 1500);
          return;
        }
      } catch (e2) { window.__switchRetried = false; toast('重试仍失败: ' + e2, 'err'); return; }
    }
    toast('切换失败: ' + e, 'err');
  } finally {
    switchingUid = null;
    window.__switchRetried = false;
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
    // v0.7.2：健康点；v0.7.6：优先用状态机（含熔断/待复核），其次预检缓存
    const sk = a.key || a.uid;
    const st = (window.__accStates || {})[sk];
    const pfState = st ? st.state : (window.__pfMap || {})[(a.uid || '')];
    const stateLabel = { ok: '正常', expiring: '将过期', revoked: '已被服务端吊销', expired: '已本地过期', no_login: '无登录态' };
    let dotTitle = '';
    if (st) {
      dotTitle = '登录态：' + (stateLabel[st.state] || st.state);
      if (st.failures) dotTitle += `（连续失败 ${st.failures} 次）`;
      if (st.pause_until && st.pause_until > Date.now()) {
        dotTitle += ` · 熔断中 ${Math.ceil((st.pause_until - Date.now()) / 60000)} 分钟`;
      }
    } else if (pfState) {
      dotTitle = '登录态：' + (stateLabel[pfState] || pfState);
    }
    const paused = st && st.pause_until && st.pause_until > Date.now();
    const healthDot = pfState
      ? `<span class="hdot h-${paused ? 'revoked' : pfState}" title="${escapeHtml(dotTitle)}"></span>`
      : '';
    div.innerHTML = `
      <div class="dot">${initial}${healthDot}</div>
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
const __tabLoaded = {};   // tab → { t: 上次加载时间 }（v0.7.3 加 5min TTL）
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
  // v0.7.3：加 5 分钟 TTL——此前 __tabLoaded 会话级永久缓存，切回去永远旧数据。
  // TTL 过期或首次进入都自动重拉；数据新鲜期切 tab 不重复请求。
  const now = Date.now();
  const st = __tabLoaded[tab];
  const stale = !st || (now - st.t) > 5 * 60 * 1000;
  if (stale) {
    __tabLoaded[tab] = { t: now };
    const fn = TAB_LOADERS[tab];
    if (fn) setTimeout(() => { try { fn(); } catch (e) { console.warn('tab load', tab, e); } }, 60);
  }
}

bootLog('脚本末尾：bootBootstrap 已调用');

showTab('account');
// v0.7.3：自动续期守护已移 Rust 后台线程（autoRenew 开关），此处不再 setInterval。
// v0.7.4：旧配置迁移 + 启动时拉一次 quota_all（喂趋势点 + 立即有数据，不等用户点按钮）。
if (toolsCfg().autoRefresh !== undefined && toolsCfg().autoRenew === undefined) {
  saveToolsCfg({ autoRenew: !!toolsCfg().autoRefresh });   // 迁移旧开关
}
// v0.7.4：启动 10s 后自动拉一次批量额度——趋势点不再依赖用户手动点按钮（稀疏性根源）
setTimeout(() => { try { loadQuotaAll(true); } catch (e) {} }, 10000);
setTimeout(() => { try { loadAccountStates(); } catch (e) {} }, 3000);   // v0.7.6：侧栏拿真实登录态
setTimeout(() => { try { runContractCheck(); } catch (e) {} }, 12000);   // v0.7.8：官方结构变化早发现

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
