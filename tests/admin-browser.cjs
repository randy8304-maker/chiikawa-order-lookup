// 執行 node tests/admin-browser.cjs。需可載入 playwright-core 並已安裝 Chrome。
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const fixture = require("./admin-fixture.cjs");
const customerUrl = "https://randy8304-maker.github.io/chiikawa-order-lookup/";

async function checkPresetAvatars(page) {
  const names = ["chiikawa", "hachiware", "usagi", "momonga", "kurimanju", "rakko"];
  const src = name => "./assets/avatars/" + name + ".webp";
  const buttons = page.locator("#presets button");
  assert.deepEqual(await buttons.evaluateAll(list => list.map(button => button.value)), names);
  assert.equal(await page.getAttribute("#operator-avatar", "src"), src("hachiware"));
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.avatar.kiki")), "hachiware");
  assert.equal(await page.getAttribute("#presets [aria-pressed=true]", "value"), "hachiware");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const icons = await page.locator("#operator-avatar, #avatar-preview, #presets img").evaluateAll(
      images => Promise.all(images.map(async image => {
        await image.decode();
        const { width, height } = image.getBoundingClientRect();
        const style = getComputedStyle(image);
        return { size: [image.naturalWidth, image.naturalHeight], width, height, fit: style.objectFit,
          radius: style.borderRadius, src: image.getAttribute("src") };
      }))
    );
    assert.deepEqual(icons.slice(2).map(icon => icon.src), names.map(src));
    assert.equal(icons[0].width, 32);
    for (const icon of icons) {
      assert.deepEqual(icon.size, [256, 256]);
      assert.ok(icon.width > 0 && Math.abs(icon.width - icon.height) < 1);
      assert.equal(icon.fit, "cover");
      assert.equal(icon.radius, "50%");
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
  for (const name of names) {
    await page.click("#presets [value=" + name + "]");
    assert.equal(await page.getAttribute("#avatar-preview", "src"), src(name));
    assert.equal(await page.getAttribute("#operator-avatar", "src"), src("hachiware"));
  }
}

async function checkNavigation(page) {
  const home = page.getByRole("button", { name: "Genki 登單系統" });
  const account = page.getByRole("button", { name: /目前登入/ });
  const tab = id => page.click('[aria-controls="' + id + '"]');
  const coordinates = () => page.evaluate(() => {
    const nodes = document.querySelectorAll(".mast, .brand, #brand-home, .brand-avatar, #account-settings, #operator-avatar, #operator, #logout, .tabs, .tabs button, .customer-link");
    return Array.from(nodes, node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return [x, y, width, height];
    });
  });
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await page.waitForSelector("#workspace");
  assert.equal(await home.getAttribute("type"), "button");
  assert.equal(await home.getAttribute("title"), "回到新增訂單");
  assert.equal(await account.getAttribute("type"), "button");
  assert.equal(await account.getAttribute("title"), "前往帳號設定");
  assert.equal(await account.locator("#logout").count(), 0);
  const operator = await page.textContent("#operator");
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarGutter), "stable");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), "scroll");
  for (const width of [320, 360, 375, 390, 430, 560, 561, 761, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const start = await coordinates();
    assert.equal(start.length, 13);
    const brand = await home.boundingBox();
    const profile = await account.boundingBox();
    const logout = await page.locator("#logout").boundingBox();
    for (const control of [profile, logout]) {
      assert.ok(Math.abs(control.y + control.height / 2 - brand.y - brand.height / 2) < 1, width + "px single row");
    }
    assert.ok(brand.x + brand.width <= profile.x && profile.x + profile.width <= logout.x);
    assert.ok(await home.locator("span").evaluate(node => node.scrollWidth <= node.clientWidth));
    assert.equal(await page.isVisible("#operator-label"), width > 560);
    if (width <= 560) {
      assert.ok(profile.width >= 44 && profile.height >= 44 && logout.height >= 44);
      assert.ok(await account.locator("img").isVisible());
    }
    const link = await page.locator(".customer-link").boundingBox();
    const card = await page.locator("#entry").boundingBox();
    assert.ok(link.y >= brand.y + brand.height && link.y + link.height <= card.y);
    assert.equal(link.x + link.width, card.x + card.width);
    assert.equal(link.y, (await page.locator(".tabs button").first().boundingBox()).y);
    for (const id of ["reports", "settings", "entry"]) {
      await tab(id);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.deepEqual(await coordinates(), start, width + "px " + id);
      assert.ok(await noOverflow(), width + "px overflow on " + id);
      if (id === "settings") {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        assert.ok(await page.evaluate(() => window.scrollY > 0));
        assert.deepEqual(await coordinates(), start, width + "px sticky navigation");
        assert.ok(await page.locator(".tabs > *").evaluateAll(controls =>
          controls.length === 4 && controls.every(node => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          })
        ), width + "px navigation reachable at bottom");
      }
    }
    await page.locator("#buyer-ids").evaluate(node => node.scrollIntoView({ block: "start" }));
    const field = await page.locator("#buyer-ids").boundingBox();
    assert.ok(field.y >= (await page.locator(".mast").boundingBox()).height, width + "px unobscured field");
    if (![320, 390, 1280].includes(width)) continue;
    await page.fill("#items [name=name]", "尚未送出的吊飾");
    for (const action of ["avatar", "title", "Enter", "Space"]) {
      if (action === "title") await tab("reports");
      if (action === "Space") {
        await tab("settings");
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        assert.ok(await page.evaluate(() => window.scrollY > 0));
      }
      const accountBefore = await account.boundingBox();
      if (action === "avatar") await account.locator("img").click();
      else if (action === "title" && width <= 560) await account.click();
      else if (action === "title") await account.locator("#operator").click();
      else await account.press(action);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.deepEqual(await account.boundingBox(), accountBefore);
      assert.deepEqual(await coordinates(), start, width + "px account " + action);
      assert.deepEqual(await page.locator('.tabs [aria-pressed="true"]').allTextContents(), ["帳號設定"]);
      assert.ok(await page.isVisible("#settings") && await page.isHidden("#entry") && await page.isHidden("#reports"));
      assert.equal(await page.textContent("#account-name"), operator);
      if (action === "title") await tab("reports");
      if (action !== "title") {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        assert.ok(await page.evaluate(() => window.scrollY > 0));
      }
      const before = await home.boundingBox();
      if (action === "avatar") await home.locator("img").click();
      else if (action === "title") await home.locator("span").click();
      else await home.press(action);
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      assert.deepEqual(await home.boundingBox(), before);
      assert.deepEqual(await coordinates(), start, width + "px brand " + action);
      assert.deepEqual(await page.locator('.tabs [aria-pressed="true"]').allTextContents(), ["新增訂單"]);
      assert.ok(await page.isVisible("#create-order"));
      assert.ok(await page.isHidden("#settings") && await page.isHidden("#reports"));
      assert.equal(await page.inputValue("#items [name=name]"), "尚未送出的吊飾");
      assert.equal(await page.textContent("#operator"), operator);
      assert.equal(await page.evaluate(() => performance.timeOrigin), documentStart);
    }
    await page.fill("#items [name=name]", "");
  }
}

