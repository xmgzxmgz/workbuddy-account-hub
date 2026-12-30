"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const num = (n) =>
  Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 2 });
const read = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k)) || {};
  } catch {
    return {};
  }
};
const metaKey = "wbah_account_meta_v1",
  toolKey = "acc_hub_tools_v1",
  prefsKey = "hub_workspace_v1";
const prefs = read(prefsKey),
  meta = read(metaKey);
const save = () => localStorage.setItem(prefsKey, JSON.stringify(prefs));
const systemDark = matchMedia("(prefers-color-scheme: dark)");
function theme() {
  document.documentElement.dataset.theme =
    prefs.theme || (systemDark.matches ? "dark" : "light");
}
theme();
systemDark.addEventListener("change", theme);
const pages = {
  all: ["全部账户", "users-round"],
  stars: ["星标账户", "star"],
  alerts: ["待处理", "circle-alert"],
  usage: ["用量分析", "chart-no-axes-column"],
  backup: ["备份与恢复", "archive"],
  conversations: ["会话管理", "panels-top-left"],
  models: ["模型与连接", "wrench"],
  maintenance: ["账户维护", "shield-check"],
  benefits: ["签到与成长", "calendar-check"],
  tools: ["客户端与诊断", "monitor"],
};
let page = "all",
  accounts = [],
  current = "",
  states = {},
  quota = new Map(),
  busy = false,
  loading = false,
  revision = 0,
  days = [7, 14, 30].includes(prefs.days) ? prefs.days : 7,
  session,
  selected;
const icon = (n) => icons[n] || "";
const btn = (a, label, i = "", cls = "") =>
  `<button data-act="${a}" class="${cls}">${icon(i)}${label}</button>`;
const tool = (a, n, title, cls = "") =>
  `<button class="flat ${cls}" data-act="${a}" title="${title}" aria-label="${title}">${icon(n)}</button>`;
const pair = (l, r) =>
  `<div class="pair"><span>${l}</span><span>${r}</span></div>`;
const empty = (t) => `<div class="empty">${t}</div>`;
const settings = (a) =>
  meta[a.key] ||
  (a.form === "enterprise"
    ? { star: meta[a.uid]?.star, tags: meta[a.uid]?.tags }
    : meta[a.uid]) ||
  {};
function edit(a, patch) {
  meta[a.key] = { ...settings(a), ...patch };
  localStorage.setItem(metaKey, JSON.stringify(meta));
}
const mask = (s) => "••••" + (String(s).length > 6 ? String(s).slice(-4) : "");
const name = (a) =>
  prefs.private
    ? "账户 " + String(accounts.indexOf(a) + 1).padStart(2, "0")
    : settings(a).alias || a.nickname || mask(a.uid);
