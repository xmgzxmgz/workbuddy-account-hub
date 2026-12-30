// api.js — 数据拉取与 invoke 封装（v0.6.38 由 main.js 拆出）
// ===== 宠物旅行（buddy travel） =====
let buddyLocations = [];       // 可选地点列表 [{location_id,name,hour,reward,desc}]
let buddyLog = [];             // 本次会话操作日志 [{t,msg,cls}]
let buddyTimer = null;         // 宠物轮询句柄（v0.7.3 改递归 setTimeout 支持退避）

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
  // v0.7.2 锐评修复：预检结果缓存为侧栏健康点数据源（ok=绿 / expiring=黄 / revoked·expired=红）
  window.__pfMap = window.__pfMap || {};
  (rows || []).forEach(r => { if (r.key || r.uid) window.__pfMap[(r.key || r.uid).split('@')[0]] = r.state; });
  try { renderAccountHealthDots(); } catch (e) {}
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
// v0.7.8：契约自检——官方改结构时启动即报警，而不是等切号掉登录
async function runContractCheck() {
  const r = await invoke('contract_check').catch(e => null);
  if (!r) return;
  window.__contract = r;
  // v0.7.8：结果常驻健康 tab（无问题也显示版本 + 官方新机制提示）
  const box = $('contract-box');
  if (box) {
    const notes = (r.notes || []).map(x => `<div style="color:var(--muted)">· ${escapeHtml(x)}</div>`).join('');
    const issues = (r.issues || []).map(x => `<div style="color:var(--red)">✗ ${escapeHtml(x)}</div>`).join('');
    box.innerHTML = `<div style="display:flex;gap:8px;align-items:center;margin-bottom:2px;">
        <span>客户端 ${escapeHtml(r.version || '?')}</span>
        <span style="color:${r.ok ? 'var(--green)' : 'var(--red)'}">${r.ok ? '✓ 结构契约正常' : '✗ 发现 ' + (r.issues||[]).length + ' 个问题'}</span>
      </div>${notes}${issues}`;
  }
  if (r.issues && r.issues.length) {
    NotifyCenter.push('⚠ Hub 契约自检发现 ' + r.issues.length + ' 个问题（官方客户端结构可能已变）：\n'
      + r.issues.slice(0, 3).map(x => '✗ ' + x).join('\n')
      + '\n详见 🩺 健康 tab', 'err');
  }
}

