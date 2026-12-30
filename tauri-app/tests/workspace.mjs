import { chromium } from "playwright-core";
import { audit } from "./audit.mjs";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
const executablePath = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find(existsSync);
const browser = await chromium.launch({ executablePath });
try {
  const p = await browser.newPage({ viewport: { width: 1140, height: 760 } });
  p.setDefaultTimeout(6000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    window.calls = [];
    const accounts = [
      "Alex Chen",
      "产品设计",
      "个人开发",
      "测试环境",
      "演示账户",
      "研发团队",
    ].map((nickname, i) => ({
      key: "user000" + i,
      uid: "user000" + i,
      nickname,
      form: "personal",
      has_snapshot: i !== 4,
    }));
    Object.assign(accounts[1], {
      uid: accounts[0].uid,
      key: "user0000@1234",
      form: "enterprise",
      enterprise_id: "1234",
    });
    let current_key = accounts[0].key;
    window.__TAURI__ = {
      core: {
        Channel: class {},
        invoke: async (cmd, args) => {
          calls.push({ cmd, args });
          switch (cmd) {
            case "list_accounts":
              return { accounts, current_key };
            case "account_states":
              return { user0003: { state: "revoked" } };
            case "quota_all":
              if (window.deferQuota) {
                args.progress.onmessage({
                  key: "user0000",
                  ok: true,
                  parsed: { packages: [{ remain: 432 }] },
                });
                await new Promise((resolve) => (window.releaseQuota = resolve));
              }
              return {
                results: accounts.map((a, i) => ({
                  uid: a.key,
                  ok: a.has_snapshot,
                  credit: i === 1 ? 324 : null,
                  parsed: {
                    packages: [{ remain: [1280, 999, 320, 0, 0, 672][i] }],
                  },
                })),
              };
            case "clients_status":
              return {
                clients: [
                  {
                    name: "WorkBuddy",
                    installed: true,
                    running: true,
                    supported: true,
                  },
                ],
              };
            case "contract_check":
              return { ok: true, version: "5.13" };
            case "usage_summary":
              return JSON.stringify({
                conversations: [
                  {
                    id: "sample-id",
                    title: "Test session",
                    used: 850,
                    model: "Demo",
                  },
                ],
              });
            case "list_custom_models":
              return {
                models: [
                  { id: "demo", name: "Local", url: "http://localhost" },
                ],
              };
            case "official_models":
              return [{ name: "Demo", id: "demo" }];
            case "gateway_status":
              return { running: false };
            case "session_links_list":
              return {
                groups: [
                  { title: "Demo", id: "1", members: [{ name: "demo" }] },
                ],
              };
            case "switch_overview":
              return { key: current_key, counts: {}, running: true };
            case "memory_all":
              return {
                results: [
                  {
                    uid: "user0000",
                    body: { data: { memory: "Memory test" } },
                  },
                ],
              };
            case "growth_tasks":
              return {
                done: 1,
                total: 1,
                tasks: [{ task_id: 1, title: "Daily", status: "available" }],
              };
            case "buddy_all_status":
            case "pet_energy_all":
              return {
                accounts: [
                  {
                    uid: "user0000",
                    state: "idle",
                    has_login: true,
                    energy_balance: 1,
                    cost_per_open: 1,
                    affordable: 1,
                  },
                ],
              };
            case "buddy_config":
              return {
                body: { data: { locations: [{ id: "test", name: "City" }] } },
              };
            case "read_events":
              return { events: [{ ts: 1737000000, ok: true, op: "switch" }] };
            case "usage_stats":
              return {
                totalTokens: 600,
                usageSessions: 2,
                daily: [{ date: "12/01", tokens: 600 }],
                byAccount: [],
                byModel: [],
              };
            case "list_backups":
              return [
                {
                  uid: "user0000",
                  bytes: 1234567,
                  file_count: 4,
                  auth_included: true,
                  ts: "1798672212345",
                },
                {
                  uid: "user0002",
                  bytes: 789,
                  file_count: 1,
                  auth_included: false,
                  ts: "1798672345000",
                },
              ];
            case "list_ignored_accounts":
              return [];
            case "oauth_login_start":
              return {
                ok: true,
                data: {
                  loginId: args.cn ? "local" : "global",
                  qrContent: "demo",
                },
              };
            case "switch_account":
              if (window.rejectSwitch) throw "TARGET_REVOKED:demo";
              if (!args.allowUnverifiedWrite)
                throw "UNVERIFIED_WRITE:5.12|demo";
              if (!window.mismatch) current_key = args.uid;
              return { restart_workbuddy: true };
            default:
              return { ok: true };
          }
        },
      },
    };
  });
  await p.goto(new URL("../src/index.html", import.meta.url).href);
  const click = (k) =>
    p
      .locator('[data-act="' + k + '"]')
      .first()
      .click();
  const row = (i) => p.locator('[data-id="' + i + '"]');
  await audit(p, click, row);
  await row(1).waitFor();
  assert.deepEqual(
    await p.evaluate(() => [
      expires({ deduction_end: 1800000000 }),
      expires({ deduction_end: 1800000000000 }),
      expires({ deduction_end: "2027-01-15 08:00:00" }) ===
        new Date(2027, 0, 15, 8).getTime(),
      mask("1234"),
      mask("abcdef1234"),
    ]),
    [1800000000000, 1800000000000, true, "••••", "••••1234"],
  );
  for (const mode of ["light", "dark"]) {
    const ratios = await p.evaluate((mode) => {
      document.documentElement.dataset.theme = mode;
      const css = getComputedStyle(document.documentElement);
      const lum = (k) =>
        css
          .getPropertyValue("--" + k)
          .trim()
          .slice(1)
          .replace(/^(.)(.)(.)$/, "$1$1$2$2$3$3")
          .match(/../g)
          .reduce((n, s, i) => {
            const x = parseInt(s, 16) / 255;
            return (
              n +
              [0.2126, 0.7152, 0.0722][i] *
                (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
            );
          }, 0);
      const ratios = ["dim", "accent", "text", "warn"].flatMap((f) =>
        ["bg", "rail", "soft"].map((b) => {
          const a = lum(f),
            c = lum(b);
          return (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05);
        }),
      );
      theme();
      return ratios;
    }, mode);
    console.log(mode, "min text contrast", Math.min(...ratios).toFixed(2));
    assert(Math.min(...ratios) >= 4.5);
  }
  assert.match(await row(1).innerText(), /324 信用/);
  assert.doesNotMatch(await row(1).innerText(), /999/);
  await p.evaluate(() => {
    window.deferQuota = true;
  });
  await click("reload");
  await row(0).getByText("432 积分").waitFor();
  assert.equal(await p.evaluate(() => busy), false);
  await click("stars");
  await p.evaluate(() => {
    window.deferQuota = false;
    window.releaseQuota();
  });
  await p.waitForFunction(() => !loading);
  await click("all");
  await row(1).locator("[data-act=one]").click();
  assert.deepEqual(
    await p.evaluate(
      () => calls.filter((x) => x.cmd === "quota_all").at(-1).args.keys,
    ),
    ["user0000@1234"],
  );
  await row(1).locator("[data-act=detail]").click();
  await p.fill("#note", "说明搜索");
  await click("compare");
  assert.match(await p.innerText("#comparison"), /324 信用/);
  await click("save");
  await p.fill("#search", "说明搜索");
  assert.equal(await p.locator("[data-id]").count(), 1);
  await click("reset");
  await p.evaluate(() => {
    quota.set(accounts[5].key, { ok: true, parsed: { hasUnlimited: true } });
    quota.set(accounts[3].key, { ok: false, permission_denied: true });
    renderList();
  });
  assert.match(await row(3).innerText(), /无读取权限/);
  for (const order of ["low", "balance"]) {
    await p.selectOption("#order", order);
    assert.deepEqual(
      await p
        .locator("[data-id]")
        .evaluateAll((els) => els.slice(-2).map((el) => el.dataset.id)),
      ["3", "4"],
    );
  }
  await p.selectOption("#order", "default");
  await click("alerts");
  await click("failedOnly");
  assert.deepEqual(
    await p.evaluate(
      () => calls.filter((x) => x.cmd === "quota_all").at(-1).args.keys,
    ),
    ["user0003"],
  );
  await click("all");
  await click("reload");
  await p.waitForFunction(() => !loading);
  await row(1).locator("[data-act=star]").click();
  await p.mouse.move(2, 2);
  if (process.env.HUB_SHOT) await p.screenshot({ path: process.env.HUB_SHOT });
  await p.fill("#search", "ＡＬＥＸ chen");
  assert.equal(await p.locator("[data-id]").count(), 1);
  await click("reset");
  for (const [v, n] of [
    ["ready", 5],
    ["missing", 1],
    ["login", 2],
    ["empty", 1],
    ["soon", 0],
  ]) {
    await p.selectOption("#condition", v);
    assert.equal(await p.locator("[data-id]").count(), n, v);
  }
  await click("reset");
  await p.selectOption("#order", "low");
  assert.equal(
    await p.locator("[data-id]").last().getAttribute("data-id"),
    "4",
  );
  await p.selectOption("#order", "default");
  await click("settings");
  await p.selectOption("#density", "compact");
  await p.selectOption("#theme", "dark");
  await click("preferences");
  assert.equal(await p.getAttribute("body", "data-density"), "compact");
  if (process.env.HUB_SHOT)
    await p.screenshot({ path: process.env.HUB_SHOT + ".dark.png" });
  await click("settings");
  await p.selectOption("#density", "normal");
  await p.selectOption("#theme", "light");
  await click("preferences");
  await p.evaluate(() => {
    window.longTest = accounts[0].nickname;
    accounts[0].nickname = "VeryLongAccountName".repeat(15);
    render();
  });
  assert.equal(
    await row(0).locator(".name").getAttribute("title"),
    "VeryLongAccountName".repeat(15),
  );
  for (const width of [980, 390, 1360]) {
    await p.setViewportSize({ width, height: 700 });
    assert(await row(3).locator(".bad").isVisible());
    assert(
      await p.evaluate(() =>
        ["main", "body", "#bar", "#content"].every((sel) => {
          const el = document.querySelector(sel);
          return el.scrollWidth <= el.clientWidth + 1;
        }),
      ),
      "overflow " + width,
    );
  }
  await p.evaluate(() => {
    accounts[0].nickname = window.longTest;
    render();
  });
  await click("stars");
  assert.equal(await p.locator("[data-id]").count(), 1);
  await click("detail");
  await p.fill("#alias", "Demo <script>");
  await p.fill("#tags", "标签甲");
  await click("save");
  await click("all");
  await p.fill("#search", "标签甲");
  assert.equal(await p.locator("[data-id]").count(), 1);
  await click("privacy");
  assert.doesNotMatch(await p.locator("body").innerText(), /Alex|Demo|标签甲/);
  await click("privacy");
  await click("alerts");
  assert.equal(await p.locator("[data-id]").count(), 2);
  await click("usage");
  await p.getByText("600", { exact: false }).first().waitFor();
  await click("backup");
  await p.waitForSelector("#onlyAuth");
  assert.match(await p.innerText("#backupList"), /789 B/);
  await p.check("#onlyAuth");
  assert.equal(await p.locator("#backupList .pair").count(), 1);
  await click("backupTrash");
  await p.getByText("回收站为空").waitFor();
  await click("hub:exportVault");
  await p.fill("#pass", "test");
  await p.fill("#repeatPass", "miss");
  await click("hub:exportNow");
  await p.getByText(/口令不一致/).waitFor();
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#pass").count(), 0);
  await click("hub:importVault");
  await p.fill("#pass", "test");
  await click("hub:importNow");
  await p.getByText("请选择账户库文件。").waitFor();
  await click("close");
  await click("all");
  await click("add");
  await p.waitForSelector("#qr svg");
  await click("global");
  await click("close");
  assert.equal(
    await p.evaluate(
      () => calls.filter((c) => c.cmd === "oauth_login_cancel").length,
    ),
    2,
  );
  const start = async (i) => {
    await row(i).locator("[data-act=switch]").click();
    await p.waitForSelector("#preview .pair");
    if (i === 1) assert(await p.isDisabled("#follow"));
    await click("go");
  };
  await start(1);
  await click("retry");
  assert.match(
    await p.innerText("#status"),
    /正在核对登录身份和会话归属|已核对/,
  );
  await p.waitForFunction(() =>
    document.querySelector("#status").innerText.includes("已核对"),
  );
  assert.deepEqual(
    await p.evaluate(() =>
      calls.filter((c) => c.cmd === "switch_account").map((c) => c.args),
    ),
    [false, true].map((allowUnverifiedWrite) => ({
      uid: "user0000@1234",
      allowUnverifiedWrite,
      migrateSessions: false,
    })),
  );
  await p.evaluate(() => (window.rejectSwitch = true));
  await start(2);
  await p.getByText(/登录已失效/).waitFor();
  assert.equal(
    await p.evaluate(
      () =>
        calls.filter((c) => c.cmd === "switch_account").at(-1).args
          .migrateSessions,
    ),
    true,
  );
  await p.evaluate(() => {
    window.rejectSwitch = false;
    window.mismatch = true;
  });
  await start(2);
  await click("retry");
  await p.getByText(/与目标不符/).waitFor();
  for (const [group, tabs] of Object.entries({
    conversations: ["history", "links", "copy", "memory"],
    models: ["custom", "catalog", "gateway"],
    maintenance: ["health", "notices", "quota"],
    benefits: ["daily", "growth", "travel", "energy"],
    tools: ["clients", "checks", "events"],
  })) {
    await click(group);
    for (const t of tabs) {
      await click("hub:tab:" + t);
      await p.waitForFunction(
        () => !document.querySelector("#pane").innerText.includes("读取中"),
      );
      const text = await p.locator("#pane").innerText();
      assert(
        text.length > 0 && !/不可用，请检查|undefined|NaN/.test(text),
        t + ":" + text,
      );
      if (t === "custom") {
        await click("hub:edit:0");
        assert.equal(await p.inputValue("#modelId"), "demo");
        await click("close");
      }
      if (t === "history") {
        await p.fill("#findSession", "sample-id");
        assert.equal(await p.locator("#pane .pair:visible").count(), 1);
        await p.fill("#findSession", "nomatch");
        assert.equal(await p.locator("#pane .pair:visible").count(), 0);
      }
      if (t === "health" && process.env.HUB_SHOT)
        await p.screenshot({ path: process.env.HUB_SHOT + ".health.png" });
    }
  }
  await click("all");
  await row(1).waitFor();
  assert.deepEqual(errors, []);
  console.log("Workspace flows passed");
} finally {
  await browser.close();
}
