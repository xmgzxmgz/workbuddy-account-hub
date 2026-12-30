"use strict";
let centerTab = "",
  sourceKey = "",
  activeModel = null,
  pendingAction = null,
  centerData = {};
const panes = {
  conversations: {
    history: "对话历史",
    links: "跨账户关联",
    copy: "复制会话",
    memory: "AI 记忆",
  },
  models: {
    custom: "自定义模型",
    catalog: "内置参考模型",
    gateway: "本机网关",
  },
  maintenance: {
    health: "登录与续期",
    notices: "通知与守护",
    quota: "额度明细",
  },
  benefits: {
    daily: "每日签到",
    growth: "成长任务",
    travel: "宠物旅行",
    energy: "能量与盲盒",
  },
  tools: { clients: "客户端", checks: "诊断与修复", events: "操作记录" },
};
const toolbar = (...cells) =>
  '<div class="toolbar">' + cells.join("") + "</div>";
const command = (op, text, i = "", cls = "") => btn("hub:" + op, text, i, cls);
const primary = (op, text, i) => command(op, text, i, "primary");
const field = (id, text, v = "", type = "text") =>
  `<label>${text}<input id="${id}" type="${type}" value="${esc(v)}" autocomplete="off"></label>`;
const check = (id, t, v) =>
  `<label class="flex"><input id="${id}" type="checkbox" ${v ? "checked" : ""}>${t}</label>`;
const value = (id) => $(id).value.trim();
const entry = (t, s = "") =>
  "<b>" + t + "</b>" + (s ? "<small>" + s + "</small>" : "");
const section = (title, content) => "<h3>" + title + "</h3>" + content;
const list = (xs, fn, none = "暂无记录") =>
  xs?.length ? xs.map(fn).join("") : empty(none);