const form = (a) => (a.form === "enterprise" ? "企业版" : "个人版");
const label = (a) => esc(name(a));
const date = (t) => new Date(t).toLocaleDateString("zh-CN");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function notice(s = "", bad = false) {
  $("status").className = bad ? "bad" : "";
  $("status").textContent = s;
  if (s)
    $("status").insertAdjacentHTML("beforeend", tool("quiet", "x", "关闭通知"));
}
async function call(cmd, args = {}) {
  const r = await window.__TAURI__.core.invoke(cmd, args);
  if (r?.error || r?.ok === false) throw new Error(cmd);
  return r;
}
const normalizeText = (s) => String(s).normalize("NFKC").toLocaleLowerCase();
function expires(x) {
  const v = x.deduction_end;
  if (!v) return Infinity;
  const ms =
    Number(v) > 0
      ? Number(v) * (Number(v) < 1e12 ? 1000 : 1)
      : Date.parse(String(v).replace(" ", "T"));
  return Number.isFinite(ms) ? ms : Infinity;
}
function balance(a) {
  const r = quota.get(a.key);
  if (r?.kind === "session_dead") return { text: "登录失效" };
  if (r?.kind === "rate_limited") return { text: "请求受限" };
  if (r?.skipped && a.has_snapshot) return { text: "快照不可读" };
  if (!r?.ok || r.permission_denied)
    return {
      text: !a.has_snapshot
        ? "—"
        : loading && !r
          ? "查询中…"
          : r?.permission_denied
            ? "无读取权限"
            : "未取得",
    };
  if (a.form === "enterprise") {
    const value = Number(r.credit);
    return ["string", "number"].includes(typeof r.credit) &&
      String(r.credit).trim() &&
      Number.isFinite(value)
      ? { value, text: num(value) + " 信用" }
      : { text: "未取得" };
  }
  const p = r.parsed,
    pkgs = p?.packages;
  if (!pkgs?.length && !p?.hasUnlimited) return { text: "未取得" };
  if (p.hasUnlimited || pkgs.some((x) => x.is_unlimited))
    return { value: Infinity, text: "不限量" };
  if (
    pkgs.some(
      (x) =>
        !["string", "number"].includes(typeof x.remain) ||
        !String(x.remain).trim(),
    )
  )
    return { text: "未取得" };
  const value = pkgs.reduce((s, x) => s + Number(x.remain), 0);
  const expiry = Math.min(
    ...pkgs
      .filter((x) => x.remain > 0 && !x.trial)
      .map(expires)
      .filter((t) => t > Date.now()),
  );
  return Number.isFinite(value)
    ? { value, text: num(value) + " 积分", expiry }
    : { text: "未取得" };
}
function health(a) {
  const s = states[a.key] || {};
  if (!a.has_snapshot) return "未保存";
  if (quota.get(a.key)?.kind === "session_dead") return "需重新登录";
  if (s.pause_until > Date.now()) return "暂停切换";
  if (s.state === "revoked") return "需重新登录";
  if (s.state === "expired") return "登录已过期";
  if (s.needs_review) return "待复核";
  if (["revoked", "expired", "no_login", "error", "unknown"].includes(s.state))
    return "需验证";
  if (quota.get(a.key)?.permission_denied) return "无读取权限";
  if (quota.get(a.key)?.ok === false) return "额度查询失败";
  if (a.token_exp_ms && a.token_exp_ms < Date.now()) return "快照已过期";
  const q = balance(a);
  if (quota.get(a.key)?.ok && q.value == null) return "余额数据不完整";
  if (q.expiry < Date.now() + 259200000) return "积分即将到期";
  if (q.value === 0) return "余额已用完";
  return "";
}
function render() {
  const id = ++revision;
  $("nav").innerHTML = Object.entries(pages)
    .map(
      ([k, [t, i]]) =>
        (k === "usage" ? "<hr>" : "") +
        btn(k, t, i, k === page ? "selected" : ""),
    )
    .join("");
  document
    .querySelector("[data-act=privacy]")
    .classList.toggle("selected", !!prefs.private);
  $("nav").querySelector(".selected")?.setAttribute("aria-current", "page");
  const privacy = document.querySelector("[data-act=privacy]");
  privacy.setAttribute("aria-pressed", String(!!prefs.private));
  privacy.innerHTML =
    icon(prefs.private ? "eye-off" : "eye") +
    (prefs.private ? "隐私已开启" : "隐私模式");
  refreshCounts();
  $("heading").textContent = pages[page][0];
  const list = ["all", "stars", "alerts"].includes(page);
  $("bar").hidden = !list;
  $("current").hidden = page !== "all";
  $("count").textContent = "";
  if (list) renderList();
  else {
    renderPanel(id).catch(() => {
      if (id === revision)
        $("content").innerHTML =
          empty("读取失败，请重新加载。") + btn("reload", "重试");
    });
  }
}
function refreshCounts() {
  for (const [key, n] of [
    ["stars", accounts.filter((a) => settings(a).star).length],
    ["alerts", accounts.filter(health).length],
  ]) {
    const el = $("nav").querySelector('[data-act="' + key + '"]');
    if (el) {
      el.querySelector("small")?.remove();
      if (n) el.insertAdjacentHTML("beforeend", "<small>" + n + "</small>");
    }
  }
}
function renderList() {
  const focus = document.activeElement?.closest("[data-id]");
  const actionName = document.activeElement?.dataset.act;
  refreshCounts();
  const cur = accounts.find((a) => a.key === current);
  $("current").innerHTML =
    `<div class="activeRow">${icon("check")}<div class="grow">${cur ? "当前使用 · " + form(cur) : "本机登录"}<strong title="${cur ? label(cur) : ""}">${cur ? label(cur) : "未识别当前账户"}</strong></div>${cur ? `<div>可用余额<strong>${balance(cur).text}</strong></div>${btn("snapshot", "保存登录态", "shield-check")}` : btn("reload", "重新检测", "refresh-cw")}</div>`;
  const query = normalizeText($("search").value.trim()),
    terms = query.split(/\s+/);
  const condition = $("condition").value,
    filtering = !!(query || condition || $("kind").value);
  $("reset").hidden = !filtering;
  if (!initialized && !accounts.length) {
    $("content").innerHTML =
      empty(loading ? "读取账户中…" : "未能读取本机账户") +
      (loading ? "" : btn("reload", "重试"));
    return;
  }
  const balances = new Map(accounts.map((a) => [a, balance(a)]));
  const rows = accounts.filter((a) => {
    const m = settings(a),
      q = balances.get(a);
    if (
      condition &&
      !{
        ready: a.has_snapshot,
        missing: !a.has_snapshot,
        login:
          !a.has_snapshot ||
          quota.get(a.key)?.kind === "session_dead" ||
          ["expired", "revoked", "no_login"].includes(states[a.key]?.state) ||
          (a.token_exp_ms > 0 && a.token_exp_ms < Date.now()),
        empty: q.value === 0,
        soon: q.expiry < Date.now() + 259200000,
        week: q.expiry < Date.now() + 604800000,
        failed: quota.get(a.key)?.ok === false && a.has_snapshot,
        available: q.value > 0 && (!health(a) || health(a) === "积分即将到期"),
      }[condition]
    )
      return false;
    const haystack = normalizeText(
      (prefs.private
        ? [name(a)]
        : [name(a), a.nickname, a.key, m.note, ...(m.tags || [])]
      ).join(" "),
    );
    return (
      (page !== "stars" || m.star) &&
      (page !== "alerts" || health(a)) &&
      (!$("kind").value || a.form === $("kind").value) &&
      terms.every((t) => haystack.includes(t))
    );
  });
  const order = $("order").value;
  const score = (a) =>
    ({
      default: +!!settings(a).star,
      recent: settings(a).last || 0,
      balance: balances.get(a).value,
      low: -balances.get(a).value,
      expiry: -(balances.get(a).expiry || Infinity),
    })[order];
  rows.sort((a, b) => {
    if (order === "low" || order === "balance") {
      const diff =
        Number(balances.get(a).value == null) -
        Number(balances.get(b).value == null);
      if (diff) return diff;
    }
    return order === "name"
      ? name(a).localeCompare(name(b), "zh")
      : score(b) - score(a);
  });
  $("count").textContent = filtering
    ? rows.length +
      " / " +
      accounts.filter(
        (a) =>
          page === "all" || (page === "alerts" ? health(a) : settings(a).star),
      ).length
    : rows.length;
  $("content").innerHTML =
    (page === "alerts"
      ? toolbar(
          btn("probe", "检查登录状态", "shield-check"),
          !loading &&
            accounts.some(
              (x) => x.has_snapshot && quota.get(x.key)?.ok === false,
            )
            ? btn("failedOnly", "仅重试失败余额", "refresh-cw")
            : "",
          btn("maintenance", "前往维护"),
        )
      : "") +
    (rows.length
      ? '<div class="entry head"><span></span><span>账户</span><span>可用余额</span><span>状态</span><span>操作</span><span></span></div>' +
        rows
          .map((a) => {
            const m = settings(a),
              q = balance(a),
              h = health(a),
              id = accounts.indexOf(a);
            const sub = [
              form(a),
              prefs.private ? "" : mask(a.enterprise_id || a.uid),
              prefs.private ? "" : m.tags?.join(" · "),
            ]
              .filter(Boolean)
              .join(" · ");
            return `<div class="entry${current === a.key ? " activeAccount" : ""}" data-id="${id}">${tool("star", "star", m.star ? "取消星标" : "设为星标", m.star ? "star" : "")}
 <button class="person" data-act="detail"><span class="av c${id % 5}">${esc(Array.from(name(a))[0])}</span><span class="clip"><b class="name" title="${label(a)}">${label(a)}</b><small class="clip">${esc(sub)}</small></span></button>
 <span>${q.text}${Number.isFinite(q.expiry) ? "<small>" + date(q.expiry) + " 起到期</small>" : ""}</span>
 <span class="${h ? "bad" : "muted"}">${h ? icon("circle-alert") + h : "已保存"}</span>
 ${a.key === current ? '<b class="good">使用中</b>' : quota.get(a.key)?.kind === "session_dead" ? btn("relogin", "重登") : a.has_snapshot ? btn("switch", "切换", "arrow-right-left") : btn("add", "扫码")}
 ${a.has_snapshot ? tool("one", "refresh-cw", "刷新此账户余额") : "<span></span>"}</div>`;
          })
          .join("")
      : empty(
          filtering
            ? "没有匹配的账户"
            : page === "alerts"
              ? "暂无待处理事项"
              : page === "stars"
                ? "暂无星标账户"
                : "尚无账户",
        ) +
        (page === "all" && !accounts.length
          ? btn("add", "添加账户", "plus", "primary")
          : ""));
  if (focus && actionName)
    $("content")
      .querySelector(
        `[data-id="${focus.dataset.id}"] [data-act="${actionName}"]`,
      )
      ?.focus({ preventScroll: true });
}
let generation = 0,
  initialized = false;