async function checkCustomerLink(page) {
  const link = page.locator(".customer-link");
  assert.equal(await link.getAttribute("href"), customerUrl);
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  const original = page.url();
  const [customer] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await customer.waitForLoadState();
  assert.equal(customer.url(), customerUrl);
  assert.ok(await customer.evaluate(() => window.opener === null && document.referrer === ""));
  await customer.close();
  assert.equal(page.url(), original);
  assert.equal(await page.inputValue("#buyer-ids"), "Alice,小白");
  assert.equal(await page.inputValue("#items [name=name]"), "兔兔吊飾");
  assert.equal(await page.inputValue("#items [name=amount]"), "550");
}

async function checkSuggestions(page) {
  const input = page.locator("#buyer-ids");
  const menu = page.locator("#buyer-suggestions");
  const names = () => menu.locator('[role="option"] span').allTextContents();
  const selected = () => menu.locator('[aria-selected="true"] span').textContent();
  const header = await page.locator(".bar").boundingBox();
  const products = await page.locator(".products").boundingBox();
  await input.click();
  await menu.waitFor();
  assert.equal((await names()).length, 10);
  assert.equal((await names())[0], "小八貓");
  assert.deepEqual(await page.locator(".bar").boundingBox(), header);
  assert.deepEqual(await page.locator(".products").boundingBox(), products);
  assert.ok(await menu.evaluate(list => list.scrollHeight > list.clientHeight));
  for (const key of ["k", "K"]) {
    await input.fill(key);
    assert.deepEqual(await names(), ["Kiki", "Kuma", "Mika"]);
  }
  await input.press("ArrowDown");
  assert.equal(await selected(), "Kiki");
  await input.press("ArrowDown");
  assert.equal(await selected(), "Kuma");
  await input.press("ArrowUp");
  assert.equal(await selected(), "Kiki");
  await input.press("Enter");
  assert.equal(await input.inputValue(), "Kiki\n");
  assert.equal(await input.evaluate(node => node.selectionStart), 5);
  assert.ok(!(await names()).includes("Kiki"));
  await input.press("Escape");
  assert.ok(await menu.isHidden());
  await input.click();
  await menu.waitFor();
  await page.click("#buyer-count");
  assert.ok(await menu.isHidden());

  const prefix = "小白\nKUMA,甲，乙/丙、";
  await input.fill(prefix + "ki\n後一位");
  await input.evaluate((node, position) => node.setSelectionRange(position, position), prefix.length + 1);
  await menu.getByText("Kiki", { exact: true }).click();
  assert.equal(await input.inputValue(), prefix + "Kiki\n\n後一位");
  assert.equal(await input.evaluate(node => node.selectionStart), prefix.length + 5);
  assert.ok(await input.evaluate(node => node === document.activeElement));
  assert.deepEqual(await page.locator("#buyer-tags li").allTextContents(), ["小白", "KUMA", "甲", "乙", "丙", "Kiki", "後一位"]);
  await input.press("k");
  assert.deepEqual(await names(), ["Mika"]);
  await input.dispatchEvent("compositionstart");
  assert.ok(await menu.isHidden());
  await input.dispatchEvent("compositionend");
  await menu.waitFor();
  await input.press("Tab");
  assert.ok(await menu.isHidden());
  await input.fill("");
  await input.press("Escape");
  await input.fill("member");
  await menu.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await menu.getByText("Member01", { exact: true }).waitFor();
  await input.fill("");
  await input.press("Escape");
}

