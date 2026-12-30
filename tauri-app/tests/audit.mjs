import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

export async function audit(p, click, row) {
  const txt = (s) => p.innerText(s);
  const attr = (s, k) => p.getAttribute(s, k);
  const file = (s) => readFileSync(new URL("../" + s, import.meta.url));
  const version = JSON.parse(file("package.json")).version;
  // 1-10: real assets, including encoded dimensions and container signatures.
  const icon = (n) => file("src-tauri/icons/" + n);
  for (const n of [32, 128]) {
    const buf = icon(n + "x" + n + ".png");
    assert.equal(buf.readUInt32BE(16), n);
    assert.equal(buf.readUInt32BE(20), n);
  }
  assert.match(String(file("src/mark.svg")), /<svg/);
  assert.equal(icon("icon.ico").readUInt16LE(2), 1);
  assert(icon("icon.ico").readUInt16LE(4) > 1);
  assert.equal(icon("icon.icns").subarray(0, 4).toString(), "icns");
  assert(
    await p.evaluate(
      () => document.querySelector(".brand img").naturalWidth > 0,
    ),
  );
  assert.match(await txt(".brand"), /Account Hub\s*WorkBuddy/);
  await p.setViewportSize({ width: 980, height: 420 });
  await click("settings");
  assert.match(await txt("#modal"), /默认跟随会话.*搬移/);
  assert((await txt("#modal")).includes(version));
  await p.selectOption("#density", "compact");
  await click("preferences");
  await p.reload();
  await row(1).waitFor();
  await p.waitForFunction(() => !loading);
  assert.equal(await attr("body", "data-density"), "compact");
  await p.setViewportSize({ width: 1140, height: 760 });
  await click("settings");
  await p.selectOption("#density", "normal");
  await click("preferences");
  assert.equal(await row(1).locator(".name").getAttribute("title"), "产品设计");
  // 11-30 and keyboard preservation.
  assert.equal(await txt("[data-act=alerts] small"), "2");
  await row(1).locator("[data-act=star]").press("Space");
  assert(
    await row(1)
      .locator("[data-act=star]")
      .evaluate((el) => el === document.activeElement),
  );
  assert.equal(await txt("[data-act=stars] small"), "1");
  await p.fill("#search", "研发");
  assert.equal(await txt("#count"), "1 / 6");
  await click("reset");
  await row(1).locator("[data-act=detail]").click();
  await p.fill("#alias", "Alias");
  await p.fill("#tags", "One，One,Two");
  await click("save");
  assert.match(await row(1).innerText(), /企业版.*••••.*One · Two/);
  assert.doesNotMatch(await row(0).innerText(), /Alias|One/);
  await row(1).locator("[data-act=detail]").click();
  assert.match(await txt("#modal"), /产品设计/);
  await click("close");
  await p.evaluate(() => {
    edit(accounts[1], { star: false, alias: "", tags: [] });
    edit(accounts[5], { last: Date.now() });
    quota.set(accounts[2].key, {
      ok: true,
      parsed: {
        packages: [
          {
            name: "Later",
            remain: 1,
            deduction_end: Date.now() + 86400000 * 5,
          },
          { name: "Soon", remain: 2, deduction_end: Date.now() + 86400000 },
        ],
      },
    });
    quota.set(accounts[3].key, {
      ok: true,
      parsed: { packages: [{ remain: null }] },
    });
    renderList();
  });
  await p.selectOption("#order", "recent");
  assert.equal(
    await p.locator("[data-id]").first().getAttribute("data-id"),
    "5",
  );
  await row(5).locator("[data-act=detail]").click();
  assert.match(await txt("#modal"), /最近切换/);
  await click("close");
  await p.selectOption("#order", "default");
  // 31-40, including time formats covered in workspace.mjs.
  assert.match(await row(0).innerText(), /已保存/);
  assert.match(await row(3).innerText(), /未取得/);
  assert.match(await row(2).innerText(), /即将到期/);
  assert.equal(await row(2).locator(".bad svg").count(), 1);
  await p.selectOption("#condition", "soon");
  assert.equal(await p.locator("[data-id]").count(), 1);
  await row(2).locator("[data-act=detail]").click();
  assert.match(await txt("#modal"), /Soon[\s\S]*到期[\s\S]*Later/);
  await click("close");
  await click("reset");
  await p.evaluate(() => {
    window.baseInvoke = window.__TAURI__.core.invoke;
    window.overrides = {};
    window.__TAURI__.core.invoke = (cmd, args) =>
      overrides[cmd] ? overrides[cmd](args) : baseInvoke(cmd, args);
    overrides.switch_overview = () => ({
      key: current,
      running: false,
      counts: {
        user0000: { visible: 12, total: 14 },
        user0002: { visible: 3, total: 4 },
      },
    });
  });
  // 41-49. A changed source must prevent writes even on double click.
  await row(2).locator("[data-act=switch]").click();
  await p.waitForSelector("#preview .pair");
  assert.match(
    await txt("#preview"),
    /来源[\s\S]*个人版[\s\S]*12 条对话[\s\S]*目标[\s\S]*3 条对话[\s\S]*未运行[\s\S]*一并带回/,
  );
  await p.evaluate(() => {
    overrides.list_accounts = () =>
      new Promise(
        (resolve) =>
          (window.finishCheck = () =>
            resolve({ accounts, current_key: "other" })),
      );
    const b = document.querySelector("[data-act=go]");
    b.click();
    b.click();
  });
  assert.match(await txt("#status"), /正在检查/);
  assert(await p.evaluate(() => document.body.classList.contains("working")));
  await p.evaluate(() => {
    delete overrides.list_accounts;
    finishCheck();
  });
  await p.waitForFunction(() => !busy && !loading);
  assert.match(await txt("#status"), /已取消切换/);
  assert.equal(
    await p.evaluate(
      () => calls.filter((x) => x.cmd === "switch_account").length,
    ),
    0,
  );
  await click("quiet");
  assert.equal(await txt("#status"), "");
  await p.evaluate(() => {
    delete overrides.switch_overview;
    overrides.list_ignored_accounts = () => [
      { nickname: "Archive", uid: "demo", restorable: true },
    ];
  });
  // 51-60.
  await click("backup");
  await p.selectOption("#backupWho", "1");
  assert.equal(await p.locator("#backupList .pair").count(), 1);
  assert.doesNotMatch(await txt("#backupList"), /1798672345000/);
  await p.check("#onlyAuth");
  assert.match(await txt("#backupList"), /没有符合条件/);
  await click("backupTrash");
  await click("restore0");
  assert.match(await txt("#modal"), /Archive/);
  await p.keyboard.press("Escape");
  assert(await p.evaluate(() => pendingAction === null));
  await p.evaluate(() => delete overrides.list_ignored_accounts);
  // 61-70.
  await click("usage");
  await click("days30");
  await p.waitForSelector(".chart div");
  assert.match(await txt("#content"), /日均 20 Token.*峰值 12\/01/);
  await p.focus(".chart div");
  assert.match(
    await p
      .locator(".chart div")
      .evaluate((el) => getComputedStyle(el, "::before").content),
    /600/,
  );
  await p.click("#content summary");
  assert.match(await txt("#content details"), /600/);
  assert.equal(await p.evaluate(() => read(prefsKey).days), 30);
  await p.evaluate(
    () =>
      (overrides.usage_stats = () => ({
        totalTokens: 0,
        daily: [],
        byModel: [],
        byAccount: [],
      })),
  );
  await click("days7");
  await p.getByText("所选期间暂无用量").waitFor();
  await p.evaluate(() => {
    delete overrides.usage_stats;
    overrides.usage_summary = () =>
      JSON.stringify({
        conversations: [
          { title: "Small", model: "M", used: 1 },
          { title: "Large", model: "N", used: 999 },
        ],
      });
  });
  await click("conversations");
  await p.selectOption("#sessionOrder", "tokens");
  assert.match(await txt("#sessionRows"), /Large[\s\S]*Small/);
  await p.selectOption("#sessionModel", "M");
  assert.match(await txt("#sessionRows"), /1 \/ 2/);
  await p.fill("#findSession", "zz");
  await click("hub:resetSession");
  assert.match(await txt("#sessionRows"), /2 \/ 2/);
  await p.keyboard.press("Control+f");
  assert(await p.evaluate(() => document.activeElement.id === "findSession"));
  // 71-83.
  await p.evaluate(() => notice("Secret"));
  await click("privacy");
  assert.equal(await attr("[data-act=privacy]", "aria-pressed"), "true");
  assert.equal(await txt("#status"), "");
  await p.waitForSelector("#findSession");
  assert.equal(
    await p.locator("[data-act='hub:csv'],[data-act='hub:json']").count(),
    0,
  );
  await click("all");
  assert.equal(await attr("[data-act=all]", "aria-current"), "page");
  await p.keyboard.press("Control+f");
  assert(await p.evaluate(() => document.activeElement.id === "search"));
  await p.fill("#search", "Alex");
  assert.equal(await p.locator("[data-id]").count(), 0);
  await click("privacy");
  await p.evaluate(() => {
    delete overrides.usage_summary;
    quota.set(accounts[1].key, { ok: false, kind: "session_dead" });
    renderList();
  });
  await row(1).locator("[data-act=relogin]").click();
  await p.waitForSelector("#qr svg");
  assert.equal(
    await p.evaluate(
      () => calls.findLast((x) => x.cmd === "oauth_login_start").args.expected,
    ),
    "user0000@1234",
  );
  await p.keyboard.press("Escape");
  assert(
    await p.evaluate(
      () => session === null && calls.at(-1).cmd === "oauth_login_cancel",
    ),
  );
  await p.evaluate(() => {
    overrides.oauth_login_poll = () => ({ done: true, mismatch: true });
  });
  await row(1).locator("[data-act=relogin]").click();
  await click("global");
  await p.getByText(/账户或身份类型不符/).waitFor();
  assert.equal(
    await p.evaluate(
      () => calls.findLast((x) => x.cmd === "oauth_login_start").args.expected,
    ),
    "user0000@1234",
  );
  await click("close");
  await p.evaluate(() => {
    delete overrides.oauth_login_poll;
    calls.length = 0;
  });
  // 84-90
  await click("models");
  assert.match(await txt("#content"), /内置参考模型/);
  await click("hub:edit:0");
  await p.click("#modal summary");
  for (const v of ["-1", "0", "1.5"]) {
    await p.fill("#max", v);
    await click("hub:try");
    assert.match(await txt("#modelResult"), /请检查/);
  }
  await p.fill("#max", "100");
  await p.fill("#endpoint", "http://demo:test@localhost");
  await p.fill("#secret", "sample");
  await click("hub:try");
  assert.match(await txt("#modelResult"), /请检查/);
  assert.equal(
    await p.evaluate(
      () => calls.filter((c) => c.cmd === "test_custom_model").length,
    ),
    0,
  );
  await p.fill("#endpoint", "http://localhost");
  await p.evaluate(() => {
    overrides.test_custom_model = () => {
      throw Error("offline");
    };
  });
  await click("hub:try");
  await p.waitForSelector("#dialogError");
  assert.equal(await p.inputValue("#max"), "100");
  await p.evaluate(() => {
    overrides.test_custom_model = () => ({ ms: 14 });
  });
  await click("hub:try");
  assert.match(await txt("#modelResult"), /14 ms/);
  assert.equal(await p.locator("#dialogError").count(), 0);
  await click("close");
  await click("hub:tab:gateway");
  for (const v of ["0", "65536", "1.5"]) {
    await p.fill("#port", v);
    await click("hub:start");
    assert.match(await txt("#status"), /65535/);
  }
  assert.equal(
    await p.evaluate(
      () => calls.filter((c) => c.cmd === "start_gateway").length,
    ),
    0,
  );
  await p.evaluate(() => {
    overrides.read_events = () => ({
      events: [
        { op: "Good", ok: true, ts: 1 },
        { op: "Bad", ok: false, ts: 2 },
      ],
    });
  });
  await click("tools");
  await click("hub:tab:events");
  await p.check("#onlyFailed");
  assert.match(await txt("#pane"), /Bad/);
  assert.doesNotMatch(await txt("#pane"), /Good/);
  // 91-97
  await p.evaluate(() => {
    overrides.usage_stats = () =>
      new Promise(
        (resolve) =>
          (window.doneUsage = () =>
            resolve({ daily: [], totalTokens: 0, byModel: [], byAccount: [] })),
      );
  });
  await click("usage");
  await click("all");
  await p.evaluate(() => doneUsage());
  await row(0).waitFor();
  await p.evaluate(() => {
    initialized = false;
    accounts = [];
    overrides.list_accounts = () =>
      new Promise(
        (_, reject) => (window.rejectList = () => reject(Error("offline"))),
      );
    void reload();
    render();
  });
  assert.match(await txt("#content"), /读取账户中/);
  await p.evaluate(() => {
    delete overrides.list_accounts;
    rejectList();
  });
  await p.click("#content [data-act=reload]");
  await row(1).waitFor();
  for (const v of [
    JSON.parse(file("package-lock.json")).packages[""].version,
    JSON.parse(file("src-tauri/tauri.conf.json")).version,
  ])
    assert.equal(v, version);
  assert(
    String(file("src-tauri/Cargo.toml")).includes(
      'version = "' + version + '"',
    ),
  );
  assert(
    String(file("src-tauri/Cargo.lock")).includes(
      'name = "workbuddy-account-hub"\nversion = "' + version + '"',
    ),
  );
  assert.equal(
    await p.evaluate(() => accounts.every((a) => a.key.startsWith("user000"))),
    true,
  );
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await row(1).waitFor();
  await p.waitForFunction(() => !loading);
  console.log("Audit scenarios passed");
}
