// 執行 node tests/admin-browser.cjs。需可載入 playwright-core 並已安裝 Chrome。
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const fixture = require("./admin-fixture.cjs");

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
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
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
  await page.click("[aria-controls=settings]");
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
  assert.deepEqual(errors, []);
  console.log("PASS avatar fetch without navigation, HTTP 405, credentials and responsive layout");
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