async function reload() {
  const id = ++generation;
  loading = true;
  $("sync").textContent = "正在同步…";
  try {
    const data = await call("list_accounts");
    if (id !== generation) return;
    if (!Array.isArray(data.accounts)) throw Error("list");
    initialized = true;
    accounts = data.accounts;
    current = data.current_key || data.current_uid || "";
    quota = new Map(
      accounts
        .filter((a) => a.has_snapshot && quota.has(a.key))
        .map((a) => [a.key, quota.get(a.key)]),
    );
    render();
    const result = await call("account_states").catch(() => null);
    if (id !== generation) return;
    if (!result) notice("登录检查记录读取失败，请重新加载。", true);
    states = result || {};
    if (["all", "stars", "alerts"].includes(page)) renderList();
    // Network work never holds the action lock or delays the local account list.
    void syncQuota(id);
  } catch {
    if (id !== generation) return;
    loading = false;
    $("sync").textContent = "账户读取失败";
    notice("未能读取本机账户，请重新加载。", true);
    if (["all", "stars", "alerts"].includes(page)) renderList();
  }
}
async function syncQuota(id, keys = null) {
  const pending = new Set(
    accounts
      .filter((a) => a.has_snapshot && (!keys || keys.includes(a.key)))
      .map((a) => a.key),
  );
  const total = pending.size;
  let finished = false,
    frame;
  loading = true;
  const update = () => {
    $("sync").textContent = "余额 " + (total - pending.size) + " / " + total;
    if (["all", "stars", "alerts"].includes(page)) renderList();
  };
  try {
    if (total) {
      const Channel = window.__TAURI__.core.Channel;
      const progress = Channel ? new Channel() : {};
      progress.onmessage = (row) => {
        if (finished || id !== generation || !pending.delete(row.key)) return;
        quota.set(row.key, row);
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = null;
            if (!finished && id === generation) update();
          });
      };
      update();
      const r = await call("quota_all", { progress, keys });
      if (id !== generation) return;
      const byKey = new Map(r.results.map((x) => [x.key || x.uid, x]));
      for (const a of accounts) {
        if (!a.has_snapshot || (keys && !keys.includes(a.key))) continue;
        quota.set(a.key, byKey.get(a.key) || { ok: false });
        const v = balance(a).value;
        if (!Number.isFinite(v)) continue;
        const key = "wbah_trend_" + a.key,
          history = read(key);
        const rows = Array.isArray(history)
          ? history.filter((x) => x.date !== dayKey())
          : [];
        rows.push({ date: dayKey(), ts: Date.now(), remain: v });
        try {
          localStorage.setItem(key, JSON.stringify(rows.slice(-90)));
        } catch {}
      }
    }
    $("sync").textContent =
      (keys ? "单项更新 " : "更新于 ") +
      new Date().toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
  } catch {
    if (id === generation) {
      $("sync").textContent = "同步未完成";
      for (const key of pending) quota.delete(key);
      notice("余额读取失败，请检查网络后重试。", true);
    }
  } finally {
    finished = true;
    if (id === generation) {
      loading = false;
      if (["all", "stars", "alerts"].includes(page)) renderList();
      else if (page === "maintenance" && centerTab === "quota") render();
    }
  }
}
function modal(title, body) {
  const el = $("modal");
  el.innerHTML = `<div class="flex"><h2 id="title" class="grow">${title}</h2>${tool("close", "x", "关闭")}</div>${body}`;
  if (!el.open) el.showModal();
}
function dismiss() {
  stopQR();
  $("modal").close();
  $("modal").replaceChildren();
  pendingAction = null;
}
function detail(a) {
  selected = a;
  const m = settings(a);
  const packages =
    a.form === "enterprise" ? [] : quota.get(a.key)?.parsed?.packages || [];
  modal(
    label(a),
    pair(form(a), prefs.private ? "" : esc(mask(a.key))) +
      (!prefs.private && m.alias && a.nickname
        ? pair("原始名称", esc(a.nickname))
        : "") +
      (m.last ? pair("最近切换", stamp(m.last)) : "") +
      pair("余额", balance(a).text) +
      (quota.get(a.key)?.kind === "session_dead"
        ? btn("relogin", "重新扫码登录", "", "primary")
        : "") +
      (a.key !== current && accounts.some((x) => x.key === current)
        ? btn("compare", "与当前账户对比") +
          '<div id="comparison" hidden></div>'
        : "") +
      pair("登录快照", a.has_snapshot ? "已保存" : "未保存") +
      packages
        .filter((x) => x.remain > 0 || x.is_unlimited)
        .sort((a, b) => expires(a) - expires(b))
        .map((x) =>
          pair(
            entry(
              esc(x.name || "积分包"),
              Number.isFinite(expires(x)) ? date(expires(x)) + " 到期" : "",
            ),
            x.is_unlimited ? "不限量" : num(x.remain),
          ),
        )
        .join("") +
      balanceTrend(a) +
      (prefs.private
        ? ""
        : `<label>本机备注<input id="note" maxlength="180" value="${esc(m.note)}"></label>`) +
      (a.token_exp_ms ? pair("快照凭证到期", stamp(a.token_exp_ms)) : "") +
      (states[a.key]?.last_verified
        ? pair(
            "最近检查",
            esc(stateNames[states[a.key].state] || "未确认") +
              " · " +
              date(states[a.key].last_verified),
          )
        : "") +
      (prefs.private
        ? ""
        : `<label>本机别名<input id="alias" maxlength="60" value="${esc(m.alias)}"></label><label>标签（逗号分隔）<input id="tags" maxlength="160" value="${esc(m.tags?.join(", "))}"></label>`) +
      `<div class="actions">${a.key !== current && !prefs.private ? tool("remove", "trash-2", "移到回收站") : ""}${a.key === current ? btn("snapshot", "保存登录态") : a.has_snapshot ? btn("switch", "切换账户") : btn("add", "扫码登录")}${prefs.private ? "" : btn("save", "保存", "check", "primary")}</div>`,
  );
}
function confirmSwitch(a, unverified = false) {
  selected = a;
  const from = accounts.find((x) => x.key === current),
    same = from?.uid === a.uid;
  modal(
    unverified ? "写回路径尚未验证" : "切换到 " + label(a) + "？",
    `<div id="preview">正在核对会话数量…</div><p>${unverified ? "当前客户端版本的写回路径未经验证，继续可能导致登录失效。" : "将备份当前账户并重启 WorkBuddy，请先保存正在进行的工作。"}</p><label class="flex"><input type="checkbox" id="follow" ${!same && (unverified ? follow : read(toolKey).migrateSessions !== false) ? "checked" : ""} ${unverified || same ? "disabled" : ""}>将会话与自动化归属移至目标账户（国际版为复制）</label><div class="actions">${btn("close", "取消")}${btn(unverified ? "retry" : "go", unverified ? "仍要切换" : "确认切换", "", "primary")}</div>`,
  );
  const box = $("preview");
  const accountLine = (role, x, counts) =>
    pair(
      role,
      x
        ? entry(
            label(x),
            form(x) +
              " · " +
              (counts?.[x.uid]?.visible ?? (counts ? "0" : "未知")) +
              " 条对话",
          )
        : "未登录",
    );
  call("switch_overview")
    .then((r) => {
      if (!box.isConnected) return;
      box.innerHTML =
        accountLine("来源", from, r.counts) +
        accountLine("目标", a, r.counts) +
        pair("客户端", r.running ? "运行中" : "未运行") +
        (same
          ? "<small>同一身份，不搬移会话。</small>"
          : r.counts?.[a.uid]?.total
            ? '<p class="bad">目标已有会话。启用搬移后，切回可能一并带回原有会话。</p>'
            : "");
    })
    .catch(() => {
      box.innerHTML = accountLine("来源", from) + accountLine("目标", a);
    });
}
let follow;
async function switchTo(a, allow) {
  follow =
    $("follow").checked &&
    accounts.find((x) => x.key === current)?.uid !== a.uid;
  dismiss();
  notice("正在检查当前账户和目标快照…");
  const before = await call("list_accounts");
  if (
    (before.current_key || before.current_uid || "") !== current ||
    !before.accounts.some((x) => x.key === a.key && x.has_snapshot)
  ) {
    notice("账户已变化，已取消切换。请重新确认。", true);
    await reload();
    return;
  }
  const baseline = await call("switch_overview");
  if (baseline.key && baseline.key !== current) {
    notice("当前账户发生变化，请重试。", true);
    return;
  }
  let result;
  try {
    notice("正在验证目标、备份并写入登录状态…");
    result = await call("switch_account", {
      uid: a.key,
      allowUnverifiedWrite: allow,
      migrateSessions: follow,
    });
  } catch (e) {
    const msg = String(e);
    if (!allow && msg.startsWith("UNVERIFIED_WRITE:")) {
      confirmSwitch(a, true);
      return;
    }
    const reason = {
      TARGET_REVOKED: "登录已失效，请重新扫码",
      TARGET_PAUSED: "目标账户暂时停用",
      TARGET_NO_LOGIN: "缺少登录快照",
      TARGET_PROBE_FAILED: "无法验证登录状态，请检查网络",
    }[msg.split(":")[0]];
    notice(
      reason ||
        (/未能完全退出|still running/.test(msg)
          ? "WorkBuddy 尚未退出，未切换账户。请等待正在执行的任务完成，再重试。"
          : "切换未完成，请检查客户端与备份。"),
      true,
    );
    await reload();
    return;
  }
  notice("正在核对登录身份和会话归属…");
  if (result.restart_workbuddy) await delay(1500);
  let actual = await call("switch_overview");
  for (
    let n = 0;
    result.restart_workbuddy && actual.running === false && n < 10;
    n++
  ) {
    await delay(900);
    actual = await call("switch_overview");
  }
  const after = await call("list_accounts");
  const from = before.accounts.find((x) => x.key === current)?.uid;
  const original = baseline.counts?.[from]?.total || 0;
  const target = baseline.counts?.[a.uid]?.total || 0;
  const moved = follow && from && from !== a.uid && !result.copied;
  const failed =
    moved &&
    original > 0 &&
    ((actual.counts?.[a.uid]?.total || 0) < original + target ||
      result.moved_sessions < original);
  if (result.warning || failed)
    notice("会话或置顶状态未完整迁移，请核对备份。", true);
  else if (result.restart_workbuddy && actual.running === false)
    notice("客户端尚未启动，请检查客户端路径。", true);
  else if (
    after.current_key === a.key &&
    (!actual.key || actual.key === a.key)
  ) {
    edit(a, { last: Date.now() });
    notice(
      "本机登录记录已核对：" +
        name(a) +
        (result.moved_sessions != null && follow
          ? " · " +
            (result.copied ? "复制" : "迁移") +
            " " +
            result.moved_sessions +
            " 条会话"
          : "") +
        (result.restart_workbuddy ? "" : " · 客户端未运行"),
    );
  } else notice("切换后本机登录记录与目标不符，请检查客户端。", true);
  await reload();
}

