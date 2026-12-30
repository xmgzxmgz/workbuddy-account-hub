import { chromium } from "playwright-core";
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
        invoke: async (cmd, args) => {
          calls.push({ cmd, args });
          switch (cmd) {
            case "list_accounts":
              return { accounts, current_key };
            case "account_states":
              return { user0003: { state: "revoked" } };
            case "quota_all":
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
                  { title: "Test session", used: 850, model: "Demo" },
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
  await row(1).waitFor();
  assert.match(await row(1).innerText(), /324 信用/);
  assert.doesNotMatch(await row(1).innerText(), /999/);
  await row(1).locator("[data-act=star]").click();
  if (process.env.HUB_SHOT) await p.screenshot({ path: process.env.HUB_SHOT });
  for (const width of [980, 390, 1360]) {
    await p.setViewportSize({ width, height: 700 });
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
  await p.getByText("回收站为空").waitFor();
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
    await click("go");
  };
  await start(1);
  await click("retry");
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
      migrateSessions: true,
    })),
  );
  await p.evaluate(() => (window.rejectSwitch = true));
  await start(2);
  await p.getByText(/登录已失效/).waitFor();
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