async function checkQuerySuggestions(page, requests, recent) {
  const input = page.locator("#buyer-filter input");
  const menu = page.locator("#query-buyer-suggestions");
  const names = () => menu.locator('[role="option"] span').allTextContents();
  const header = await page.locator(".bar").boundingBox();
  const search = await page.locator("#query-orders [type=submit]").boundingBox();
  await input.click();
  await menu.waitFor();
  assert.equal(recent.length, 10);
  assert.deepEqual(await names(), recent);
  assert.deepEqual(await page.locator(".bar").boundingBox(), header);
  assert.deepEqual(await page.locator("#query-orders [type=submit]").boundingBox(), search);
  await input.press("Escape");
  assert.ok(await menu.isHidden());
  assert.deepEqual(requests, []);

  for (const term of ["k", "K"]) {
    await input.fill(term);
    assert.deepEqual(await names(), ["Kiki", "Kuma", "Mika"]);
  }
  await menu.getByText("Mika", { exact: true }).click();
  await page.waitForSelector('.report-summary h2:text("Mika")');
  assert.equal(await input.inputValue(), "Mika");
  assert.ok(await menu.isHidden());
  assert.deepEqual(requests, ["Mika"]);

  await input.fill("k");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("ArrowDown");
  await input.press("ArrowUp");
  assert.equal(await menu.locator('[aria-selected="true"] span').textContent(), "Kuma");
  await input.press("Enter");
  await page.waitForSelector('.report-summary h2:text("Kuma")');
  assert.equal(await input.inputValue(), "Kuma");
  assert.equal(await input.getAttribute("aria-expanded"), "false");
  assert.ok(await menu.isHidden());
  assert.deepEqual(requests, ["Mika", "Kuma"]);

  await page.setViewportSize({ width: 320, height: 800 });
  await input.fill("ali");
  assert.equal((await names())[0], "Alice");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  const button = await page.locator("#query-orders [type=submit]").boundingBox();
  assert.ok((await menu.boundingBox()).y >= button.y + button.height);
  await input.press("Enter");
  await page.waitForSelector('.report-summary h2:text("Alice")');
  assert.equal(await input.inputValue(), "Alice");
  assert.ok(await menu.isHidden());
  assert.deepEqual(requests, ["Mika", "Kuma", "Alice"]);
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function checkOrderReports(page, requests) {
  const tab = id => page.click('[aria-controls="' + id + '"]');
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  await page.fill("#buyer-ids", "Alice,小白");
  await page.fill("#create-order [name=month]", "2026-12");
  await page.fill("#create-order [name=batchName]", "12/18 吉伊卡哇");
  await page.fill("#items [name=name]", "兔兔吊飾");
  await page.fill("#items [name=quantity]", "3");
  await page.fill("#items [name=amount]", "550");
  await page.fill("#items [name=deposit]", "150");
  await checkCustomerLink(page);
  await page.click("#add-item");
  await page.locator("#items [name=name]").last().fill("小八貓玩偶");
  await page.locator("#items [name=amount]").last().fill("400");
  await page.click("#create-order [type=submit]");
  await page.waitForSelector("#receipt");
  assert.match(await page.textContent("#summary"), /12\/18 吉伊卡哇/);
  await page.click("#next");
  await page.waitForSelector("#buyer-suggestions");
  assert.ok(await page.locator("#buyer-suggestions").getByText("Alice", { exact: true }).isVisible());
  assert.ok(await page.locator("#buyer-suggestions").getByText("小白", { exact: true }).isVisible());
  const recent = await page.locator("#buyer-suggestions li span").allTextContents();
  await tab("reports");
  await checkQuerySuggestions(page, requests, recent);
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
    const tabs = await page.locator(".tabs").boundingBox();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.equal(await page.locator(".mast").evaluate(node => node.getBoundingClientRect().top), 0);
    assert.deepEqual(await page.locator(".tabs").boundingBox(), tabs);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.fill("#batch-filter [name=batchName]", "無符合批次");
  await search();
  await page.waitForSelector('#query-orders .notice:text("查無符合")');
  assert.equal(await page.locator("#report-result table").count(), 0);
  await tab("settings");
}

async function checkOrderTools(page) {
  const tab = id => page.click('.tabs [aria-controls="' + id + '"]');
  const search = () => page.click("#query-orders [type=submit]");
  const submit = () => page.click("#edit-order [type=submit]");
  const batch = "12/18 吉伊卡哇";
  const picker = page.locator("#create-order [name=batchName]");
  const result = page.locator("#report-result");
  const dialog = page.locator("#order-dialog");
  await tab("entry");
  await picker.fill(batch + " 追加");
  await page.fill("#buyer-ids", "新客");
  await page.fill("#items [name=name]", "追加商品");
  await page.click("#create-order [type=submit]");
  await page.waitForSelector("#receipt");
  await page.click("#next");
  await page.fill("#create-order [name=month]", "2025-03");
  await picker.fill("");
  const choices = page.locator("#entry-batches li span");
  assert.deepEqual(await choices.allTextContents(), [batch + " 追加", batch]);
  await picker.press("ArrowDown");
  await picker.press("ArrowDown");
  await picker.press("Enter");
  assert.equal(await picker.inputValue(), batch);
  assert.equal(await page.inputValue("#create-order [name=month]"), "2026-12");
  await page.waitForSelector('#draft-status:text("已加密儲存")');
  await tab("reports");
  await page.click('[data-mode="batch"]');
  await page.fill("#batch-filter [name=month]", "");
  await page.fill("#batch-filter [name=batchName]", "吉伊");
  await page.locator("#report-batches").getByText(batch, { exact: true }).click();
  assert.equal(await page.inputValue("#batch-filter [name=month]"), "2026-12");
  assert.ok(await page.isChecked("#exact-batch"));
  await search();
  await page.waitForSelector(".order-details");
  assert.doesNotMatch(await result.textContent(), /追加商品/);
  await page.uncheck("#exact-batch");
  await search();
  await page.waitForSelector('.order-details:has-text("追加商品")', { state: "attached" });
  await result.locator("summary").first().click();
  await result.locator(".order-details").getByRole("button", { name: "修改", exact: true }).first().click();
  await dialog.waitFor();
  assert.match(await dialog.textContent(), /Alice/);
  await page.fill("#edit-fields [name=name]", "限定粉色吊飾");
  await page.fill("#edit-fields [name=quantity]", "4");
  await page.fill("#edit-fields [name=amount]", "620");
  await page.fill("#edit-fields [name=deposit]", "660");
  assert.equal(await page.locator("#edit-fields [name=deposit]").evaluate(el => el.validity.valid), false);
  await page.fill("#edit-fields [name=deposit]", "120");
  await page.fill("#edit-fields [name=note]", "內部備註不可傳給買家");
  assert.match(await page.textContent("#edit-fields output"), /500/);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
  }
  await submit();
  await page.waitForSelector('#query-orders .notice:text("已儲存修改")');
  assert.match(await result.textContent(), /限定粉色吊飾/);
  await page.click('[data-mode="buyer"]');
  await page.fill("#buyer-filter input", "alice");
  await search();
  await page.waitForSelector(".copy-buyer");
  for (const width of [320, 375, 761, 960, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), width + "px buyer actions");
  }
  const row = result.locator("tbody tr").filter({ hasText: "小八貓玩偶" });
  await row.getByText("取消", { exact: true }).click();
  await page.click("#edit-order [data-close]");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await row.count(), 1);
  await row.getByText("取消", { exact: true }).click();
  await submit();
  await page.waitForSelector('#query-orders .notice:text("已取消訂單")');
  assert.equal(await row.count(), 0);
  assert.match(await page.textContent(".report-summary"), /620.*120.*500/);
  await result.locator(".order-details summary").click();
  assert.equal(await result.locator(".order-details button").count(), 1);
  await result.locator(".order-details button").click();
  await page.waitForSelector('#history-list strong:text("取消訂單")');
  await page.click("#order-history [data-close]");
  await result.locator("tbody").getByText("紀錄").click();
  await page.waitForSelector('#history-list strong:text("修改訂單")');
  assert.match(await page.textContent("#history-list"), /內部備註不可傳給買家/);
  await page.keyboard.press("Escape");

  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    configurable: true, value: { writeText: async text => { window.copied = text; } },
  }));
  await page.click(".copy-buyer button");
  await page.waitForSelector('.copy-buyer [role=status]:text("已複製")');
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /Alice[\s\S]*限定粉色吊飾 × 4[\s\S]*620.*120.*500/);
  assert.doesNotMatch(copied, /內部備註|玩偶|小白|追加商品|kiki|orderId/);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("denied"); }; });
  await page.click(".copy-buyer button");
  assert.equal(await page.inputValue(".copy-buyer textarea"), copied);
  await tab("settings");
}