// v0.7.8：事件日志（结构化，可查"这账号一周失败几次"）
async function loadEvents() {
  const box = $('events-list'); if (!box) return;
  const r = await invoke('read_events', { limit: 60 }).catch(e => ({ error: String(e) }));
  const evs = (r && r.events) || [];
  if (!evs.length) { box.innerHTML = '<div class="empty">暂无事件</div>'; return; }
  const f = t => new Date(t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  box.innerHTML = evs.map(e => {
    const color = e.ok ? 'var(--green)' : 'var(--red)';
    const mark = e.ok ? '✓' : '✗';
    return `<div style="display:flex;gap:6px;padding:2px 0;border-bottom:1px solid var(--line);">
      <span style="color:var(--muted);flex-shrink:0">${f(e.ts)}</span>
      <span style="color:${color};flex-shrink:0">${mark}</span>
      <span style="flex-shrink:0">${escapeHtml(e.op)}</span>
      <span style="color:var(--muted);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(String(e.key||'').slice(0,12))}${e.http ? ' HTTP' + e.http : ''}${e.ms ? ' · ' + e.ms + 'ms' : ''}${e.err ? ' · ' + escapeHtml(e.err.slice(0,30)) : ''}</span>
    </div>`;
  }).join('');
}

// v0.7.7：手动瘦身（裁 db 日志表 + 删超 5 份的历史备份）
async function slimBackups() {
  toast('正在瘦身备份…');
  const r = await invoke('slim_backups').catch(e => ({ ok: false, error: String(e) }));
  if (!r || r.ok === false) { toast('瘦身失败: ' + ((r && r.error) || '未知'), 'err'); return; }
  const mb = n => (n / 1048576).toFixed(1) + 'MB';
  const msg = `瘦身完成：处理 ${r.files} 份，${mb(r.before)} → ${mb(r.after)}（省 ${mb(r.before - r.after)}）`;
  toast(msg, 'ok');
  NotifyCenter.push(msg, 'ok');
  const el = $('bk-size'); if (el) el.textContent = mb(r.after);
  loadBackups().catch(() => {});
}

// v0.7.6：加载账号状态机（Rust 侧 account_state.json），供侧栏健康点使用
async function loadAccountStates() {
  try {
    const r = await invoke('account_states');
    if (r && typeof r === 'object') {
      window.__accStates = r;
      try { showAccountList(accountsCache, (window.__login || {}).uid); } catch (e) {}
    }
  } catch (e) { /* 老版本后端无此命令 */ }
}

async function loadPreflight() {
  toast('正在预检全部账号登录态…');
  const j = await invoke('preflight_accounts').catch(e => ({ ok: false, error: String(e) }));
  if (!j || !j.ok) { toast('预检失败: ' + ((j && j.error) || '未知错误')); return; }
  pfRender(j.accounts || []);
  loadAccountStates();   // v0.7.6：预检结果已落盘，重新读状态机刷侧栏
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
// migrateSessions 默认 true（v0.7.1 应用户要求回归旧默认：切换时会话跟随搬移）。
// 注意这是有意选择——官方语义更安全（v0.7.0 评注），但该用户的多账号用法
// 就建立在"切到 B 账号用 A 的对话"上，关闭等于砍核心用法。
function toolsCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(TOOLS_KEY)) || {};
    if (typeof c.migrateSessions !== 'boolean') c.migrateSessions = true;  // 默认开
    return c;
  } catch (e) { return { migrateSessions: true }; }
}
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
// v0.7.3：守护移到 Rust 后台线程（JS setInterval 在 WebView 最小化时会被节流，是假守护）。
// 前端开关只写 tools.json（Rust 线程每 30 分钟读它决定是否扫描）+ 立即跑一次给反馈。
function toggleAutoRefresh() {
  const c = toolsCfg();
  const on = !c.autoRenew;
  saveToolsCfg({ autoRenew: on });
  syncToolsJson();   // 写 vault/tools.json 给 Rust 守护线程读
  if (on) {
    NotifyCenter.push('自动续期守护已开启（后台线程，Hub 关窗不中断）：每 30 分钟扫描，仅续期「非当前登录」且 7 天内到期的账号——这是非当前号的唯一刷新源（青龙签到已隔离不刷新，客户端只刷当前号）；同号客户端在线时勿手动续期', 'ok');
    runAutoRefresh(true);   // 立即扫一次给即时反馈
  } else {
    NotifyCenter.push('自动续期守护已关闭', 'info');
  }
  renderToolsPanel();
  renderMigrateBtn();
}

