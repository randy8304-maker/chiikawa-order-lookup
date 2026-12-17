// 執行 node tests/admin-browser.cjs。需可載入 playwright-core 並已安裝 Chrome。
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const fixture = require("./admin-fixture.cjs");

async function checkNavigation(page) {
  const tab = id => page.click('[aria-controls="' + id + '"]');
  const coordinates = () => page.evaluate(() => {
    const nodes = document.querySelectorAll(".brand, .brand-avatar, #operator-avatar, #operator, #logout, .tabs button");
    return Array.from(nodes, node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    });
  });
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await page.waitForSelector("#workspace");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter), "stable");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), "scroll");
  for (const width of [320, 390, 560, 761, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const start = await coordinates();
    assert.equal(start.length, 8);
    for (const id of ["reports", "settings", "entry"]) {
      await tab(id);
      assert.deepEqual(await coordinates(), start, width + "px " + id);
      assert.ok(await noOverflow(), width + "px overflow on " + id);
    }
  }
}

async function checkOrderReports(page) {
  const tab = id => page.click('[aria-controls="' + id + '"]');
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await page.fill("#buyer-ids", "Alice,小白");
  await page.fill("#create-order [name=month]", "2026-12");
  await page.fill("#create-order [name=batchName]", "12/18 吉伊卡哇");
  await page.fill("#items [name=name]", "兔兔吊飾");
  await page.fill("#items [name=quantity]", "3");
  await page.fill("#items [name=amount]", "550");
  await page.fill("#items [name=deposit]", "150");
  await page.click("#add-item");
  await page.locator("#items [name=name]").last().fill("小八貓玩偶");
  await page.locator("#items [name=amount]").last().fill("400");
  await page.click("#create-order [type=submit]");
  await page.waitForSelector("#receipt");
  assert.match(await page.textContent("#summary"), /12\/18 吉伊卡哇/);
  await tab("reports");
  await page.fill("#buyer-filter input", "ALICE");
  const search = () => page.click("#query-orders [type=submit]");
  await search();
  await page.waitForSelector("#report-result tbody");
  assert.equal(await page.locator("#report-result tbody tr").count(), 2);
  assert.match(await page.textContent(".report-summary"), /Alice.*950.*150.*800/);
  assert.match(await page.textContent("#report-result tbody"), /12\/18 吉伊卡哇/);
  await page.click('[data-mode="batch"]');
  assert.equal(await page.locator("#report-result table").count(), 0);
  await search();
  await page.waitForSelector("#query-orders .notice.error");
  await page.fill("#batch-filter [name=month]", "2026-12");
  await page.fill("#batch-filter [name=batchName]", "吉伊");
  await search();
  await page.waitForSelector("#report-result tbody");
  assert.equal(await page.locator("#report-result table").count(), 2);
  assert.match(await page.textContent(".report-summary"), /1,900.*300.*1,600.*2 位.*8 件/);
  assert.match(await page.textContent("#report-result tbody"), /兔兔吊飾6.*1,100/);
  for (const width of [1280, 761, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await noOverflow(), width + "px batch report");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.equal(await page.locator(".mast").evaluate(node => node.getBoundingClientRect().top), 0);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.fill("#batch-filter [name=batchName]", "無符合批次");
  await search();
  await page.waitForSelector('#query-orders .notice:text("查無符合")');
  assert.equal(await page.locator("#report-result table").count(), 0);
  await tab("settings");
}

async function check(browser) {
  const { post, sheets } = fixture();
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const origin = "http://localhost:9999";
  const errors = [];
  let failSave = false;
  let saves = 0;
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api") {
      assert.equal(request.method(), "POST");
      assert.equal(request.resourceType(), "fetch");
      assert.match(request.headers()["content-type"], /^application\/x-www-form-urlencoded/);
      const params = Object.fromEntries(new URLSearchParams(request.postData()));
      if (params.action === "save_avatar") {
        saves++;
        if (failSave) return route.fulfill({ status: 405, body: "Not Allowed" });
      }
      return route.fulfill({ json: post(params) });
    }
    if (request.method() !== "GET") {
      errors.push("Unexpected POST " + url.pathname);
      return route.fulfill({ status: 405 });
    }
    if (url.pathname === "/config.js") {
      return route.fulfill({ contentType: "application/javascript", body: 'const ORDER_CONFIG = { apiUrl: "/api" };' });
    }
    return route.fulfill({ path: path.join(__dirname, "..", url.pathname) });
  });

  const username = page.locator("#login [name=username]");
  const password = page.locator("#login [name=password]");
  const remember = page.locator("#remember-password");
  const saved = () => page.evaluate(() => localStorage.getItem("genki.admin.password"));
  await page.goto(origin + "/order.html");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
  assert.equal(await remember.isChecked(), false);
  await username.fill("KIKI");
  await password.fill("wrong");
  await remember.check();
  assert.equal(await page.isChecked("#remember"), true);
  await page.click("#login button");
  await page.waitForSelector("#feedback.error");
  assert.equal(await saved(), null);
  await password.fill("0000");
  await page.click("#login button");
  await checkNavigation(page);
  await checkOrderReports(page);
  assert.equal(await saved(), "0000");
  assert.equal(await page.locator("#save-avatar").evaluate(b => b.type === "button" && !b.form), true);
  await page.evaluate(() => {
    window.submitCount = 0;
    document.addEventListener("submit", () => window.submitCount++, true);
  });
  const save = async () => {
    await page.click("#save-avatar");
    await page.waitForSelector("#save-avatar:enabled");
    assert.equal(await page.evaluate(() => window.submitCount), 0);
    assert.equal(page.url(), origin + "/order.html");
  };
  await page.click("[value=usagi]");
  await save();
  assert.equal(sheets.admins.rows[1][6], "usagi");
  for (const file of ["genki-logo.jpg", "parcel.webp", "sample.png"]) {
    const image = file.endsWith(".png") ?
      { name: file, mimeType: "image/png", buffer: await page.locator("#avatar-preview").screenshot() } :
      path.join(__dirname, "..", file);
    await page.setInputFiles("#avatar-file", image);
    await save();
    const data = sheets.admins.rows[1][6];
    assert.match(data, /^data:image\/jpeg;base64,/);
    assert.ok(data.length <= 32000);
    assert.equal(await page.getAttribute("#operator-avatar", "src"), data);
  }
  failSave = true;
  await page.click("[value=rakko]");
  await save();
  assert.match(await page.textContent("#avatar-form .notice.error"), /405/);
  assert.equal(saves, 5);
  await page.fill("[name=oldPassword]", "0000");
  await page.fill("[name=newPassword]", "test +& password");
  await page.fill("[name=confirmation]", "test +& password");
  await page.click("#change-password button");
  await page.waitForSelector("#change-password button:enabled");
  await page.reload();
  assert.equal(await username.inputValue(), "kiki");
  assert.equal(await password.inputValue(), "test +& password");
  assert.equal(await remember.isChecked(), true);
  await username.fill("Harrison");
  assert.equal(await password.inputValue(), "");
  await page.reload();
  await remember.uncheck();
  assert.equal(await saved(), null);
  await page.reload();
  assert.equal(await username.inputValue(), "kiki");
  assert.equal(await password.inputValue(), "");
  assert.equal(await page.isChecked("#remember"), true);
  await page.uncheck("#remember");
  await page.reload();
  assert.equal(await username.inputValue(), "");
  await username.fill("Harrison");
  await password.fill("0000");
  await page.click("#login button");
  await checkNavigation(page);
  assert.equal(await page.textContent("#operator"), "Harrison");
  assert.equal(await page.locator("#report-result table").count(), 0);
  assert.deepEqual(errors, []);
  console.log("PASS fixed header coordinates, buyer and batch reports, avatars, HTTP 405, credentials and responsive layout");
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await check(browser);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