async function checkPasswordToggles(page, ids) {
  const submitCount = () => page.evaluate(() => window.eyeTestSubmits);
  await page.evaluate(() => {
    window.eyeTestSubmits = 0;
    document.addEventListener("submit", () => window.eyeTestSubmits++, true);
  });
  assert.equal(await page.locator(".password-toggle:visible").count(), ids.length);
  const stored = await remembered(page);
  for (const width of [320, 390, 761, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const id of ids) {
      const input = page.locator("#" + id);
      const button = page.locator('.password-toggle[aria-controls="' + id + '"]');
      await input.scrollIntoViewIfNeeded();
      assert.equal(await button.getAttribute("type"), "button");
      assert.equal(await button.getAttribute("aria-pressed"), "false");
      assert.equal(await input.getAttribute("type"), "password");
      const value = await input.inputValue();
      const box = await input.boundingBox();
      const eye = await button.boundingBox();
      assert.ok(eye.width >= 44 && eye.height >= 44);
      assert.ok(eye.x + eye.width <= box.x + box.width && eye.x >= box.x + box.width - 48);
      assert.ok(eye.y >= box.y && eye.y + eye.height <= box.y + box.height);
      assert.ok(await button.locator("svg").isVisible());
      assert.ok(await button.locator(".eye-slash").isHidden());
      if (width === 761) await button.press("Enter");
      else await button.click();
      assert.equal(await input.getAttribute("type"), "text");
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      assert.ok(await button.locator(".eye-slash").isVisible());
      assert.equal(await page.locator('.password-field input[type="text"]').count(), 1);
      assert.equal(await input.inputValue(), value);
      assert.deepEqual(await input.boundingBox(), box);
      if (width === 761) await button.press("Space");
      else await button.click();
      assert.equal(await input.getAttribute("type"), "password");
      assert.equal(await input.inputValue(), value);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
  assert.equal(await submitCount(), 0);
  assert.deepEqual(await remembered(page), stored);
}

const remembered = page => page.evaluate(() => JSON.parse(localStorage.getItem("genki.admin.rememberedPassword")));

async function checkEncryption(page, username, password) {
  const record = await remembered(page);
  assert.equal(record.username, username);
  assert.equal(record.password, undefined);
  assert.equal(record.iv.length, 12);
  assert.equal(record.cipher.length, Buffer.byteLength(password) + 16);
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.password")), null);
  await checkAesKey(page, "remember:" + record.id);
  return record;
}

async function checkAesKey(page, keyName) {
  const keyInfo = await page.evaluate(id => new Promise((resolve, reject) => {
    const open = indexedDB.open("genki.admin");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction("keys").objectStore("keys").get(id);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const key = request.result;
        resolve(key && [key.algorithm.name, key.algorithm.length, key.extractable]);
      };
      db.close();
    };
  }), keyName);
  assert.deepEqual(keyInfo, ["AES-GCM", 256, false]);
}

async function checkMigration(page) {
  const legacy = "舊版密碼 +&測試";
  await page.evaluate(password => {
    localStorage.setItem("genki.admin.username", "kiki");
    localStorage.setItem("genki.admin.password", password);
  }, legacy);
  await page.reload();
  await page.waitForSelector("#login-panel");
  await checkEncryption(page, "kiki", legacy);
  assert.equal(await page.evaluate(s => JSON.stringify(localStorage).includes(s), legacy), false);
  await page.reload();
  await page.waitForSelector("#login-panel");
  assert.equal(await page.inputValue("#login [name=password]"), legacy);
  assert.ok(await page.isChecked("#remember-password"));
  await page.evaluate(() => {
    const key = "genki.admin.rememberedPassword";
    const record = JSON.parse(localStorage.getItem(key));
    record.cipher[0] ^= 1;
    localStorage.setItem(key, JSON.stringify(record));
  });
  await page.reload();
  await page.waitForSelector("#login-panel");
  assert.equal(await page.inputValue("#login [name=password]"), "");
  assert.equal(await remembered(page), null);
  assert.equal(await page.isChecked("#remember-password"), false);
  await page.uncheck("#remember");
  await page.reload();
}