let trash = [],
  backupRows = [];
function backupName(uid, i) {
  const a = accounts.find((a) => a.key === uid);
  return a
    ? name(a) + " · " + form(a)
    : prefs.private
      ? "历史账户 " + (i + 1)
      : mask(uid);
}
function drawBackups() {
  const keys = [...new Set(backupRows.map((x) => x.uid))],
    k = value("backupWho");
  const matches = backupRows.filter(
    (x) =>
      (k === "" || x.uid === keys[Number(k)]) &&
      (!$("onlyAuth").checked || x.auth_included),
  );
  $("backupList").innerHTML = list(
    matches,
    (x) =>
      pair(
        entry(
          esc(backupName(x.uid, keys.indexOf(x.uid))),
          /^\d{10,13}$/.test(x.ts) ? stamp(+x.ts) : esc(x.ts),
        ),
        entry(
          x.bytes < 1024
            ? num(x.bytes) + " B"
            : x.bytes < 1048576
              ? num(x.bytes / 1024) + " KB"
              : num(x.bytes / 1048576) + " MB",
          num(x.file_count) +
            " 个文件 · " +
            (x.auth_included ? "含登录态" : "不含登录态"),
        ),
      ),
    backupRows.length ? "没有符合条件的备份" : "暂无历史备份",
  );
}
document.addEventListener("change", (e) => {
  if (["backupWho", "onlyAuth"].includes(e.target.id)) drawBackups();
});
async function renderPanel(id) {
  const view = $("content");
  view.innerHTML = empty("读取中…");
  if (page === "usage") {
    const r = await call("usage_stats", { days });
    if (id !== revision) return;
    const max = Math.max(1, ...r.daily.map((d) => d.tokens));
    const peak = r.daily.find((d) => d.tokens === max);
    view.innerHTML =
      '<div class="toolbar">' +
      [7, 14, 30]
        .map((n) => btn("days" + n, n + " 天", "", days === n ? "primary" : ""))
        .join("") +
      btn("hub:official", "官方积分") +
      btn("hub:usageExport", "导出统计") +
      "</div><div id=official></div>" +
      `<div class="metric">${num(r.totalTokens)} <small>Token · ${num(r.usageSessions)} 个有用量的会话</small></div>` +
      (r.totalTokens
        ? `<div class="toolbar muted">日均 ${num(r.totalTokens / days)} Token · 峰值 ${esc(peak?.date)} · ${num(max)} Token</div><div class="chart">${r.daily.map((d) => `<div tabindex="0" aria-label="${esc(d.date)} · ${num(d.tokens)}" style="height:${Math.max(1, (100 * d.tokens) / max)}%" title="${esc(d.date)} · ${num(d.tokens)}"></div>`).join("")}</div><div class="flex muted">${esc(r.daily[0]?.date)}<span class="grow"></span>${esc(r.daily.at(-1)?.date)}</div>${details("每日明细", r.daily.map((d) => pair(esc(d.date), num(d.tokens) + " Token")).join(""))}`
        : empty("所选期间暂无用量")) +
      [
        ["模型", "byModel", "model"],
        ["账户", "byAccount", "name"],
      ]
        .map(([title, k, key]) =>
          r[k].length
            ? `<h3>${title}</h3>` +
              r[k]
                .map((x, i) =>
                  pair(
                    prefs.private && k === "byAccount"
                      ? "账户分组 " + (i + 1)
                      : esc(x[key]),
                    num(x.tokens) + " Token",
                  ),
                )
                .join("")
            : "",
        )
        .join("");
  } else if (page === "backup") {
    const [items, removed] = await Promise.all([
      call("list_backups"),
      call("list_ignored_accounts"),
    ]);
    if (id !== revision) return;
    trash = removed;
    view.innerHTML =
      toolbar(
        btn("backupAll", "备份全部账户", "archive", "primary"),
        btn("hub:exportVault", "加密导出"),
        btn("hub:importVault", "导入账户"),
        btn("hub:storage", "存储空间"),
      ) +
      '<div class="subnav">' +
      btn("backupHistory", "本机备份 · " + items.length, "", "chosen") +
      btn("backupTrash", "回收站 · " + trash.length, "", "flat") +
      "</div>" +
      '<div id="historyPane">' +
      toolbar(
        choice("backupWho", [
          ["", "所有账户"],
          ...[...new Set(items.map((x) => x.uid))].map((uid, i) => [
            String(i),
            backupName(uid, i),
          ]),
        ]),
        check("onlyAuth", "仅含登录态", false),
      ) +
      '<div id="backupList"></div></div><div id="trashPane" hidden>' +
      (trash
        .map((x, i) =>
          pair(
            prefs.private
              ? "已移除账户 " + (i + 1)
              : esc(x.nickname || mask(x.uid)),
            x.restorable
              ? btn("restore" + i, "还原", "rotate-ccw")
              : "无可还原快照",
          ),
        )
        .join("") || empty("回收站为空")) +
      "</div>";
    backupRows = items;
    drawBackups();
  } else await renderCenter(id);
}
function stopQR() {
  const old = session;
  session = null;
  if (old?.loginId)
    call("oauth_login_cancel", { loginId: old.loginId }).catch(() => {});
}
async function qrLogin(cn, target = null) {
  stopQR();
  const task = (session = { target });
  modal(
    target ? "重新登录 · " + label(target) + " · " + form(target) : "添加账户",
    `<div class="actions">${btn("cn", "国内版", "", cn ? "primary" : "")}${btn("global", "国际版", "", cn ? "" : "primary")}</div><div id="qr"></div><p id="qrStatus">生成二维码中…</p>${btn(cn ? "cn" : "global", "刷新二维码", "refresh-cw")}`,
  );
  const status = $("qrStatus");
  try {
    const { data } = await call("oauth_login_start", {
      cn,
      expected: target?.key || null,
    });
    task.loginId = data.loginId;
    if (session !== task) {
      await call("oauth_login_cancel", { loginId: data.loginId });
      return;
    }
    const qr = qrcode(0, "M");
    qr.addData(data.qrContent);
    qr.make();
    $("qr").innerHTML = qr.createSvgTag({
      cellSize: 4,
      margin: 0,
      scalable: true,
    });
    const end = Date.now() + 1000 * (data.expiresIn || 600);
    while (session === task && Date.now() < end) {
      status.textContent =
        "请用 WorkBuddy 扫码 · " +
        Math.ceil((end - Date.now()) / 1000) +
        " 秒后失效";
      await delay(2000);
      if (session !== task) return;
      const p = await call("oauth_login_poll", { loginId: data.loginId });
      if (session !== task) return;
      if (p.done) {
        stopQR();
        if (p.mismatch) {
          $("qr").replaceChildren();
          status.textContent =
            "账户或身份类型不符，未写入。请关闭后重试；企业身份可在 WorkBuddy 中登录对应企业后保存登录态。";
          $("modal")
            .querySelectorAll("button:not([data-act=close])")
            .forEach((b) => (b.disabled = true));
          return;
        }
        dismiss();
        notice("已保存扫码账户，当前登录未改变。");
        await reload();
        return;
      }
    }
    if (session === task) {
      stopQR();
      $("qr").replaceChildren();
      status.textContent = "二维码已过期，请刷新。";
    }
  } catch {
    if (session === task) {
      stopQR();
      $("qr").replaceChildren();
      status.textContent = "扫码登录未完成，请检查网络后刷新。";
    }
  }
}
async function action(k, a) {
  if (k === "one" || k === "failedOnly") {
    if (loading) return notice("余额正在更新，请稍后重试。");
    const keys =
      k === "one"
        ? [a.key]
        : accounts
            .filter((x) => x.has_snapshot && quota.get(x.key)?.ok === false)
            .map((x) => x.key);
    if (keys.length) void syncQuota(++generation, keys);
    return;
  }
  if (k === "compare") {
    const cur = accounts.find((x) => x.key === current);
    const info = (x) => [
      label(x),
      form(x),
      balance(x).text,
      health(x) || "已保存",
      Number.isFinite(balance(x).expiry) ? date(balance(x).expiry) : "—",
      x.token_exp_ms ? date(x.token_exp_ms) : "—",
    ];
    const left = info(cur),
      right = info(a);
    const panel = $("comparison");
    panel.hidden = !panel.hidden;
    panel.previousElementSibling.textContent = panel.hidden
      ? "与当前账户对比"
      : "收起对比";
    panel.innerHTML =
      '<table class="compare"><tr><th></th><th>当前</th><th>所选</th></tr>' +
      ["名称", "类型", "余额", "状态", "积分到期", "快照到期"]
        .map(
          (v, i) =>
            `<tr><th>${v}</th><td>${left[i]}</td><td>${right[i]}</td></tr>`,
        )
        .join("") +
      "</table>";
    return;
  }
  if (k === "reset") {
    $("kind").value = $("condition").value = $("search").value = "";
    renderList();
    $("search").focus();
    return;
  }
  if (k === "quiet") {
    notice();
    return;
  }
  if (k === "close") {
    pendingAction = null;
    dismiss();
    return;
  }
  if (k === "relogin") return qrLogin(true, a);
  if (k === "cn" || k === "global" || k === "add")
    return qrLogin(k !== "global", k === "add" ? null : session?.target);
  if (k === "detail") {
    detail(a);
    return;
  }
  if (k === "switch") {
    confirmSwitch(a);
    return;
  }
  if (k === "settings") {
    modal(
      "偏好设置",
      pair(
        "外观",
        '<select id="theme"><option value="">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select>',
      ) +
        `<label class="flex"><input type="checkbox" id="migrate" ${read(toolKey).migrateSessions !== false ? "checked" : ""}>默认跟随会话（搬移对话及自动化归属）</label><div class="actions">${btn("preferences", "保存", "", "primary")}</div>`,
    );
    $("theme").value = prefs.theme || "";
    $("modal")
      .querySelector(".actions")
      .insertAdjacentHTML(
        "beforebegin",
        pair(
          "列表密度",
          choice(
            "density",
            [
              ["normal", "标准"],
              ["compact", "紧凑"],
            ],
            prefs.density || "normal",
          ),
        ) + pair("Account Hub", "0.12.2"),
      );
    return;
  }
  if (k === "preferences") {
    prefs.density = value("density");
    document.body.dataset.density = prefs.density;
    prefs.theme = $("theme").value;
    save();
    theme();
    localStorage.setItem(
      toolKey,
      JSON.stringify({
        ...read(toolKey),
        migrateSessions: $("migrate").checked,
      }),
    );
    dismiss();
    return;
  }
  if (k === "save") {
    edit(a, {
      alias: $("alias").value.trim(),
      note: $("note").value.trim(),
      tags: [
        ...new Set(
          $("tags")
            .value.split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ],
    });
    dismiss();
    render();
    return;
  }
  if (k === "star") {
    edit(a, { star: !settings(a).star });
    render();
    (
      document.querySelector(
        '[data-id="' + accounts.indexOf(a) + '"] [data-act=star]',
      ) || $("search")
    ).focus();
    return;
  }
  if (k === "privacy") {
    prefs.private = !prefs.private;
    save();
    $("search").value = "";
    notice();
    render();
    return;
  }
  if (["backupHistory", "backupTrash"].includes(k)) {
    $("trashPane").hidden = k === "backupHistory";
    $("historyPane").hidden = k === "backupTrash";
    document
      .querySelectorAll(".subnav button")
      .forEach((b) => (b.className = b.dataset.act === k ? "chosen" : "flat"));
    return;
  }
  if (k.startsWith("restore")) {
    const x = trash[Number(k.slice(7))];
    showConfirm(
      "还原账户？",
      prefs.private ? "还原所选账户及其快照。" : esc(x.nickname || mask(x.uid)),
      async () => {
        const r = await call("restore_account", { uid: x.uid });
        notice(r.restored ? "账户已还原。" : "没有可恢复的快照。", !r.restored);
        await reload();
      },
    );
    return;
  }
  if (k in pages) {
    centerTab = "";
    page = k;
    $("search").value = "";
    $("kind").value = "";
    $("condition").value = "";
    notice();
    $("content").parentElement.scrollTop = 0;
    render();
    return;
  }
  if (k.startsWith("hub:")) return centerAction(k.slice(4));
  if (k.startsWith("days")) {
    days = Number(k.slice(4));
    prefs.days = days;
    save();
    render();
    return;
  }
  if (k === "remove") {
    modal(
      "移除 " + label(a) + "？",
      '<p>此账户的快照及备份将移入本机回收站，可在备份与恢复中还原。</p><div class="actions">' +
        btn("close", "取消") +
        btn("removeNow", "移到回收站", "trash-2") +
        "</div>",
    );
    return;
  }
  if (k === "snapshot") {
    modal(
      "保存当前登录态？",
      '<p>将更新本机当前账户的登录快照。</p><div class="actions">' +
        btn("close", "取消") +
        btn("snapshotNow", "保存", "", "primary") +
        "</div>",
    );
    return;
  }
  if (k === "checkin") {
    modal(
      "全部账户签到？",
      '<p>将向服务端提交所有已保存账户的签到请求。</p><div class="actions">' +
        btn("close", "取消") +
        btn("checkinNow", "确认签到", "", "primary") +
        "</div>",
    );
    return;
  }
  busy = true;
  notice();
  try {
    if (k === "go" || k === "retry") return await switchTo(a, k === "retry");
    if (k === "reload" && !["all", "stars", "alerts"].includes(page)) {
      render();
      return;
    }
    if (k === "reload") {
      if (!loading) await reload();
      return;
    }
    dismiss();
    if (k === "removeNow" && a.key !== current) {
      await call("delete_account", { uid: a.key });
      notice("账户已移入回收站。");
      await reload();
    }
    if (k === "snapshotNow") {
      const r = await call("snapshot_current");
      notice(
        r.auth_included ? "已保存当前登录态。" : "快照未包含登录态。",
        !r.auth_included,
      );
      await reload();
    }
    if (k === "checkinNow") {
      notice("签到中…");
      const batch = await call("checkin_all");
      const s = batch.summary;
      recordCheckins(batch.results);
      notice(`签到成功 ${s.ok} · 跳过 ${s.skipped} · 失败 ${s.fail}`, !!s.fail);
      await reload();
    }
    if (k === "probe") {
      notice("检查登录状态中…");
      const r = await call("preflight_accounts");
      page = "alerts";
      $("search").value = "";
      $("kind").value = "";
      $("condition").value = "";
      await reload();
      for (const row of r.accounts)
        states[row.key] = { ...states[row.key], state: row.state };
      render();
      notice("已检查 " + r.accounts.length + " 个账户。");
    }
    if (k === "backupAll") {
      notice("备份中…");
      const rows = await call("backup_all");
      notice(
        "备份成功 " + rows.filter((r) => r.ok).length + " / " + rows.length,
        rows.some((r) => !r.ok),
      );
      render();
    }
  } finally {
    busy = false;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || busy) return;
  const row = b.closest("[data-id]");
  const task = action(
    b.dataset.act,
    row ? accounts[Number(row.dataset.id)] : selected,
  ).catch(() => {
    dismiss();
    notice("操作未能确认完成，请重新加载并检查状态。", true);
  });
  document.body.classList.toggle("working", busy);
  task.finally(() => document.body.classList.toggle("working", busy));
});
$("modal").addEventListener("cancel", (e) => {
  e.preventDefault();
  dismiss();
});
$("condition").onchange = renderList;
document.body.dataset.density = prefs.density || "normal";
$("search").oninput = renderList;
$("kind").onchange = renderList;
$("order").value = prefs.order || "default";
$("order").onchange = () => {
  prefs.order = $("order").value;
  save();
  renderList();
};
document.addEventListener("keydown", (e) => {
  if (
    (e.metaKey || e.ctrlKey) &&
    e.key.toLowerCase() === "f" &&
    (!$("bar").hidden || $("findSession")) &&
    !$("modal").open
  ) {
    e.preventDefault();
    const input = $("findSession") || $("search");
    input.focus();
    input.select();
  }
});
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
loading = true;
render();
reload();
