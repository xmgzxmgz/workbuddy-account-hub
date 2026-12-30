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
  tools: ["更多工具", "wrench"],
};
let page = "all",
  accounts = [],
  current = "",
  states = {},
  quota = new Map(),
  busy = false,
  loading = false,
  revision = 0,
  days = 7,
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
const settings = (a) => meta[a.key] || meta[a.uid] || {};
function edit(a, patch) {
  meta[a.key] = { ...settings(a), ...patch };
  localStorage.setItem(metaKey, JSON.stringify(meta));
}
const mask = (s) => "••••" + String(s).slice(-4);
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
}
async function call(cmd, args = {}) {
  const r = await window.__TAURI__.core.invoke(cmd, args);
  if (r?.error || r?.ok === false) throw new Error(cmd);
  return r;
}
function balance(a) {
  const r = quota.get(a.key);
  if (!r?.ok || r.permission_denied)
    return {
      text: !a.has_snapshot
        ? "—"
        : loading
          ? "查询中…"
          : r?.permission_denied
            ? "无读取权限"
            : "未取得",
    };
  if (a.form === "enterprise") {
    const value = Number(r.credit);
    return r.credit != null && r.credit !== "" && Number.isFinite(value)
      ? { value, text: num(value) + " 信用" }
      : { text: "未取得" };
  }
  const p = r.parsed,
    pkgs = p?.packages;
  if (!pkgs?.length && !p?.hasUnlimited) return { text: "未取得" };
  if (p.hasUnlimited || pkgs.some((x) => x.is_unlimited))
    return { value: Infinity, text: "不限量" };
  const value = pkgs.reduce((s, x) => s + Number(x.remain), 0);
  const expiry = Math.min(
    ...pkgs
      .filter((x) => x.remain > 0 && !x.trial)
      .map((x) => Date.parse(String(x.deduction_end).replace(" ", "T")))
      .filter((t) => t > Date.now()),
  );
  return Number.isFinite(value)
    ? { value, text: num(value) + " 积分", expiry }
    : { text: "未取得" };
}
function health(a) {
  const s = states[a.key] || {};
  if (!a.has_snapshot) return "未保存";
  if (s.pause_until > Date.now()) return "暂停切换";
  if (s.needs_review) return "待复核";
  if (["revoked", "expired", "no_login", "error", "unknown"].includes(s.state))
    return "需验证";
  if (quota.get(a.key)?.ok === false) return "额度查询失败";
  if (a.token_exp_ms && a.token_exp_ms < Date.now()) return "快照已过期";
  const q = balance(a);
  if (q.expiry < Date.now() + 259200000) return "积分即将到期";
  if (q.value === 0) return "余额已用完";
  return "";
}
function render() {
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
  $("heading").textContent = pages[page][0];
  const list = ["all", "stars", "alerts"].includes(page);
  $("bar").hidden = !list;
  $("current").hidden = page !== "all";
  $("count").textContent = "";
  if (list) renderList();
  else
    renderPanel(++revision).catch(() => notice("读取失败，请重新加载。", true));
}
function renderList() {
  const cur = accounts.find((a) => a.key === current);
  $("current").innerHTML =
    `<div class="activeRow">${icon("check")}<div class="grow">${cur ? "当前使用 · " + form(cur) : "本机登录"}<strong>${cur ? label(cur) : "未识别当前账户"}</strong></div>${cur ? `<div>可用余额<strong>${balance(cur).text}</strong></div>${btn("snapshot", "保存登录态", "shield-check")}` : btn("reload", "重新检测", "refresh-cw")}</div>`;
  const query = $("search").value.trim().toLowerCase();
  const rows = accounts.filter((a) => {
    const m = settings(a);
    return (
      (page !== "stars" || m.star) &&
      (page !== "alerts" || health(a)) &&
      (!$("kind").value || a.form === $("kind").value) &&
      (prefs.private
        ? [name(a)]
        : [name(a), a.nickname, a.key, ...(m.tags || [])]
      )
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  });
  const score = (a) =>
    ({
      default: +!!settings(a).star,
      recent: settings(a).last || 0,
      balance: balance(a).value ?? -Infinity,
      expiry: -(balance(a).expiry || Infinity),
    })[$("order").value];
  rows.sort((a, b) =>
    $("order").value === "name"
      ? name(a).localeCompare(name(b), "zh")
      : score(b) - score(a),
  );
  $("count").textContent = rows.length;
  $("content").innerHTML =
    (page === "alerts" ? btn("probe", "检查登录状态", "shield-check") : "") +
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
            return `<div class="entry" data-id="${id}">${tool("star", "star", m.star ? "取消星标" : "设为星标", m.star ? "star" : "")}
 <button class="person" data-act="detail"><span class="av c${id % 5}">${esc(Array.from(name(a))[0])}</span><span class="clip"><b class="name">${label(a)}</b><small class="clip">${esc(sub)}</small></span></button>
 <span>${q.text}${Number.isFinite(q.expiry) ? "<small>" + date(q.expiry) + " 起到期</small>" : ""}</span>
 <span class="${h ? "bad" : "muted"}">${h || "已保存"}</span>
 ${a.key === current ? '<b class="good">使用中</b>' : a.has_snapshot ? btn("switch", "切换", "arrow-right-left") : btn("add", "扫码")}
 ${tool("detail", "ellipsis", "账户详情")}</div>`;
          })
          .join("")
      : empty(
          query || $("kind").value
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
}
let generation = 0;
async function reload() {
  const id = ++generation;
  loading = true;
  $("sync").textContent = "正在同步…";
  try {
    const data = await call("list_accounts");
    if (id !== generation) return;
    accounts = data.accounts;
    current = data.current_key || data.current_uid || "";
    quota.clear();
    states = {};
    render();
    const result = await call("account_states").catch(() => ({}));
    if (id !== generation) return;
    states = result;
    if (accounts.some((a) => a.has_snapshot)) {
      const r = await call("quota_all");
      if (id !== generation) return;
      quota = new Map(r.results.map((x) => [x.key || x.uid, x]));
    }
    $("sync").textContent =
      "更新于 " +
      new Date().toLocaleTimeString("zh-CN", {
        hour: "2-digit",
        minute: "2-digit",
      });
  } catch {
    if (id === generation) {
      $("sync").textContent = "同步未完成";
      notice("账户或余额未能完整读取，请检查客户端与网络后重新加载。", true);
    }
  } finally {
    if (id === generation) {
      loading = false;
      if (["all", "stars", "alerts"].includes(page)) renderList();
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
}
function detail(a) {
  selected = a;
  const m = settings(a);
  const packages =
    a.form === "enterprise" ? [] : quota.get(a.key)?.parsed?.packages || [];
  modal(
    label(a),
    pair(form(a), prefs.private ? "" : esc(mask(a.key))) +
      pair("余额", balance(a).text) +
      pair("登录快照", a.has_snapshot ? "已保存" : "未保存") +
      packages
        .filter((x) => x.remain > 0 || x.is_unlimited)
        .map((x) =>
          pair(
            esc(x.name || "积分包"),
            x.is_unlimited ? "不限量" : num(x.remain),
          ),
        )
        .join("") +
      (a.token_exp_ms ? pair("快照凭证到期", date(a.token_exp_ms)) : "") +
      (states[a.key]?.last_verified
        ? pair(
            "最近检查",
            esc(states[a.key].state) +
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
  modal(
    unverified ? "写回路径尚未验证" : "切换到 " + label(a) + "？",
    `<p>${unverified ? "当前客户端版本的写回路径未经验证，继续可能导致登录失效。" : "将备份当前账户并重启 WorkBuddy，请先保存正在进行的工作。"}</p><label class="flex"><input type="checkbox" id="follow" ${(unverified ? follow : read(toolKey).migrateSessions !== false) ? "checked" : ""} ${unverified ? "disabled" : ""}>将会话与自动化归属移至目标账户（国际版为复制）</label><div class="actions">${btn("close", "取消")}${btn(unverified ? "retry" : "go", unverified ? "仍要切换" : "确认切换", "", "primary")}</div>`,
  );
}
let follow;
async function switchTo(a, allow) {
  follow = $("follow").checked;
  dismiss();
  notice("正在切换，请等待 WorkBuddy 重启…");
  const before = await call("list_accounts");
  if (
    (before.current_key || before.current_uid || "") !== current ||
    !before.accounts.some((x) => x.key === a.key && x.has_snapshot)
  ) {
    notice("账户已变化，已取消切换。请重新确认。", true);
    await reload();
    return;
  }
  try {
    const result = await call("switch_account", {
      uid: a.key,
      allowUnverifiedWrite: allow,
      migrateSessions: follow,
    });
    if (!result.restart_workbuddy) {
      notice("已写入，请检查 WorkBuddy 是否成功重启。", true);
      await reload();
      return;
    }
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
          ? "请先退出 WorkBuddy，再重试。"
          : "切换未完成，请检查客户端与备份。"),
      true,
    );
    await reload();
    return;
  }
  await delay(1500);
  const after = await call("list_accounts");
  if (after.current_key === a.key) {
    edit(a, { last: Date.now() });
    notice("本机登录记录已核对：" + name(a));
  } else notice("切换后本机登录记录与目标不符，请检查客户端。", true);
  await reload();
}

let trash = [];
async function renderPanel(id) {
  const view = $("content");
  view.innerHTML = empty("读取中…");
  if (page === "usage") {
    const r = await call("usage_stats", { days });
    if (id !== revision) return;
    const max = Math.max(1, ...r.daily.map((d) => d.tokens));
    view.innerHTML =
      '<div class="flex">' +
      [7, 14, 30]
        .map((n) => btn("days" + n, n + " 天", "", days === n ? "primary" : ""))
        .join("") +
      "</div>" +
      `<div class="metric">${num(r.totalTokens)} <small>Token · ${num(r.usageSessions)} 个有用量的会话</small></div>` +
      (r.totalTokens
        ? `<div class="chart">${r.daily.map((d) => `<div style="height:${(100 * d.tokens) / max}%" title="${esc(d.date)} · ${num(d.tokens)}"></div>`).join("")}</div><div class="flex muted">${esc(r.daily[0]?.date)}<span class="grow"></span>${esc(r.daily.at(-1)?.date)}</div>`
        : "") +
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
      btn("backupAll", "备份全部账户", "archive", "primary") +
      "<h3>本机备份</h3>" +
      (items
        .map((x) => {
          const a = accounts.find((a) => a.key === x.uid);
          return pair(
            (a ? label(a) : prefs.private ? "历史账户" : esc(mask(x.uid))) +
              "<small>" +
              esc(x.ts) +
              "</small>",
            num(x.file_count) +
              " 个文件 · " +
              (x.auth_included ? "含登录态" : "不含登录态"),
          );
        })
        .join("") || empty("暂无历史备份")) +
      "<h3>已移除账户</h3>" +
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
        .join("") || empty("回收站为空"));
  } else {
    view.innerHTML = [
      ["probe", "检查登录状态", "shield-check"],
      ["checkin", "全部账户签到", "calendar-check"],
      ["advanced-stats", "官方积分与会话关联", "chart-no-axes-column"],
      ["advanced-tools", "模型与自动化", "wrench"],
      ["advanced-health", "诊断与修复", "circle-alert"],
      ["advanced-memory", "AI 记忆", "archive"],
      ["advanced-pet", "宠物", "star"],
      ["advanced-settings", "客户端与数据设置", "settings-2"],
    ]
      .map(
        ([a, t, i]) =>
          `<div class="pair">${btn(a, t, i, "flat")}${icon("chevron-right")}</div>`,
      )
      .join("");
  }
}
function stopQR() {
  const old = session;
  session = null;
  if (old?.loginId)
    call("oauth_login_cancel", { loginId: old.loginId }).catch(() => {});
}
async function qrLogin(cn) {
  stopQR();
  const task = (session = {});
  modal(
    "添加账户",
    `<div class="actions">${btn("cn", "国内版", "", cn ? "primary" : "")}${btn("global", "国际版", "", cn ? "" : "primary")}</div><div id="qr"></div><p id="qrStatus">生成二维码中…</p>${btn(cn ? "cn" : "global", "刷新二维码", "refresh-cw")}`,
  );
  const status = $("qrStatus");
  try {
    const { data } = await call("oauth_login_start", { cn });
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
        session = null;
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
  if (k === "close") {
    dismiss();
    return;
  }
  if (k === "cn" || k === "global" || k === "add")
    return qrLogin(k !== "global");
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
        `<label class="flex"><input type="checkbox" id="migrate" ${read(toolKey).migrateSessions !== false ? "checked" : ""}>默认开启会话跟随</label><div class="actions">${btn("preferences", "保存", "", "primary")}</div>`,
    );
    $("theme").value = prefs.theme || "";
    return;
  }
  if (k === "preferences") {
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
  if (k in pages) {
    page = k;
    $("search").value = "";
    $("kind").value = "";
    notice();
    $("content").parentElement.scrollTop = 0;
    revision++;
    render();
    return;
  }
  if (k.startsWith("advanced-")) {
    if (prefs.private) {
      notice("旧版工具不支持隐私模式，请先关闭隐私模式。", true);
      return;
    }
    location.replace("advanced.html#" + k.slice(9));
    return;
  }
  if (k.startsWith("days")) {
    days = Number(k.slice(4));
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
    if (k === "reload") return await reload();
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
      const { summary: s } = await call("checkin_all");
      notice(`签到成功 ${s.ok} · 跳过 ${s.skipped} · 失败 ${s.fail}`, !!s.fail);
      await reload();
    }
    if (k === "probe") {
      notice("检查登录状态中…");
      const r = await call("preflight_accounts");
      page = "alerts";
      $("search").value = "";
      $("kind").value = "";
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
    if (k.startsWith("restore")) {
      const r = await call("restore_account", {
        uid: trash[Number(k.slice(7))].uid,
      });
      notice(r.restored ? "账户已还原。" : "没有可恢复的快照。", !r.restored);
      await reload();
    }
  } finally {
    busy = false;
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || busy) return;
  const row = b.closest("[data-id]");
  action(
    b.dataset.act,
    row ? accounts[Number(row.dataset.id)] : selected,
  ).catch(() => {
    dismiss();
    notice("操作未能确认完成，请重新加载并检查状态。", true);
  });
});
$("modal").addEventListener("cancel", stopQR);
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
    !$("bar").hidden &&
    !$("modal").open
  ) {
    e.preventDefault();
    $("search").focus();
    $("search").select();
  }
});
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
render();
reload();