const stamp = (t) => new Date(t < 1e12 ? t * 1000 : t).toLocaleString("zh-CN");
const choice = (id, entries, cur) =>
  `<select id="${id}" aria-label="${id}">${entries.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
const chooser = (id, cur, rows = accounts) =>
  choice(
    id,
    rows.map((a) => [a.key, name(a) + " · " + form(a)]),
    cur,
  );
const resolveAccount = (x) => accounts.find((a) => a.key === (x.key || x.uid));
const accountText = (x) => {
  const a = resolveAccount(x);
  return a
    ? label(a)
    : prefs.private
      ? "其他账户"
      : esc(x.nickname || x.name || "历史账户");
};
const stateNames = {
  ok: "验证通过",
  expired: "已过期",
  expiring: "即将过期",
  revoked: "登录已失效",
  error: "检测失败",
  no_login: "未登录",
  unknown: "未确认",
};
const dayKey = () => new Date().toLocaleDateString("sv-SE");
const ckKey = "acc_hub_checkin_hist_v1";
function recordCheckins(rows = []) {
  const h = read(ckKey),
    t = dayKey();
  h[t] ??= { accounts: {} };
  for (const r of rows)
    if (r.uid)
      h[t].accounts[r.uid] = r.needs_relogin
        ? "relogin"
        : r.ok
          ? "ok"
          : r.skipped && !r.error
            ? "skipped"
            : "fail";
  localStorage.setItem(ckKey, JSON.stringify(h));
}
function balanceTrend(a) {
  const values = read("wbah_trend_" + a.key);
  if (!Array.isArray(values) || values.length < 2) return "";
  const rows = values.slice(-14),
    peak = Math.max(1, ...rows.map((x) => Number(x.remain)));
  return details(
    "余额变化 · 最近 " + rows.length + " 个记录日",
    '<div class="chart">' +
      rows
        .map(
          (x) =>
            '<div title="' +
            esc(x.date) +
            " · " +
            num(x.remain) +
            '" style="height:' +
            Math.max(1, (Number(x.remain) / peak) * 100) +
            '%"></div>',
        )
        .join("") +
      "</div>" +
      pair(esc(rows[0].date), esc(rows.at(-1).date)),
  );
}
function details(t, body) {
  return `<details><summary>${t}</summary>${body}</details>`;
}
function showConfirm(t, message, fn) {
  pendingAction = fn;
  modal(
    t,
    "<p>" +
      message +
      "</p>" +
      toolbar(btn("close", "取消"), primary("confirm", "确认")),
  );
}
function source() {
  return (
    accounts.find((a) => a.key === sourceKey) ||
    accounts.find((a) => a.key === current) ||
    accounts[0]
  );
}
async function saveFile(name, data) {
  const r = await call("save_export", { name, data });
  notice(r.cancelled ? "已取消保存" : "已保存到本机");
}
function csv(rows) {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map(
            (v) =>
              '"' +
              String(v ?? "")
                .replace(/^[=+@\-\t\r]/, "'$&")
                .replaceAll('"', '""') +
              '"',
          )
          .join(","),
      )
      .join("\r\n")
  );
}
async function renderCenter(id) {
  const tabs = panes[page],
    tab = (centerTab = Object.hasOwn(tabs, centerTab)
      ? centerTab
      : Object.keys(tabs)[0]);
  $("content").innerHTML =
    '<div class="subnav">' +
    Object.entries(tabs)
      .map(([k, v]) =>
        command("tab:" + k, v, "", tab === k ? "chosen" : "flat"),
      )
      .join("") +
    '</div><div id="pane" aria-live="polite">读取中…</div>';
  const el = $("pane"),
    data = {};
  centerData = data;
  try {
    const body = await centerBody(tab, data);
    if (id === revision) {
      el.innerHTML = body;
      if (tab === "history" && data.rows) sessionRows();
    }
  } catch {
    if (id === revision)
      el.innerHTML =
        empty("当前数据不可用，请检查登录状态或网络。") +
        command("tab:" + tab, "重新加载", "refresh-cw");
  }
}
async function centerBody(tab, d) {
  const a = source(),
    cfg = read(toolKey);
  if (tab === "history") {
    if (!a) return empty("暂无账户");
    const r = JSON.parse(
      await call("usage_summary", { uid: a.uid, limit: 500 }),
    );
    d.rows = r.conversations || [];
    return (
      toolbar(
        chooser("historyAccount", a.key),
        '<input type="search" id="findSession" placeholder="标题、模型或会话 ID">',
        choice("sessionModel", [
          ["", "全部模型"],
          ...[...new Set(d.rows.map((x) => x.model).filter(Boolean))].map(
            (v) => [v, v],
          ),
        ]),
        choice("sessionOrder", [
          ["recent", "最近活动"],
          ["tokens", "Token 从高到低"],
        ]),
        ...(prefs.private
          ? []
          : [command("csv", "导出列表"), command("json", "完整清单")]),
      ) + '<div id="sessionRows"></div>'
    );
  }
  if (tab === "links") {
    d.groups = (await call("session_links_list")).groups;
    return (
      toolbar(primary("scan", "扫描同名会话", "search")) +
      '<div id="candidates"></div>' +
      section(
        "已关联",
        list(d.groups, (g, i) =>
          pair(
            entry(
              prefs.private ? "关联组 " + (i + 1) : esc(g.title),
              g.members.length +
                " 个副本 · " +
                (g.inSync ? "已同步" : "待同步"),
            ),
            toolbar(
              command("sync:" + i, "同步"),
              command("unlink:" + i, "解除"),
            ),
          ),
        ),
      )
    );
  }
  if (tab === "copy") {
    const overview = await call("switch_overview");
    return (
      section("来源账户", chooser("copyFrom", current)) +
      section(
        "目标账户",
        chooser("copyTo", accounts.find((x) => x.uid !== a?.uid)?.key),
      ) +
      toolbar(primary("copy", "复制到目标账户")) +
      section(
        "本机会话数",
        list(
          accounts.filter(
            (x, i) => accounts.findIndex((y) => y.uid === x.uid) === i,
          ),
          (x) => pair(label(x), num(overview.counts?.[x.uid]?.visible || 0)),
        ),
      )
    );
  }
  if (tab === "memory") {
    if (prefs.private) return empty("隐私模式下已隐藏记忆正文");
    const r = await call("memory_all");
    return list(r.results, (x) => {
      const m = x.body?.data;
      return details(
        accountText(x),
        '<div class="prose">' +
          esc(
            m?.foryou_prompt ||
              m?.memory ||
              (x.error ? "无法读取" : "暂无记忆"),
          ) +
          "</div>",
      );
    });
  }
  if (tab === "custom") {
    const [r, c] = await Promise.all([
      window.__TAURI__.core.invoke("list_custom_models", {}),
      call("current_model").catch(() => null),
    ]);
    d.models = r.models || [];
    return (
      toolbar(
        primary("new", "添加模型", "plus"),
        command("restart", "重启 WorkBuddy", "refresh-cw"),
      ) +
      (c?.model_id ? pair("当前模型", esc(c.model_id)) : "") +
      list(
        d.models,
        (x, i) =>
          pair(
            entry(esc(x.name || x.id), esc(x.id)),
            toolbar(
              command("test:" + i, "测试"),
              command("edit:" + i, "编辑"),
              tool("hub:delete:" + i, "trash-2", "删除模型"),
            ),
          ),
        "尚未添加自定义模型",
      )
    );
  }
  if (tab === "catalog") {
    const rows = await call("official_models");
    return list(rows, (x) =>
      pair(
        esc(x.name || x.label || x.id || x),
        esc(x.vendor || x.provider || x.modelId || x.id || ""),
      ),
    );
  }
  if (tab === "gateway") {
    const r = await call("gateway_status");
    return (
      pair("本机服务", r.running ? "运行中" : "已停止") +
      (r.running
        ? pair("API 地址", "http://127.0.0.1:" + Number(r.port) + "/v1") +
          toolbar(command("stop", "停止服务"), command("copyUrl", "复制地址"))
        : toolbar(
            field("port", "监听端口", cfg.gwPort || 8787, "number"),
            primary("start", "启动服务"),
          ))
    );
  }
  if (tab === "health") {
    return (
      toolbar(
        btn("probe", "检查登录状态", "shield-check", "primary"),
        command("sweep", "续期临期账户"),
        command("renewAll", "批量续期"),
        command("login", "客户端登录页"),
      ) +
      list(accounts, (x, i) => {
        const s = states[x.key];
        return pair(
          entry(
            label(x),
            form(x) + (s?.last_verified ? " · " + stamp(s.last_verified) : ""),
          ),
          toolbar(
            esc(stateNames[s?.state] || (x.has_snapshot ? "已保存" : "未保存")),
            x.key !== current && x.has_snapshot
              ? command("renew:" + i, "续期")
              : "",
            btn("add", "扫码登录"),
          ),
        );
      })
    );
  }
  if (tab === "notices") {
    return (
      section(
        "账户维护",
        check("renewGuard", "自动续期非当前账户（7 天内到期）", cfg.autoRenew) +
          check(
            "writes",
            "允许签到、续期及成长操作",
            cfg.allowWrites !== false,
          ),
      ) +
      section(
        "通知",
        choice(
          "provider",
          [
            ["bark", "Bark"],
            ["wecom", "企业微信"],
          ],
          cfg.whKind,
        ) +
          field(
            "webhook",
            cfg.whUrl ? "已配置地址，留空保留" : "Webhook 地址",
            "",
            "password",
          ) +
          check("clearWebhook", "移除已保存的通知地址", false),
      ) +
      toolbar(primary("saveCfg", "保存"), command("notify", "发送测试"))
    );
  }
  if (tab === "quota") {
    return (
      toolbar(
        command("quotaCsv", "导出额度"),
        command("dailyReport", "复制日报"),
      ) +
      list(accounts, (x) => {
        const q = balance(x),
          p = quota.get(x.key)?.parsed?.packages || [];
        return details(
          label(x) + " · " + q.text,
          list(
            p,
            (y) =>
              pair(
                entry(esc(y.name || "积分包"), esc(y.deduction_end || "")),
                y.is_unlimited
                  ? "不限量"
                  : num(y.remain) + " 剩余 · " + num(y.used) + " 已用",
              ),
            "暂无分包信息",
          ),
        );
      })
    );
  }
  if (tab === "daily") {
    const h = read(ckKey),
      t = dayKey();
    return (
      toolbar(
        btn("checkin", "全部账户签到", "calendar-check", "primary"),
        command("invite", "查看邀请码"),
      ) +
      list(accounts, (x) => {
        const rec = h[t]?.accounts?.[x.key],
          n = Object.entries(h).filter(
            ([dt, rows]) =>
              dt.startsWith(t.slice(0, 7)) &&
              ["ok", "skipped"].includes(rows.accounts?.[x.key]),
          ).length;
        return pair(
          entry(label(x), "本月本机记录 " + n + " 天"),
          toolbar(
            ["ok", "skipped"].includes(rec)
              ? "已签到"
              : rec === "relogin"
                ? "需重新登录"
                : rec === "fail"
                  ? "未成功"
                  : "",
            x.has_snapshot
              ? command("check:" + accounts.indexOf(x), "签到")
              : "未保存",
          ),
        );
      })
    );
  }
  if (tab === "growth") {
    const r = await call("growth_tasks");
    d.tasks = r.tasks;
    return section(
      "已完成 " + r.done + " / " + r.total,
      list(r.tasks, (x, i) =>
        pair(
          entry(esc(x.title), esc(x.level_name)),
          x.status && x.status !== "available"
            ? command("claim:" + i, "领取")
            : "待完成",
        ),
      ),
    );
  }
  if (tab === "travel") {
    const [r, c] = await Promise.all([
      call("buddy_all_status"),
      call("buddy_config").catch(() => null),
    ]);
    d.pets = r.accounts;
    const b = c?.body?.data || c?.body || {},
      places = b.locations || b.config || [];
    const locs = Array.isArray(places)
      ? places.map((l) => [l.location_id ?? l.id, l.name || l.location_name])
      : [];
    return (
      toolbar(
        locs.length ? choice("location", locs) : "",
        locs.length ? command("travelAll", "批量派出") : "",
        command("collectAll", "批量领取"),
      ) +
      list(r.accounts, (x, i) =>
        pair(
          entry(
            accountText(x),
            esc(x.location || "") +
              (x.arrive_at ? " · " + stamp(x.arrive_at) : ""),
          ),
          x.error
            ? "无法读取"
            : x.state === "arrived"
              ? command("collect:" + i, "领取")
              : x.state === "idle"
                ? locs.length
                  ? command("travel:" + i, "派出")
                  : "休息中"
                : x.state === "traveling"
                  ? "旅行中"
                  : "未登录",
        ),
      )
    );
  }
  if (tab === "energy") {
    d.energy = (await call("pet_energy_all")).accounts;
    return list(d.energy, (x, i) =>
      pair(
        entry(
          accountText(x),
          x.has_login && !x.error
            ? "能量 " +
                num(x.energy_balance) +
                " · 每次 " +
                num(x.cost_per_open)
            : "无法读取",
        ),
        x.affordable ? command("draw:" + i, "开启盲盒") : "",
      ),
    );
  }
  if (tab === "clients") {
    const [c, e] = await Promise.all([
      call("clients_status"),
      call("get_exe_settings").catch(() => null),
    ]);
    return (
      list(
        c.clients?.filter((x) => x.installed),
        (x) =>
          pair(
            entry(esc(x.name || x.id), x.supported ? "支持切换" : "仅检测"),
            x.running ? "运行中" : "未运行",
          ),
        "未检测到客户端",
      ) +
      (navigator.userAgent.includes("Windows") && !prefs.private
        ? section(
            "WorkBuddy 启动路径",
            field("exe", "手动路径", e?.manual) +
              toolbar(
                command("browse", "选择文件"),
                command("saveExe", "保存路径"),
                command("clearExe", "自动检测"),
              ),
          )
        : "") +
      toolbar(
        command("restart", "启动或重启 WorkBuddy"),
        command("update", "检查更新"),
      )
    );
  }
  if (tab === "checks") {
    const r = await window.__TAURI__.core.invoke("contract_check", {});
    return (
      pair("客户端 " + esc(r.version), r.ok ? "结构正常" : "需检查") +
      (r.issues || [])
        .map((t) => '<p class="bad">' + esc(t) + "</p>")
        .join("") +
      toolbar(
        command("paths", "登录路径检查"),
        command("diagnostics", "诊断报告"),
        navigator.userAgent.includes("Mac")
          ? command("permissions", "系统权限")
          : "",
        command("repair", "修复分组与任务归属"),
      )
    );
  }
  if (tab === "events") {
    const r = await call("read_events", { limit: 80 });
    d.events = r.events;
    return (
      check("onlyFailed", "仅失败记录", false) +
      list(r.events, (x) =>
        pair(
          entry(esc(x.op), stamp(x.ts)),
          x.ok
            ? "完成"
            : "未成功" + (x.http ? " · HTTP " + Number(x.http) : ""),
        ),
      )
    );
  }
}

function modelEditor(m) {
  activeModel = m;
  const x = m || {};
  modal(
    m ? "编辑模型" : "添加模型",
    field("modelName", "显示名称", x.name) +
      field("modelId", "模型 ID", x.id) +
      field("endpoint", "API 地址", x.url, "url") +
      field("secret", m ? "API Key（留空保留）" : "API Key", "", "password") +
      details(
        "高级选项",
        field("provider", "提供商", x.provider) +
          field("modelLabel", "标签", x.label) +
          field("context", "上下文长度", x.contextWindow || 128000, "number") +
          field("max", "最大输出", x.maxTokens || 8192, "number") +
          check("reason", "推理", x.supportsReasoning) +
          check("image", "图片", x.supportsImages) +
          check("toolCall", "工具调用", x.supportsToolCall !== false),
      ) +
      '<p id="modelResult"></p>' +
      toolbar(command("try", "测试"), primary("saveModel", "保存")),
  );
  $("modelId").disabled = !!m;
}
async function centerAction(key) {
  const [op, index] = key.split(":"),
    d = centerData,
    i = Number(index),
    cfg = read(toolKey);
  if (op === "tab") {
    centerTab = index;
    notice();
    render();
    return;
  }
  if (op === "edit" && prefs.private) {
    notice("隐私模式下已隐藏模型配置。");
    return;
  }
  if (op === "resetSession") {
    $("findSession").value = $("sessionModel").value = "";
    sessionRows();
    return;
  }
  if (op === "new" || op === "edit") {
    modelEditor(d.models[i]);
    return;
  }
  if (op === "importVault" || op === "exportVault") {
    const importing = op === "importVault";
    modal(
      importing ? "导入账户库" : "加密导出账户库",
      (importing
        ? '<label>账户库文件<input type="file" id="file" accept=".json"></label>'
        : "") +
        field("pass", "加密口令", "", "password") +
        (importing ? "" : field("repeatPass", "再次输入口令", "", "password")) +
        '<p id="vaultError" class="bad"></p>' +
        toolbar(
          primary(
            importing ? "importNow" : "exportNow",
            importing ? "导入（跳过已有账户）" : "选择保存位置",
          ),
        ),
    );
    return;
  }
  const doIt = async (fn) => {
    $("dialogError")?.remove();
    busy = true;
    try {
      await fn();
    } catch {
      const msg = "操作未完成，请检查登录状态、网络或写入权限。";
      if ($("modal").open) {
        let err = $("dialogError");
        if (!err) {
          err = document.createElement("p");
          err.id = "dialogError";
          err.className = "bad";
          $("modal").append(err);
        }
        err.textContent = msg;
      } else notice(msg, true);
    } finally {
      busy = false;
    }
  };
  if (op === "confirm") {
    const task = pendingAction;
    pendingAction = null;
    dismiss();
    if (task) await doIt(task);
    return;
  }
  const operations = {
    login: [
      "打开登录页",
      "将备份当前登录态，清除本机当前登录并重启客户端。",
      "prepare_login_page",
    ],
    restart: [
      "启动客户端",
      "将调用本机 WorkBuddy 启动程序。",
      "restart_workbuddy",
    ],
    repair: [
      "修复本机分组",
      "将全部活跃分组和自动化归至当前账户，并合并同名分组。",
      "repair_spaces_now",
    ],
    slim: [
      "精简历史备份",
      "删除备份数据库中的自动化运行记录，不可撤销。",
      "slim_backups",
    ],
    purge: [
      "清空回收站",
      "永久删除回收站中的所有快照及历史，不可撤销。",
      "purge_trash",
    ],
    renew: [
      "续期账户",
      "将更新所选账户的登录快照。",
      "refresh_account",
      { uid: accounts[i]?.key },
    ],
    sweep: [
      "临期续期",
      "将尝试续期七天内到期的非当前账户。",
      "auto_refresh_sweep",
      { days: 7 },
    ],
    renewAll: [
      "批量续期",
      "检查并尝试续期非当前的临期或已吊销账户。",
      "refresh_all_accounts",
    ],
    delete: [
      "删除模型",
      "将从 WorkBuddy 模型配置中移除该模型。",
      "delete_custom_model",
      { id: d.models?.[i]?.id },
    ],
    sync: [
      "同步会话",
      "用组内最新正文更新落后的副本。",
      "session_links_sync",
      { groupId: d.groups?.[i]?.id },
    ],
    unlink: [
      "解除关联",
      "保留会话，只移除关联组。",
      "session_links_delete",
      { groupId: d.groups?.[i]?.id },
    ],
    create: [
      "关联同名会话",
      "仅建立关联，不同步正文。",
      "session_links_create",
      { title: d.candidates?.[i]?.title },
    ],
    travelAll: [
      "批量派出",
      "为可出发的账户提交旅行请求。",
      "buddy_all_depart",
      { locationId: $("location")?.value },
    ],
    collectAll: ["批量领取", "领取所有已到达的旅行奖励。", "buddy_all_claim"],
    draw: [
      "开启盲盒",
      "本次将使用能量开启一个盲盒。",
      "pet_draw_for",
      { uid: d.energy?.[i]?.uid, count: 1 },
    ],
  };
  if (op === "copy") {
    const fromKey = value("copyFrom"),
      toKey = value("copyTo");
    if (!fromKey || !toKey || fromKey.split("@")[0] === toKey.split("@")[0]) {
      notice("请选择两个不同身份。", true);
      return;
    }
    operations.copy = [
      "复制全部会话",
      "保留源会话，在目标账户新增副本。重复执行会产生多个副本。",
      "copy_sessions",
      { fromKey, toKey },
    ];
  }
  if (operations[op]) {
    const [t, msg, cmd, args] = operations[op];
    showConfirm(t, msg, async () => {
      notice("处理中…");
      const r = await call(cmd, args);
      const rows = r?.results;
      const fail = rows?.filter((x) => !x.ok && !x.skipped).length || 0;
      const report = rows
        ? " · 共 " + rows.length + " 项，失败 " + fail
        : r?.copied != null
          ? " · " + r.copied + " 条"
          : "";
      notice(t + "已执行" + report, !!fail);
      if (op === "sweep" && cfg.whUrl)
        await call("send_webhook", {
          kind: cfg.whKind,
          url: cfg.whUrl,
          title: "账户续期",
          body: report,
        }).catch(() => notice("续期已执行，通知未送达。", true));
      if (["renew", "sweep", "renewAll", "login"].includes(op)) await reload();
      else render();
    });
    return;
  }
  await doIt(async () => {
    if (op === "official") {
      $("official").textContent = "查询中…";
      const r = await call("official_usage_fetch", { days }).catch(() => null);
      if (!r) {
        $("official").textContent = "官方积分查询失败，请稍后重试。";
        return;
      }
      $("official").innerHTML = section(
        "官方消耗 · " + num(r.totalCredit) + " 积分",
        list(r.accounts, (x) =>
          pair(
            accountText(x),
            x.error
              ? "不可用"
              : num(x.credit) + " 积分 · " + num(x.requests) + " 次",
          ),
        ) + list(r.byModel, (x) => pair(esc(x.model), num(x.credit) + " 积分")),
      );
      return;
    }
    if (op === "usageExport") {
      const r = await call("usage_stats", { days });
      return saveFile(
        "usage.csv",
        csv([
          ["日期", "Token", "会话数"],
          ...r.daily.map((x) => [x.date, x.tokens, x.sessions]),
        ]),
      );
    }
    if (op === "csv" && !prefs.private)
      return saveFile(
        "sessions.csv",
        csv([
          ["标题", "模型", "Token", "积分"],
          ...d.filtered.map((x) => [x.title, x.model, x.used, x.credits]),
        ]),
      );
    if (op === "json" && !prefs.private)
      return saveFile(
        "sessions.json",
        await call("export_conversation_history", {
          uid: source().uid,
          includeDeleted: false,
          withUsage: true,
        }),
      );
    if (op === "quotaCsv")
      return saveFile(
        "quota.csv",
        csv([
          ["账户", "类型", "余额"],
          ...accounts.map((x) => [name(x), form(x), balance(x).text]),
        ]),
      );
    if (op === "dailyReport") {
      await navigator.clipboard.writeText(
        [
          dayKey(),
          ...accounts.map(
            (x) => name(x) + " · " + form(x) + " · " + balance(x).text,
          ),
        ].join("\n"),
      );
      notice("已复制账户日报。");
      return;
    }
    if (op === "scan") {
      d.candidates = (await call("session_links_scan")).candidates;
      $("candidates").innerHTML = list(
        d.candidates,
        (x, j) =>
          pair(
            entry(
              prefs.private ? "候选组 " + (j + 1) : esc(x.title),
              x.members.map(accountText).join(" / "),
            ),
            command("create:" + j, "关联"),
          ),
        "没有可关联的同名会话",
      );
      return;
    }
    if (op === "test") {
      const r = await call("test_custom_model", { model: d.models[i] });
      notice("连接成功 · " + num(r.ms) + " ms");
      return;
    }
    if (op === "try" || op === "saveModel") {
      $("modelResult").textContent = "";
      const model = {
        name: value("modelName") || value("modelId"),
        id: value("modelId"),
        url: value("endpoint"),
        apiKey: value("secret"),
        provider: value("provider"),
        label: value("modelLabel"),
        contextWindow: +value("context"),
        maxTokens: +value("max"),
        supportsToolCall: $("toolCall").checked,
        supportsImages: $("image").checked,
        supportsReasoning: $("reason").checked,
      };
      let url;
      try {
        url = new URL(model.url);
      } catch {}
      if (
        !url ||
        url.username ||
        url.password ||
        !Number.isSafeInteger(model.contextWindow) ||
        !Number.isSafeInteger(model.maxTokens) ||
        !model.id ||
        !/^https?:\/\//.test(model.url) ||
        model.contextWindow < 1 ||
        model.maxTokens < 1 ||
        (!model.apiKey && activeModel?.url !== model.url)
      ) {
        $("modelResult").textContent =
          "请检查模型、地址与长度。新增或更改地址需填写密钥。";
        return;
      }
      if (op === "try") {
        const r = await call("test_custom_model", { model });
        $("modelResult").textContent = "连接成功 · " + num(r.ms) + " ms";
        return;
      }
      if (activeModel)
        await call("update_custom_model", { id: activeModel.id, patch: model });
      else await call("add_custom_model", { model });
      dismiss();
      notice("模型已保存。");
      render();
      return;
    }
    if (op === "start" || op === "stop") {
      const port = Number($("port")?.value);
      if (
        op === "start" &&
        (!Number.isInteger(port) || port < 1 || port > 65535)
      ) {
        notice("端口应为 1 至 65535。", true);
        return;
      }
      await call(
        op === "start" ? "start_gateway" : "stop_gateway",
        op === "start" ? { port } : {},
      );
      render();
      return;
    }
    if (op === "copyUrl") {
      const r = await call("gateway_status");
      await navigator.clipboard.writeText("http://127.0.0.1:" + r.port + "/v1");
      notice("已复制地址。");
      return;
    }
    if (op === "saveCfg" || op === "notify") {
      const next = {
        ...cfg,
        autoRenew: $("renewGuard").checked,
        allowWrites: $("writes").checked,
        whKind: value("provider"),
        whUrl: $("clearWebhook").checked
          ? ""
          : value("webhook") || cfg.whUrl || "",
      };
      if (next.whUrl && !next.whUrl.startsWith("https://")) {
        notice("通知地址需使用 HTTPS。", true);
        return;
      }
      if (op === "notify") {
        if (!next.whUrl) {
          notice("请填写通知地址。", true);
          return;
        }
        await call("send_webhook", {
          kind: next.whKind,
          url: next.whUrl,
          title: "账户中枢",
          body: "测试通知",
        });
        notice("测试通知已发送。");
        return;
      }
      await call("write_tools_json", {
        cfg: JSON.stringify({
          allowWrites: next.allowWrites,
          autoRenew: next.autoRenew,
        }),
      });
      localStorage.setItem(toolKey, JSON.stringify(next));
      render();
      notice("已保存。");
      return;
    }
    if (op === "invite") {
      const r = await call("get_invite");
      modal(
        "邀请",
        pair("已邀请", num(r.invited_count || 0)) +
          (prefs.private ? "" : pair("邀请码", esc(r.invite_code))),
      );
      return;
    }
    if (op === "check") {
      const uid = accounts[i].key,
        r = await call("checkin_for", { uid });
      if (!r.skipped && r.status !== 200) throw Error("checkin");
      recordCheckins([{ ...r, uid, ok: true }]);
      notice(r.skipped ? "今天已签到。" : "签到已提交。");
      render();
      return;
    }
    if (op === "travel" || op === "collect" || op === "claim") {
      const r =
        op === "claim"
          ? await call("growth_task_claim", { taskId: d.tasks[i].task_id })
          : await call(
              op === "travel" ? "buddy_depart_for" : "buddy_claim_for",
              {
                uid: d.pets[i].uid,
                ...(op === "travel" ? { locationId: value("location") } : {}),
              },
            );
      notice(r.skipped ? "已跳过。" : "已提交。");
      render();
      return;
    }
    if (op === "browse") {
      $("exe").value = (await call("pick_workbuddy_exe")).path;
      return;
    }
    if (op === "saveExe" || op === "clearExe") {
      await call("save_exe_setting", {
        path: op === "clearExe" ? "" : value("exe"),
      });
      render();
      notice("启动路径已更新。");
      return;
    }
    if (op === "update") {
      const r = await call("check_update");
      notice(
        r.hasUpdate
          ? "发现新版本 " + r.latest
          : "当前版本 " + r.current + "，暂无更新。",
      );
      return;
    }
    if (op === "permissions") {
      const r = await call("macos_permissions");
      modal(
        "完全磁盘访问",
        pair("本机权限", r.fullDiskAccess ? "已授权" : "未确认") +
          command("privacySettings", "打开系统设置"),
      );
      return;
    }
    if (op === "privacySettings") {
      await call("open_privacy_settings");
      return;
    }
    if (op === "paths") {
      const r = await call("get_auth_path_report");
      modal(
        "登录路径",
        pair("安全写回", r.seal_ready ? "可用" : "未确认") +
          list(r.candidates, (x, j) =>
            pair(
              prefs.private ? "路径 " + (j + 1) : esc(x.path),
              x.path === r.active
                ? "当前"
                : x.has_token
                  ? "含登录态"
                  : "未登录",
            ),
          ),
      );
      return;
    }
    if (op === "diagnostics") {
      if (prefs.private) {
        notice("隐私模式下已隐藏诊断内容。");
        return;
      }
      const r = await call("diagnostic_bundle");
      modal(
        "诊断报告",
        '<div class="prose" id="report">' +
          esc(r) +
          "</div>" +
          command("copyReport", "复制报告"),
      );
      return;
    }
    if (op === "copyReport") {
      await navigator.clipboard.writeText($("report").innerText);
      dismiss();
      notice("诊断报告已复制。");
      return;
    }
    if (op === "storage") {
      const r = await call("storage_report");
      modal(
        "存储空间",
        Object.entries({
          vaultBytes: "快照",
          historyBytes: "备份",
          trashBytes: "回收站",
          workbuddyDbBytes: "会话库",
        })
          .map(([k, t]) => pair(t, num(r[k] / 1048576) + " MB"))
          .join("") +
          toolbar(command("slim", "精简备份"), command("purge", "清空回收站")),
      );
      return;
    }
    if (op === "importNow" || op === "exportNow") {
      const pass = $("pass").value;
      if (pass.length < 4) {
        $("vaultError").textContent = "口令至少需要 4 个字符。";
        return;
      }
      if (op === "exportNow" && pass !== $("repeatPass").value) {
        $("vaultError").textContent = "两次输入的口令不一致。";
        return;
      }
      if (op === "exportNow") {
        const r = await call("export_vault", { pass });
        dismiss();
        return saveFile("account-hub.json", r.blob);
      }
      const file = $("file").files[0];
      if (!file) {
        $("vaultError").textContent = "请选择账户库文件。";
        return;
      }
      const r = await call("import_vault", { pass, blob: await file.text() });
      dismiss();
      notice("已导入 " + r.imported + " 个，跳过 " + r.skipped + " 个。");
      await reload();
    }
  });
}
document.addEventListener("change", (e) => {
  if (e.target.id === "historyAccount") {
    sourceKey = e.target.value;
    render();
  }
});
function sessionRows() {
  const d = centerData,
    query = normalizeText(value("findSession")),
    model = value("sessionModel");
  const display = (x) =>
    prefs.private ? "对话 " + (d.rows.indexOf(x) + 1) : x.title || "未命名";
  d.filtered = d.rows.filter(
    (x) =>
      (!model || x.model === model) &&
      normalizeText(
        [display(x), x.model, prefs.private ? "" : x.id].join(" "),
      ).includes(query),
  );
  if (value("sessionOrder") === "tokens")
    d.filtered.sort((a, b) => b.used - a.used);
  $("sessionRows").innerHTML = section(
    "最近对话 · " + d.filtered.length + " / " + d.rows.length,
    list(
      d.filtered,
      (x) =>
        pair(
          entry(
            esc(display(x)),
            esc(x.model || "") +
              (x.last_activity_at ? " · " + stamp(x.last_activity_at) : ""),
          ),
          num(x.used || 0) + " Token",
        ),
      query || model ? "没有符合条件的对话" : "暂无对话",
    ) +
      (!d.filtered.length && (query || model)
        ? command("resetSession", "清除筛选")
        : ""),
  );
}
document.addEventListener("input", (e) => {
  if (e.target.id === "findSession") sessionRows();
});
document.addEventListener("change", (e) => {
  if (["sessionModel", "sessionOrder"].includes(e.target.id)) sessionRows();
  if (e.target.id === "onlyFailed") {
    let shown = 0;
    document.querySelectorAll("#pane .pair").forEach((el, i) => {
      el.hidden = e.target.checked && centerData.events[i].ok;
      if (!el.hidden) shown++;
    });
    $("noFailures")?.remove();
    if (!shown && centerData.events.length)
      $("pane").insertAdjacentHTML(
        "beforeend",
        '<div id="noFailures" class="empty">没有失败记录</div>',
      );
  }
});