// 把前端 tools 配置同步到 vault/tools.json（Rust 侧读取的唯一通道）
async function syncToolsJson() {
  try {
    await invoke('write_tools_json', { cfg: JSON.stringify(toolsCfg()) });
  } catch (e) { /* 旧版本后端无此命令，忽略 */ }
}
// 启动时同步一次（保证 Rust 侧拿到最新开关状态）
if (typeof bootLog === 'function') bootLog('启动：tools.json 同步已排程');
setTimeout(() => { try { syncToolsJson(); } catch (e) {} }, 2500);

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
async function loadQuotaAll(silent) {
  try {
    const r = await invoke('quota_all').catch(e => ({ error: String(e) }));
    if (r && r.error) { if (!silent) toast('查询全部额度失败: ' + r.error); return; }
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
    // v0.7.2：企业账号（key 含 @）官方三接口 grandRemain 恒 0（真实数据：12 个 0 点死线），
    // 跳过——企业账号趋势由 loadProfileExtras 的 enterprise_usage.credit 喂。
    for (const r of results) {
      if (r.key && r.key.includes('@')) continue;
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
    if (r.credit != null) return `<tr><td>${nameCell}</td><td colspan="6">企业信用：${escapeHtml(r.credit)}</td></tr>`;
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

// 自动轮询（v0.7.3 退避改造）：旅行中 20s，空闲/未知 5 分钟。
// 此前固定 20s——宠物不旅行也照打，8 小时 = 1440 次无意义请求。
let buddyPollInterval = 20000;
function startBuddyPoll() {
  if (buddyTimer) { clearTimeout(buddyTimer); clearInterval(buddyTimer); }
  const tick = async () => {
    try {
      const r = await invoke('buddy_status');
      if (r && r.error) { scheduleNext(5 * 60 * 1000); return; }
      if (r && r.status === 200) {
        const b = parseBody(r.body);
        const d = buddyData(b);
        if (d && d.state === 'arrived') {
          buddyLogAdd('检测到宠物已到达，自动领取奖励…', 'ok');
          await buddyClaim();
          scheduleNext(20000);
        } else if (d && d.state === 'traveling') {
          scheduleNext(20000);   // 旅行中：20s 密切跟踪
        } else {
          scheduleNext(5 * 60 * 1000);   // 空闲/未知：5 分钟
        }
      } else {
        scheduleNext(5 * 60 * 1000);
      }
    } catch (e) { scheduleNext(5 * 60 * 1000); }
  };
  const scheduleNext = (ms) => {
    buddyPollInterval = ms;
    buddyTimer = setTimeout(() => { tick(); }, ms);
  };
  buddyTimer = null;
  tick();
}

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
async function loadDiagnosticBundle() {
  const el = $('set-diag');
  el.textContent = '生成中…';
  try {
    const t = await invoke('diagnostic_bundle');
    window.__diagText = t;
    el.innerHTML = '<pre style="white-space:pre-wrap;word-break:break-all;max-height:260px;overflow:auto;margin:0;">'
      + escapeHtml(t) + '</pre>'
      + '<button class="btn sm" style="margin-top:6px;" onclick="copyDiagnosticBundle()">复制诊断包</button>';
  } catch (e) { el.textContent = '生成失败：' + e; }
}
function copyDiagnosticBundle() {
  try { navigator.clipboard.writeText(window.__diagText || ''); toast('诊断包已复制到剪贴板'); }
  catch (e) { toast('复制失败: ' + e, 'err'); }
}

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

// ===== v0.8.0：待办条 / 维护与工具（对标 workbuddy-shift 等社区能力）=====
async function renderTodoBar() {
  const el = $('todo-bar'); if (!el) return;
  try {
    const r = await invoke('todo_list');
    const items = (r && r.items) || [];
    el.innerHTML = items.slice(0, 4).map(it => {
      const c = it.severity === 'err' ? 'var(--red)' : (it.severity === 'warn' ? 'var(--amber)' : 'var(--muted)');
      return `<div style="font-size:11px;padding:3px 6px;margin-bottom:3px;border-left:2px solid ${c};opacity:.92;" title="${escapeHtml(it.hint || '')}">${escapeHtml(it.title)}</div>`;
    }).join('') + (items.length > 4 ? `<div style="font-size:11px;opacity:.65;">…另有 ${items.length - 4} 项</div>` : '');
  } catch (e) {}
}
async function prepLoginPage() {
  if (!confirm('会先备份当前登录态，再清掉本地登录态并重启客户端显示登录页（不吊销服务端会话）。继续？')) return;
  const r = await invoke('prepare_login_page').catch(e => ({ ok: false, error: String(e) }));
  NotifyCenter.push(r && r.ok ? (r.message || '已重开登录页') : ('失败: ' + ((r && r.error) || '未知')), r && r.ok ? 'ok' : 'err');
}
async function exportVaultUI() {
  const pass = prompt('设置导出加密口令（至少 4 位）：'); if (!pass) return;
  const r = await invoke('export_vault', { pass }).catch(e => ({ ok: false, error: String(e) }));
  if (r && r.ok) {
    try { await navigator.clipboard.writeText(r.blob); NotifyCenter.push('账号库已导出并复制到剪贴板（口令加密）', 'ok'); }
    catch (e) { const out = $('maint-out'); if (out) out.textContent = r.blob; NotifyCenter.push('已导出（剪贴板不可用，内容见设置页）', 'info'); }
  } else NotifyCenter.push('导出失败: ' + ((r && r.error) || '未知'), 'err');
}
async function importVaultUI() {
  const blob = prompt('粘贴导出的账号库 JSON：'); if (!blob) return;
  const pass = prompt('输入导出时的口令：'); if (!pass) return;
  const r = await invoke('import_vault', { pass, blob }).catch(e => ({ ok: false, error: String(e) }));
  NotifyCenter.push(r && r.ok ? `导入完成：新增 ${r.imported} 个账号，跳过 ${r.skipped} 个（已存在不覆盖）` : ('导入失败: ' + ((r && r.error) || '未知')), r && r.ok ? 'ok' : 'err');
  if (r && r.ok) { try { loadAll(); } catch (e) {} }
}
async function showStorageReport() {
  const r = await invoke('storage_report').catch(e => null);
  const out = $('maint-out'); if (!out || !r) return;
  const mb = b => (b / 1048576).toFixed(1) + ' MB';
  out.innerHTML = `快照 ${mb(r.vaultBytes)} · 历史 ${mb(r.historyBytes)} · 回收站 ${mb(r.trashBytes)}（${r.trashCount} 项）· 会话库 ${mb(r.workbuddyDbBytes)} · 合计 ${mb(r.totalBytes)} `
    + '<button class="mini secondary" onclick="purgeTrashUI()">清空回收站</button>';
}
async function purgeTrashUI() {
  if (!confirm('彻底删除回收站内容（含已删除的账号快照），不可恢复。继续？')) return;
  const r = await invoke('purge_trash').catch(e => ({ ok: false, error: String(e) }));
  NotifyCenter.push(r && r.ok ? `已清理回收站 ${r.removed} 项，释放 ${(r.bytes / 1048576).toFixed(1)} MB` : ('清理失败: ' + ((r && r.error) || '未知')), r && r.ok ? 'ok' : 'err');
  showStorageReport();
}
async function checkUpdateNow() {
  const r = await invoke('check_update').catch(e => ({ ok: false, error: String(e) }));
  if (r && r.ok) NotifyCenter.push(r.hasUpdate ? `发现新版本 v${r.latest}（当前 ${r.current}）：${r.url}` : `已是最新版本（${r.current}）`, r.hasUpdate ? 'ok' : 'info');
  else NotifyCenter.push('检查更新失败: ' + ((r && r.error) || '未知'), 'err');
}
async function checkMacPermissions() {
  const r = await invoke('macos_permissions').catch(e => null);
  if (!r) return;
  const out = $('maint-out');
  if (r.platform !== 'macos') { if (out) out.textContent = '权限检查仅 macOS 需要（当前：' + r.platform + '）'; return; }
  if (out) out.innerHTML = `完全磁盘访问：${r.fullDiskAccess ? '✓ 已授权' : '✗ 未授权（可能读不到部分登录态/缓存）'} <button class="mini secondary" onclick="invoke('open_privacy_settings')">打开系统设置</button>`;
  if (!r.fullDiskAccess) NotifyCenter.push('macOS 未授予「完全磁盘访问」，部分读写可能受限——已给出打开系统设置的按钮', 'warn');
}
async function toggleWrites() {
  const c = toolsCfg();
  const cur = c.allowWrites !== undefined ? !!c.allowWrites : true;
  const next = !cur;
  saveToolsCfg({ allowWrites: next });
  await syncToolsJson();
  NotifyCenter.push(next ? '写操作开关：已开启（签到/续期/探险/登录页准备可执行）' : '写操作开关：已关闭（只读模式：签到/续期/探险/登录页准备会被拒绝）', 'info');
}

// v0.8.0：前端错误落盘 + 启动检查更新 + 待办条定时刷新
window.addEventListener('error', e => { try { invoke('log_frontend_error', { msg: 'error: ' + (e.message || '') + ' @' + (e.filename || '') + ':' + (e.lineno || 0) }); } catch (_) {} });
window.addEventListener('unhandledrejection', e => { try { invoke('log_frontend_error', { msg: 'unhandledrejection: ' + String(e.reason) }); } catch (_) {} });
setTimeout(() => { try { renderTodoBar(); } catch (e) {} }, 3500);
setInterval(() => { try { renderTodoBar(); } catch (e) {} }, 30000);
setTimeout(() => {
  try { invoke('check_update').then(r => { if (r && r.ok && r.hasUpdate) NotifyCenter.push('发现新版本 v' + r.latest + '（当前 ' + r.current + '）：' + (r.url || ''), 'ok'); }).catch(() => {}); } catch (e) {}
}, 7000);