async function checkDrafts(page, post, orders) {
  const signIn = async (username, password) => {
    await page.fill("#login [name=username]", username);
    await page.fill("#login [name=password]", password);
    await page.press("#login [name=password]", "Enter");
    await page.waitForSelector("#workspace");
  };
  const draft = account => page.evaluate(key => JSON.parse(localStorage.getItem("genki.admin.orderDraft." + key)), account);
  const reload = async () => {
    await page.reload();
    await page.waitForSelector("#workspace");
    assert.ok(await page.isVisible("#create-order"));
  };
  const buyers = " 小兔兔，KiKi\nkiki\n";
  const batch = " 12/18 冬季小物 ";
  const items = page.locator("#items .item");
  const submit = "#create-order [type=submit]";
  const waitSaved = target => target.waitForSelector('#draft-status:text("已加密儲存")');
  const legacy = {
    requestId: "same-order", buyerIds: "舊買家", month: "2025-05", batchName: "舊批次",
    items: [{ name: "舊品項", quantity: "1", amount: "250", deposit: "30" }],
  };
  await page.evaluate(data => localStorage.setItem("genki.admin.orderDraft.kiki", JSON.stringify(data)), legacy);
  await page.reload();
  await page.waitForSelector("#login-panel");
  const migrated = await draft("kiki");
  assert.deepEqual(Object.keys(migrated).sort(), ["cipher", "iv", "version"]);
  assert.equal(migrated.iv.length, 12);
  assert.ok(migrated.cipher.length > 16);
  await checkAesKey(page, "genki.admin.orderDraft.kiki");
  await signIn("KIKI", "test +& password");
  assert.equal(await page.inputValue("#buyer-ids"), legacy.buyerIds);
  assert.equal(await page.inputValue("#items [name=name]"), legacy.items[0].name);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("舊批次")), false);
  // 強制第一筆加密較慢完成，檢查舊結果不會覆蓋第二次輸入。
  await page.evaluate(() => {
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    crypto.subtle.encrypt = async (...args) => {
      delete crypto.subtle.encrypt;
      const bytes = await encrypt(...args);
      return new Promise(resolve => { window.releaseFirst = () => resolve(bytes); });
    };
  });
  await page.fill("#buyer-ids", "先輸入的買家");
  await page.fill("#buyer-ids", buyers);
  await waitSaved(page);
  await page.waitForFunction(() => Boolean(window.releaseFirst));
  await page.evaluate(() => window.releaseFirst());
  await reload();
  assert.equal(await page.inputValue("#buyer-ids"), buyers);
  await page.fill("#create-order [name=month]", "2025-12");
  await page.fill("#create-order [name=batchName]", batch);
  await page.fill("#items [name=name]", "吊飾");
  await page.fill("#items [name=quantity]", "2");
  await page.fill("#items [name=amount]", "510.50");
  await page.fill("#items [name=deposit]", "100.50");
  await page.click("#add-item");
  await items.last().locator("[name=name]").fill("待刪除");
  await page.click("#add-item");
  await items.last().locator("[name=name]").fill("布偶");
  await items.last().locator("[name=quantity]").fill("");
  await items.nth(1).locator(".remove-item").click();
  await reload();
  assert.equal(await page.inputValue("#buyer-ids"), buyers);
  assert.deepEqual(await page.locator("#buyer-tags li").allTextContents(), ["小兔兔", "KiKi"]);
  assert.equal(await page.inputValue("#create-order [name=month]"), "2025-12");
  assert.equal(await page.inputValue("#create-order [name=batchName]"), batch);
  assert.equal(await items.count(), 2);
  assert.deepEqual(await items.locator("input").evaluateAll(inputs => inputs.map(i => i.value)),
    ["吊飾", "2", "510.50", "100.50", "布偶", "", "0", "0"]);
  assert.match(await items.first().locator("output").textContent(), /410/);
  assert.match(await page.textContent("#preview"), /2 位買家 × 2 樣商品 = 4 筆訂單/);
  assert.match(await page.textContent("#draft-status"), /已還原/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await items.last().locator("[name=quantity]").fill("3");
  await waitSaved(page);
  const original = await draft("kiki");
  assert.deepEqual(Object.keys(original).sort(), ["cipher", "iv", "version"]);
  assert.notDeepEqual(original.iv, migrated.iv);
  assert.doesNotMatch(JSON.stringify(original), /小兔兔|冬季小物|布偶|2025-12|same-order/);
  await page.click("#logout");
  // 即使把密文複製到另一帳號，也不能解密或填到另一份表單。
  await page.evaluate(record => localStorage.setItem("genki.admin.orderDraft.harrison", JSON.stringify(record)), original);
  await signIn("Harrison", "0000");
  assert.match(await page.textContent("#draft-status"), /無法讀取/);
  assert.equal(await page.inputValue("#buyer-ids"), "");
  assert.equal(await items.count(), 1);
  await page.fill("#buyer-ids", "另一位買家");
  await waitSaved(page);
  const harrison = await draft("harrison");
  assert.doesNotMatch(JSON.stringify(harrison), /另一位買家/);
  await page.click("#logout");
  await signIn("kiki", "test +& password");
  assert.equal(await page.inputValue("#buyer-ids"), buyers);
  assert.equal(await items.last().locator("[name=quantity]").inputValue(), "3");

  // 模擬後端完成寫入後網路中斷，重新整理再送出也不能重複登記。
  const before = orders.rows.length;
  const loseResponse = route => {
    const fields = Object.fromEntries(new URLSearchParams(route.request().postData()));
    if (fields.action !== "create_order") return route.fallback();
    assert.equal(fields.requestId, legacy.requestId);
    assert.equal(post(fields).createdCount, 4);
    return route.abort();
  };
  await page.route("**/api", loseResponse);
  await page.click(submit);
  await page.waitForSelector("#feedback.error");
  await page.unroute("**/api", loseResponse);
  assert.equal(orders.rows.length, before + 4);
  assert.deepEqual(await draft("kiki"), original);
  await reload();
  await page.click(submit);
  await page.waitForSelector("#receipt");
  assert.equal(orders.rows.length, before + 4);
  assert.equal(await draft("kiki"), null);
  assert.deepEqual(await draft("harrison"), harrison);
  await reload();
  assert.equal(await page.inputValue("#buyer-ids"), "");
  assert.equal(await page.inputValue("#create-order [name=batchName]"), "");
  assert.equal(await items.count(), 1);
  assert.equal(await items.first().locator("[name=name]").inputValue(), "");
  await page.click("#logout");
  await signIn("hARRISON", "0000");
  assert.equal(await page.inputValue("#buyer-ids"), "另一位買家");
  await page.fill("#items [name=name]", "商品 A");
  await waitSaved(page);
  const second = await page.context().newPage();
  second.setDefaultTimeout(5000);
  await second.goto(page.url());
  await second.fill("#items [name=name]", "另一分頁修改的商品 B");
  await waitSaved(second);
  // 等第二分頁的加密結果同步到第一分頁後再送單，避免拿到舊密文。
  const newer = await second.evaluate(() => JSON.parse(localStorage.getItem("genki.admin.orderDraft.harrison")));
  await page.waitForFunction(record => localStorage.getItem("genki.admin.orderDraft.harrison") === JSON.stringify(record), newer);
  await page.click(submit);
  await page.waitForSelector("#receipt");
  assert.deepEqual(await draft("harrison"), newer);
  await second.close();
  await reload();
  assert.equal(await page.inputValue("#items [name=name]"), "另一分頁修改的商品 B");
  newer.cipher[0] ^= 1;
  await page.evaluate(record => localStorage.setItem("genki.admin.orderDraft.harrison", JSON.stringify(record)), newer);
  await reload();
  assert.equal(await items.count(), 1);
  assert.match(await page.textContent("#draft-status"), /無法讀取/);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("genki.admin.orderDraft.")) throw new DOMException("Full", "QuotaExceededError");
      return set.call(this, key, value);
    };
  });
  await page.fill("#buyer-ids", "保留在畫面");
  await page.waitForSelector("#draft-status.error:text('儲存失敗')");
  assert.equal(await page.inputValue("#buyer-ids"), "保留在畫面");
  assert.match(await page.textContent("#draft-status"), /儲存失敗/);
  assert.deepEqual(await draft("harrison"), newer);
  await page.evaluate(() => localStorage.removeItem("genki.admin.orderDraft.harrison"));
  await page.click("#logout");
}

async function checkRecovery(page, mail) {
  const email = "genki+test@example.com";
  const password = "reset +& password";
  const checkWidths = async () => {
    for (const width of [320, 390, 761, 1280]) {
      await page.setViewportSize({ width, height: 880 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    }
  };
  await page.reload();
  await page.fill("#login [name=username]", "kiki");
  await page.fill("#login-password", "test +& password");
  await page.check("#remember-password");
  await page.click("#login [type=submit]");
  await page.click("#account-settings");
  await page.waitForSelector("#email-form");
  assert.match(await page.textContent("#email-status"), /尚未綁定/);
  await page.fill("#email-form input", email);
  await checkWidths();
  await page.click("#email-form button");
  await page.waitForSelector('#email-form .notice:text("已儲存")');
  await page.reload();
  await page.click("#account-settings");
  await page.waitForSelector("#email-form");
  assert.equal(await page.inputValue("#email-form input"), email);
  assert.ok((await page.textContent("#email-status")).includes(email));
  await page.click("#logout");
  await page.reload();
  await page.waitForSelector("#login");
  assert.equal(await page.inputValue("#login-password"), "test +& password");
  await page.click("#forgot-password");
  await page.click("#back-to-login");
  await page.click("#forgot-password");
  await page.fill("#request-reset input", "not_registered");
  await page.click("#request-reset [type=submit]");
  await page.waitForSelector("#confirm-reset");
  assert.equal(mail.length, 0);
  const generic = await page.textContent("#confirm-reset .recovery-tip");
  await page.click("#retry-reset");
  await page.fill("#request-reset input", "KIKI");
  await page.press("#request-reset input", "Enter");
  await page.waitForSelector("#confirm-reset");
  assert.equal(await page.textContent("#confirm-reset .recovery-tip"), generic);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, email);
  const code = mail[0].body.match(/\b\d{6}\b/)[0];
  await checkWidths();
  await page.fill("#confirm-reset [name=code]", code === "000000" ? "111111" : "000000");
  await page.fill("#reset-password", password);
  await page.fill("#reset-confirm", "different");
  await page.click("#confirm-reset [type=submit]");
  await page.waitForSelector('#confirm-reset .error:text("不一致")');
  await page.fill("#reset-confirm", password);
  await page.click("#confirm-reset [type=submit]");
  await page.waitForSelector('#confirm-reset .error:text("驗證碼錯誤")');
  await page.fill("#confirm-reset [name=code]", code);
  await page.press("#reset-confirm", "Enter");
  await page.waitForSelector("#login");
  assert.match(await page.textContent("#feedback"), /已重設/);
  assert.equal(await remembered(page), null);
  assert.equal(await page.inputValue("#login-password"), "");
  assert.equal(await page.inputValue("#reset-password"), "");
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.session")), null);
  await page.fill("#login-password", password);
  await page.click("#login [type=submit]");
  await page.waitForSelector("#workspace");
  assert.equal(await page.textContent("#operator"), "kiki");
  await page.click("#logout");
}

async function checkSession(page) {
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("genki.admin.session")));
  const idle = 30 * 60 * 1000;
  const signIn = async () => {
    await page.fill("#login [name=username]", "harrison");
    await page.fill("#login [name=password]", "0000");
    await page.press("#login [name=password]", "Enter");
    await page.waitForSelector("#workspace");
    assert.equal(await page.textContent("#operator"), "Harrison");
  };
  const signedOut = async () => {
    await page.waitForSelector("#login-panel");
    assert.ok(await page.isHidden("#workspace") && await page.isHidden("#admin-nav"));
    assert.equal(await state(), null);
    assert.equal(await page.inputValue("#login [name=password]"), "");
  };
  await signedOut();
  await page.reload();
  await signedOut();

  await page.clock.install({ time: new Date("2026-12-17T01:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-17T01:01:00Z"));
  await page.reload();
  await page.check("#remember-password");
  await signIn();
  const initial = await state();
  const encrypted = await checkEncryption(page, "Harrison", "0000");
  assert.notEqual(encrypted.id, initial.id);
  assert.equal(initial.username, "Harrison");
  assert.ok(Number.isSafeInteger(initial.lastActiveAt));
  assert.equal(initial.password, undefined);
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.password")), null);
  await page.clock.fastForward(idle - 1000);
  await page.reload();
  await page.waitForSelector("#workspace");
  assert.equal((await state()).lastActiveAt, initial.lastActiveAt);
  assert.ok(await page.isHidden("#login-panel"));
  await page.keyboard.press("Shift");
  const renewed = await state();
  assert.equal(renewed.lastActiveAt, initial.lastActiveAt + idle - 1000);
  await page.clock.fastForward(idle - 1);
  assert.ok(await page.isVisible("#workspace"));
  await page.clock.fastForward(1);
  await signedOut();
  assert.match(await page.textContent("#feedback"), /閒置 30 分鐘/);
  assert.deepEqual(await remembered(page), encrypted);
  await page.reload();
  await page.waitForSelector("#login-panel");
  assert.equal(await page.inputValue("#login [name=password]"), "0000");
  await page.uncheck("#remember");
  assert.equal(await remembered(page), null);

  // 模擬背景分頁的計時器未執行就收到操作，不能因此延長過期的登入。
  await signIn();
  await page.clock.setSystemTime(new Date((await state()).lastActiveAt + idle));
  await page.keyboard.press("Shift");
  await signedOut();

  await signIn();
  const url = page.url();
  await page.goto("about:blank");
  await page.clock.fastForward(idle);
  await page.goto(url);
  await signedOut();
  assert.match(await page.textContent("#feedback"), /閒置 30 分鐘/);

  await signIn();
  const second = await page.context().newPage();
  await second.goto(page.url());
  await second.waitForSelector("#workspace", { timeout: 5000 });
  await second.click("#logout");
  await signedOut();
  await second.close();

  await signIn();
  await page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem("genki.admin.session"));
    record.cipher[0] ^= 1;
    localStorage.setItem("genki.admin.session", JSON.stringify(record));
  });
  await page.reload();
  await signedOut();
  assert.match(await page.textContent("#feedback"), /無法恢復/);

  // 無法保存金鑰時只維持本頁登入，仍受閒置期限限制。
  await page.evaluate(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await page.check("#remember-password");
  await signIn();
  assert.equal(await state(), null);
  assert.equal(await remembered(page), null);
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.password")), null);
  assert.match(await page.textContent("#feedback"), /重新整理後需再次登入/);
  await page.fill("#buyer-ids", "無法儲存金鑰的買家");
  await page.waitForSelector("#draft-status.error:text('儲存失敗')");
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.orderDraft.harrison")), null);
  await page.clock.fastForward(idle);
  await signedOut();
}

async function check(browser) {
  const { post, sheets, mail } = fixture();
  for (let i = 1; i <= 50; i++) sheets.orders.rows.push(["Member" + String(i).padStart(2, "0"), "", "2025-03"]);
  for (const id of ["Kuma", "春", "夏", "秋", "冬", "桃", "櫻", "Kiki", "星", "月", " kIKI ", "Mika", "小八貓"]) {
    sheets.orders.rows.push([id, "", "2025-04"]);
  }
  let suggestionRequests = 0;
  let loginRequests = 0;
  const buyerQueries = [];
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
    if (url.href === customerUrl) return route.fulfill({ contentType: "text/html", body: "<title>客人查詢頁</title>" });
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api") {
      assert.equal(request.method(), "POST");
      assert.equal(request.resourceType(), "fetch");
      assert.match(request.headers()["content-type"], /^application\/x-www-form-urlencoded/);
      const params = Object.fromEntries(new URLSearchParams(request.postData()));
      if (params.action === "admin_login") loginRequests++;
      if (params.action === "get_buyer_suggestions") suggestionRequests++;
      if (params.action === "query_orders" && params.mode === "buyer") buyerQueries.push(params.buyerId);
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
  await page.goto(origin + "/order.html");
  assert.ok(await page.isHidden(".tabs"));
  await checkMigration(page);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  }
  assert.equal(await remember.isChecked(), false);
  await username.fill("KIKI");
  await password.fill("wrong");
  await page.click("#login .password-toggle");
  await remember.check();
  assert.equal(await page.isChecked("#remember"), true);
  await password.press("Enter");
  await page.waitForSelector("#feedback.error");
  assert.equal(await password.getAttribute("type"), "password");
  assert.equal(loginRequests, 1);
  assert.equal(await page.evaluate(() => localStorage.getItem("genki.admin.session")), null);
  assert.equal(await remembered(page), null);
  await page.evaluate(() => localStorage.setItem("genki.admin.avatar.kiki", "./assets/avatars/hachiware.svg?v=1"));
  await password.fill("0000");
  await username.press("Enter");
  await checkNavigation(page);
  assert.equal(loginRequests, 2);
  await checkSuggestions(page);
  await checkOrderReports(page, buyerQueries);
  assert.deepEqual(buyerQueries, ["Mika", "Kuma", "Alice", "ALICE"]);
  assert.equal(suggestionRequests, 1);
  await checkOrderTools(page);
  await checkPresetAvatars(page);
  const firstPassword = await checkEncryption(page, "kiki", "0000");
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
  assert.equal(await page.getAttribute("#operator-avatar", "src"), "./assets/avatars/usagi.webp");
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
  await page.fill("[name=initialPassword]", "initial +& test");
  await checkPasswordToggles(page, ["current-password", "new-password", "confirm-password", "initial-password"]);
  await page.click("#add-admin .password-toggle");
  await page.click('.tabs [aria-controls="entry"]');
  await page.click('.tabs [aria-controls="settings"]');
  assert.equal(await page.getAttribute("#initial-password", "type"), "password");
  await page.click('.password-toggle[aria-controls="new-password"]');
  await page.click("#change-password [type=submit]");
  await page.waitForSelector("#change-password [type=submit]:enabled");
  assert.equal(await page.getAttribute("#new-password", "type"), "password");
  const updated = await checkEncryption(page, "kiki", "test +& password");
  assert.notEqual(updated.id, firstPassword.id);
  assert.notDeepEqual(updated.iv, firstPassword.iv);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("test +& password")), false);
  await page.reload();
  await page.waitForSelector("#workspace");
  assert.equal(await page.textContent("#operator"), "kiki");
  assert.equal(loginRequests, 2);
  assert.equal(await page.getAttribute("#operator-avatar", "src"), "./assets/avatars/rakko.webp");
  await page.click("#buyer-ids");
  await page.waitForSelector("#buyer-suggestions");
  await page.click("#logout");
  await page.reload();
  await page.waitForSelector("#login-panel");
  assert.equal(await username.inputValue(), "kiki");
  assert.equal(await password.inputValue(), "test +& password");
  assert.equal(await remember.isChecked(), true);
  await checkPasswordToggles(page, ["login-password"]);
  await page.click("#login .password-toggle");
  await username.fill("Harrison");
  assert.equal(await password.getAttribute("type"), "password");
  assert.equal(await password.inputValue(), "");
  await page.reload();
  await page.waitForSelector("#login-panel");
  await remember.uncheck();
  assert.equal(await remembered(page), null);
  await page.reload();
  assert.equal(await username.inputValue(), "kiki");
  assert.equal(await password.inputValue(), "");
  assert.equal(await page.isChecked("#remember"), true);
  await page.uncheck("#remember");
  await page.reload();
  assert.equal(await username.inputValue(), "");
  sheets.admins.rows[2][6] = "kurimanju";
  await username.fill("Harrison");
  await password.fill("0000");
  await page.click("#login [type=submit]");
  await checkNavigation(page);
  await page.reload();
  await page.waitForSelector("#workspace");
  assert.equal(loginRequests, 3);
  assert.equal(await page.textContent("#operator"), "Harrison");
  assert.equal(await page.getAttribute("#operator-avatar", "src"), "./assets/avatars/kurimanju.webp");
  assert.equal(await page.locator("#report-result table").count(), 0);
  await page.fill("#buyer-ids", "小白");
  await page.fill("#create-order [name=batchName]", "測試批次");
  await page.fill("#items [name=name]", "已送出的吊飾");
  await page.click("#create-order [type=submit]");
  await page.waitForSelector("#receipt");
  const orderRows = sheets.orders.rows.length;
  await page.click("#brand-home");
  assert.ok(await page.isVisible("#create-order") && await page.isHidden("#receipt"));
  assert.equal(await page.inputValue("#items [name=name]"), "");
  assert.equal(await page.inputValue("#create-order [name=batchName]"), "測試批次");
  assert.equal(sheets.orders.rows.length, orderRows);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.click("#buyer-ids");
  await page.waitForSelector("#buyer-suggestions");
  await page.click("#logout");
  assert.ok(await page.isVisible("#login-panel") && await page.isHidden("#session"));
  assert.ok(await page.isHidden(".tabs"));
  assert.equal(await page.locator("#buyer-suggestions li").count(), 0);
  assert.equal(await page.locator("#query-buyer-suggestions li").count(), 0);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("Member01")), false);
  await checkDrafts(page, post, sheets.orders);
  await checkRecovery(page, mail);
  await checkSession(page);
  assert.deepEqual(errors, []);
  console.log("PASS six WebP avatars, legacy SVG paths, preview, saved account icons and responsive sizing");
  console.log("PASS batch picker, exact/fuzzy reports, edit, cancellation, audit history, clipboard and fallback");
  console.log("PASS encrypted per-admin drafts, migration, tamper detection, F5, edits, retry and cleanup");
  console.log("PASS recovery email, generic response, reset errors, removal of saved password and login");
  console.log("PASS password toggles, keyboard, responsive layout, masking and no accidental form submission");
  console.log("PASS AES-GCM, legacy migration, tamper detection, password rotation and independent session expiry");
  console.log("PASS Enter login, reload, idle deadline, background expiry, manual and cross-tab logout");
  console.log("PASS brand navigation, autocomplete, local cache, fixed header coordinates, reports, avatars, HTTP 405, credentials and responsive layout");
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
