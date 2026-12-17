"use strict";

const login = document.querySelector("#login");
const recovery = document.querySelector("#recovery");
const requestReset = document.querySelector("#request-reset");
const confirmReset = document.querySelector("#confirm-reset");
const emailForm = document.querySelector("#email-form");
const emailStatus = document.querySelector("#email-status");
let emailOwner;
const entry = document.querySelector("#create-order");
const change = document.querySelector("#change-password");
const add = document.querySelector("#add-admin");
const avatarForm = document.querySelector("#avatar-form");
const saveAvatar = document.querySelector("#save-avatar");
const avatarFile = document.querySelector("#avatar-file");
const presets = document.querySelector("#presets");
// 角色頭像來源 https://www.popdaily.com.tw/forum/japan/1519527
const avatarNames = {
  chiikawa: "吉伊卡哇", hachiware: "小八貓", usagi: "烏薩奇",
  momonga: "小桃", kurimanju: "栗子饅頭", rakko: "海獺勇者",
};
let selectedAvatar;
let avatarSync;
const remember = document.querySelector("#remember");
const rememberPassword = document.querySelector("#remember-password");
const feedback = document.querySelector("#feedback");
const tabs = document.querySelectorAll(".tabs button");
const receipt = document.querySelector("#receipt");
const rememberedKey = "genki.admin.username";
const legacyPasswordKey = "genki.admin.password";
const rememberedPassword = createCredentialStore("genki.admin.rememberedPassword", "remember:");
const adminSession = createAdminSession(logout);
const currency = new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD" });
let session = null;
let supportsBatchName = false;
let busy = false;
let requestId;

function message(text, error = false, form) {
  const target = form?.querySelector(".notice") || feedback;
  target.textContent = text;
  target.classList.toggle("error", error);
}

// 保持後端使用的角色代號。舊檔名或路徑只取白名單內的名稱，不直接載入儲存的網址。
function normalizeAvatar(value) {
  if (typeof value !== "string" || value.startsWith("data:")) return value;
  const name = value.trim().split(/[?#]/)[0].split("/").pop().replace(/\.(svg|webp)$/i, "").toLowerCase();
  return Object.hasOwn(avatarNames, name) ? name : "";
}

function avatarSource(value) {
  if (Object.hasOwn(avatarNames, value)) return "./assets/avatars/" + value + ".webp";
  if (typeof value === "string" && value.length <= 32000 &&
      /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
  return "";
}

function previewAvatar(value) {
  selectedAvatar = value;
  document.querySelector("#avatar-preview").src = avatarSource(value);
  for (const button of presets.children) {
    button.setAttribute("aria-pressed", String(button.value === value));
  }
  avatarFile.value = "";
  saveAvatar.disabled = false;
  message("", false, avatarForm);
}

for (const [value, label] of Object.entries(avatarNames)) {
  const button = document.createElement("button");
  button.type = "button";
  button.value = value;
  button.title = label;
  const img = new Image();
  img.className = "avatar";
  img.src = avatarSource(value);
  img.alt = label;
  button.append(img);
  button.addEventListener("click", () => previewAvatar(value));
  presets.append(button);
}

function avatarKey() {
  return "genki.admin.avatar." + session.username.trim().toLowerCase();
}

function storeAvatar(value) {
  try {
    localStorage.setItem(avatarKey(), value);
    return true;
  } catch {
    return false;
  }
}

function loadAvatar(data) {
  avatarSync = typeof data?.avatar === "string";
  let value = normalizeAvatar(data?.avatar);
  if (avatarSource(value)) {
    storeAvatar(value);
  } else if (session) {
    try {
      const local = localStorage.getItem(avatarKey());
      value = normalizeAvatar(local);
      if (value !== local && avatarSource(value)) storeAvatar(value);
    } catch { /* 無法讀取時使用預設頭像 */ }
  }
  previewAvatar(avatarSource(value) ? value : "chiikawa");
  document.querySelector("#operator-avatar").src = avatarSource(selectedAvatar);
  document.querySelector("#account-name").textContent = session?.username || "";
}

async function compressAvatar(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 144;
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff4f7";
    context.fillRect(0, 0, 144, 144);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 144, 144);
    for (const quality of [0.86, 0.7, 0.5]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (avatarSource(data)) return data;
    }
    throw new Error("Image too large");
  } finally {
    bitmap.close();
  }
}

avatarFile.addEventListener("change", async () => {
  const file = avatarFile.files[0];
  if (!file) return;
  saveAvatar.disabled = true;
  message("正在處理圖片…", false, avatarForm);
  try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      throw new Error("Invalid image");
    }
    const value = await compressAvatar(file);
    if (avatarFile.files[0] === file) previewAvatar(value);
  } catch {
    if (avatarFile.files[0] !== file) return;
    avatarFile.value = "";
    saveAvatar.disabled = false;
    message("無法處理圖片，請選擇 10 MB 以內的 JPG、PNG 或 WebP。", true, avatarForm);
  }
});

function setPasswordVisible(input, visible) {
  const button = input.closest(".password-field").querySelector(".password-toggle");
  input.type = visible ? "text" : "password";
  button.setAttribute("aria-pressed", String(visible));
  button.title = (visible ? "隱藏" : "顯示") + input.labels[0].textContent.trim();
}

function hidePasswords(root = document) {
  for (const input of root.querySelectorAll('.password-field input[type="text"]')) {
    setPasswordVisible(input, false);
  }
}

const toggleTemplate = document.querySelector("#password-toggle").content;
for (const field of document.querySelectorAll(".password-field")) {
  const input = field.querySelector("input");
  const button = toggleTemplate.firstElementChild.cloneNode(true);
  input.spellcheck = false;
  input.autocapitalize = "none";
  input.setAttribute("autocorrect", "off");
  button.setAttribute("aria-controls", input.id);
  button.addEventListener("click", () => setPasswordVisible(input, input.type === "password"));
  field.append(button);
  setPasswordVisible(input, false);
  button.setAttribute("aria-label", button.title);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hidePasswords();
});

async function saveLogin(account) {
  try {
    localStorage.removeItem(legacyPasswordKey);
    if (remember.checked) localStorage.setItem(rememberedKey, account.username);
    else localStorage.removeItem(rememberedKey);
    if (remember.checked && rememberPassword.checked) await rememberedPassword.save(account);
    else rememberedPassword.remove();
    return "";
  } catch {
    rememberPassword.checked = false;
    return "此瀏覽器無法儲存登入偏好，請確認儲存權限。";
  }
}

let autofilledFor = "";
async function restoreLogin() {
  let legacy, username;
  try {
    // 先刪除舊版明文，再嘗試轉存。即使加密失敗也不寫回明文。
    legacy = localStorage.getItem(legacyPasswordKey);
    localStorage.removeItem(legacyPasswordKey);
    username = localStorage.getItem(rememberedKey) || "";
  } catch {
    remember.disabled = true;
    rememberPassword.disabled = true;
    return;
  }
  login.elements.username.value = username;
  remember.checked = Boolean(username);
  const record = rememberedPassword.read();
  try {
    if (username && legacy) {
      await rememberedPassword.save({ username, password: legacy });
      login.elements.password.value = legacy;
    } else if (username && record?.username === username) {
      login.elements.password.value = await rememberedPassword.decrypt(record);
    } else {
      rememberedPassword.remove(record);
      return;
    }
    rememberPassword.checked = true;
    autofilledFor = username.toLowerCase();
  } catch {
    rememberedPassword.remove(record);
    message("無法讀取已記住的密碼，請重新輸入。", true);
  }
}

function forgetPassword() {
  hidePasswords(login);
  rememberPassword.checked = false;
  if (autofilledFor) login.elements.password.value = "";
  autofilledFor = "";
  try {
    localStorage.removeItem(legacyPasswordKey);
    rememberedPassword.remove();
    if (!remember.checked) localStorage.removeItem(rememberedKey);
  } catch {
    message("無法清除登入紀錄，請檢查瀏覽器儲存權限。", true);
  }
}

rememberPassword.addEventListener("change", () => {
  if (rememberPassword.checked) remember.checked = true;
  else forgetPassword();
});
remember.addEventListener("change", () => {
  if (!remember.checked) forgetPassword();
});
login.elements.password.addEventListener("input", () => { autofilledFor = ""; });
login.elements.username.addEventListener("input", () => {
  if (autofilledFor && login.elements.username.value.trim().toLowerCase() !== autofilledFor) {
    hidePasswords(login);
    login.elements.password.value = "";
    autofilledFor = "";
    rememberPassword.checked = false;
  }
});

// 為瀏覽器捲動到的表單欄位預留兩列導覽的實際高度。
const mast = document.querySelector(".mast");
if (window.ResizeObserver) {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--admin-header-height", mast.offsetHeight + "px");
  }).observe(mast);
}

function selectTab(button) {
  hidePasswords();
  buyerSuggestions.close();
  batchSuggestions.close();
  for (const tab of tabs) {
    tab.setAttribute("aria-pressed", String(tab === button));
    document.getElementById(tab.getAttribute("aria-controls")).hidden = tab !== button;
  }
  if (button.getAttribute("aria-controls") === "settings") loadEmail();
  message("");
  window.scrollTo(0, 0);
}

tabs.forEach(tab => tab.addEventListener("click", () => selectTab(tab)));

document.querySelector("#brand-home").addEventListener("click", () => {
  if (!session) return window.scrollTo(0, 0);
  selectTab(tabs[0]);
  // 只有登記完成的摘要頁需要開新表單，尚未送出的內容原樣保留。
  if (!receipt.hidden) nextOrder();
});

document.querySelector("#account-settings").addEventListener("click", () => {
  selectTab(document.querySelector('.tabs [aria-controls="settings"]'));
});

function displaySession() {
  document.querySelector("#login-panel").hidden = Boolean(session);
  document.querySelector("#session").hidden = !session;
  document.querySelector("#admin-nav").hidden = !session;
  document.querySelector("#workspace").hidden = !session;
  document.querySelector("#operator").textContent = session?.username || "";
  selectTab(tabs[0]);
}

const buyerInput = entry.elements.buyerIds;
const itemList = document.querySelector("#items");
const draftStatus = document.querySelector("#draft-status");
const draftPrefix = "genki.admin.orderDraft.";
const unsavedDrafts = new Map();
let draftState;
let pendingDraftSave;
let lastDraft;
const query = document.querySelector("#query-orders");
const exactBatch = document.querySelector("#exact-batch");
const batchSuggestions = setupBatchSuggestions(
  { form: entry, menu: document.querySelector("#entry-batches") },
  { form: query, menu: document.querySelector("#report-batches"), exact: exactBatch },
);
const buyerSuggestions = setupBuyerSuggestions(
  { input: buyerInput, menu: document.querySelector("#buyer-suggestions") },
  {
    input: query.elements.buyerId,
    menu: document.querySelector("#query-buyer-suggestions"),
    onSelect: () => query.requestSubmit(),
  },
);
const resultArea = document.querySelector("#report-result");
const modeButtons = document.querySelectorAll(".report-modes button");
let queryMode = "buyer";

function clearReport() {
  resultArea.replaceChildren();
  message("", false, query);
}

function selectMode(mode) {
  buyerSuggestions.close();
  batchSuggestions.close();
  queryMode = mode;
  const buyer = mode === "buyer";
  for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  document.querySelector("#buyer-filter").hidden = !buyer;
  document.querySelector("#batch-filter").hidden = buyer;
  query.elements.buyerId.disabled = !buyer;
  query.elements.month.disabled = buyer;
  query.elements.batchName.disabled = buyer;
  query.querySelector(".filter-note").hidden = buyer;
  clearReport();
}

modeButtons.forEach(button => button.addEventListener("click", () => selectMode(button.dataset.mode)));
query.addEventListener("input", clearReport);
selectMode("buyer");

function reportNode(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function reportTable(title, labels, rows) {
  const card = reportNode("section");
  card.className = "panel";
  const table = reportNode("table");
  table.setAttribute("aria-label", title);
  const head = table.createTHead().insertRow();
  for (const label of labels) {
    const th = reportNode("th", label);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  for (const values of rows) {
    const line = body.insertRow();
    values.forEach((value, i) => {
      const cell = line.insertCell();
      cell.dataset.label = labels[i];
      const content = value instanceof Node ? value : reportNode("span", value);
      if (labels[i] === "狀態") content.className = value === "已結案" ? "closed" : "open";
      cell.append(content);
    });
  }
  card.append(reportNode("h2", title), table);
  resultArea.append(card);
}

const money = value => value == null ? "—" : currency.format(value);
const batchLabel = o => [o.month || "月份未填", o.batchName].filter(Boolean).join(" · ");
const statusLabel = o => ({ open: "未完成", closed: "已結案", cancelled: "已取消" })[o.status];

function reportButton(text, action) {
  const button = reportNode("button", text);
  button.type = "button";
  button.className = "copy";
  button.addEventListener("click", action);
  return button;
}

function orderActions(order) {
  const bar = reportNode("div");
  bar.className = "order-actions";
  if (order.status !== "cancelled") {
    bar.append(reportButton("修改", () => openOrder(order, "update_order")),
      reportButton("取消", () => openOrder(order, "cancel_order")));
  }
  bar.append(reportButton("紀錄", () => openOrder(order, "get_order_history")));
  return bar;
}

function orderDetails(title, orders, expanded = false) {
  const details = reportNode("details");
  details.className = "panel order-details";
  details.open = expanded;
  details.append(reportNode("summary", title + "（" + orders.length + " 筆）"));
  for (const o of orders) {
    const line = reportNode("div");
    const info = reportNode("div");
    info.append(reportNode("strong", o.buyerId + " · " + (o.name || "未命名商品") + " × " + (o.quantity ?? "—")),
      reportNode("p", batchLabel(o) + " · " + statusLabel(o)),
      reportNode("p", "總額 " + money(o.amount) + " · 訂金 " + money(o.deposit) + " · 尾款 " + money(o.balance)));
    line.append(info, orderActions(o));
    details.append(line);
  }
  resultArea.append(details);
}

function buyerText({ buyerId, orders, summary }) {
  const lines = ["Genki 代購｜訂單明細", "社團 ID · " + buyerId];
  const groups = new Map();
  for (const order of orders) {
    const label = batchLabel(order);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(order);
  }
  for (const [label, group] of groups) {
    lines.push("", "【" + label + "】");
    for (const o of group) {
      lines.push("・" + (o.name || "商品名稱待補") + " × " + (o.quantity ?? "待補") + "（" + statusLabel(o) + "）",
        "  金額 " + money(o.amount) + "｜訂金 " + money(o.deposit) + "｜尾款 " + money(o.balance));
    }
  }
  lines.push("", "共 " + summary.count + " 筆｜總金額 " + money(summary.amount),
    "訂金合計 " + money(summary.deposit) + "｜尾款合計 " + money(summary.balance),
    "未結案尾款 " + money(summary.outstanding));
  if (summary.incomplete) lines.push("部分資料待補，合計僅包含已登記的有效金額。");
  return lines.join("\n");
}

function copyBuyerControl(data) {
  const box = reportNode("div");
  box.className = "copy-buyer";
  const notice = reportNode("span");
  notice.setAttribute("role", "status");
  const button = reportButton("一鍵複製訂單明細", async () => {
    if (!adminSession.check()) return;
    const text = buyerText(data);
    box.querySelector("textarea")?.remove();
    try {
      await navigator.clipboard.writeText(text);
      notice.textContent = "已複製 " + data.buyerId + " 的訂單明細";
    } catch {
      const manual = reportNode("textarea");
      manual.setAttribute("aria-label", "可手動複製的明細");
      manual.readOnly = true;
      manual.rows = 6;
      manual.value = text;
      box.append(manual);
      manual.select();
      notice.textContent = "瀏覽器未允許複製，請手動複製下方文字。";
    }
  });
  box.append(button, notice);
  return box;
}

function renderReport(data) {
  const { summary, orders, products, buyers, cancelled = [] } = data;
  if (!summary.count && !cancelled.length) {
    message("查無符合條件的訂單，請確認查詢條件。", false, query);
    return;
  }
  const byBuyer = queryMode === "buyer";
  const manageable = Boolean(orders?.[0]?.orderId);
  const metrics = byBuyer ? [
    ["總訂單筆數", summary.count + " 筆"], ["總金額", money(summary.amount)],
    ["已收訂金", money(summary.deposit)], ["待收尾款", money(summary.outstanding)],
  ] : [
    ["總金額", money(summary.amount)], ["總訂金", money(summary.deposit)], ["總尾款", money(summary.balance)],
    ["買家人數", summary.buyerCount + " 位"], ["商品總件數", summary.quantity + " 件"],
  ];
  const card = reportNode("section");
  card.className = "panel report-summary";
  card.append(reportNode("h2", byBuyer ? "買家 · " + data.buyerId : "開團統計"));
  if (!byBuyer && data.batches.length) card.append(reportNode("p", data.batches.join("、")));
  const list = reportNode("dl");
  for (const [label, value] of metrics) {
    const pair = reportNode("div");
    pair.append(reportNode("dt", label), reportNode("dd", value));
    list.append(pair);
  }
  card.append(list);
  if (byBuyer) card.append(reportNode("p", "待收尾款只計入未結案訂單。"));
  if (byBuyer && summary.count) card.append(copyBuyerControl(data));
  if (cancelled.length) card.append(reportNode("p", "已排除 " + cancelled.length + " 筆取消訂單。"));
  if (summary.count && !manageable) card.append(reportNode("p", "請更新 Apps Script 部署以啟用修改、取消及操作紀錄。"));
  if (summary.incomplete) card.append(reportNode("p", "部分數量或金額空白或格式異常，統計已略過這些欄位，請核對試算表。"));
  resultArea.append(card);

  if (byBuyer && summary.count) {
    reportTable("買家訂單清單", ["開團月份／批次", "商品名稱", "數量", "總金額", "訂金", "尾款", "狀態", ...(manageable ? ["操作"] : [])],
      orders.map(o => [
        [o.month || "月份未填", o.batchName].filter(Boolean).join("\n"), o.name || "未命名商品", o.quantity ?? "—",
        money(o.amount), money(o.deposit), money(o.balance), statusLabel(o), ...(manageable ? [orderActions(o)] : []),
      ]));
  } else if (summary.count) {
    reportTable("商品採購彙總表", ["商品名稱", "總數量", "總金額"],
      products.map(p => [p.name || "未命名商品", p.quantity, money(p.amount)]));
    reportTable("買家訂單明細表", ["買家社團 ID", "商品與數量", "個人小計", "訂金", "尾款"],
      buyers.map(b => [
        b.buyerId, b.items.map(item => (item.name || "未命名商品") + " × " + (item.quantity ?? "—")).join("\n"),
        money(b.amount), money(b.deposit), money(b.balance),
      ]));
    if (manageable) orderDetails("逐筆管理訂單", orders);
  }
  if (cancelled.length) orderDetails("已取消的訂單", cancelled, !summary.count);
  message("共查到 " + summary.count + " 筆訂單。", false, query);
}

function parseBuyers() {
  return Array.from(buyerIdsFrom(buyerInput.value).values());
}

function updatePreview(count = parseBuyers().length) {
  const items = itemList.childElementCount;
  document.querySelector("#preview").textContent =
    count + " 位買家 × " + items + " 樣商品 = " + count * items + " 筆訂單";
}

function updateBuyers() {
  const buyers = parseBuyers();
  buyerInput.setCustomValidity(buyers.length ? "" : "請至少輸入一位買家社團 ID。");
  document.querySelector("#buyer-count").textContent = "目前共 " + buyers.length + " 位買家";
  document.querySelector("#buyer-tags").replaceChildren(...buyers.map(id => {
    const tag = document.createElement("li");
    tag.textContent = id;
    return tag;
  }));
  updatePreview(buyers.length);
}

function updateBalance(row) {
  const amount = Math.round(row.querySelector("[name=amount]").valueAsNumber * 100);
  const input = row.querySelector("[name=deposit]");
  const deposit = Math.round(input.valueAsNumber * 100);
  input.setCustomValidity(deposit > amount ? "訂金不可超過商品總金額。" : "");
  const balance = (amount - deposit) / 100;
  row.querySelector("output").value = Number.isFinite(balance) ? currency.format(balance) : "—";
}

function updateItems() {
  Array.from(itemList.children).forEach((row, index) => {
    const title = "商品 " + (index + 1);
    row.setAttribute("aria-label", title);
    row.querySelector(".item-number").textContent = title;
    const remove = row.querySelector(".remove-item");
    remove.disabled = itemList.childElementCount === 1;
    remove.setAttribute("aria-label", "刪除" + title);
  });
  updatePreview();
}

// 更新後首次開啟後台時，連同其他帳號的舊草稿一併轉存。轉存不會觸發送單。
async function migrateDrafts() {
  let keys;
  try { keys = Object.keys(localStorage).filter(key => key.startsWith(draftPrefix)); }
  catch { return; }
  for (const key of keys) {
    let raw;
    try {
      raw = localStorage.getItem(key);
      const old = JSON.parse(raw);
      if (!old || !Object.hasOwn(old, "buyerIds") || !Array.isArray(old.items)) continue;
    } catch { continue; }
    try {
      const cipher = await openDraftCipher(key);
      const encrypted = await cipher.encrypt(raw);
      if (localStorage.getItem(key) === raw) localStorage.setItem(key, encrypted);
    } catch {
      // 無法轉存時只留在此頁記憶體，讓本人登入後仍可取回。
      try {
        if (localStorage.getItem(key) !== raw) continue;
        unsavedDrafts.set(key, raw);
        localStorage.removeItem(key);
      } catch {
        message("無法存取本機草稿，請確認瀏覽器儲存權限。", true);
      }
    }
  }
}

function draftMessage(text, error = false) {
  if (draftStatus.textContent !== text) draftStatus.textContent = text;
  draftStatus.classList.toggle("error", error);
}

// 保存原始輸入（含換行、未填完的數字），送單時才整理買家名單及批次。
function orderDraft() {
  return {
    requestId, buyerIds: buyerInput.value, month: entry.elements.month.value,
    batchName: entry.elements.batchName.value,
    items: Array.from(itemList.children, row =>
      Object.fromEntries(Array.from(row.querySelectorAll("input"), input => [input.name, input.value]))
    ),
  };
}

function saveDraft() {
  const state = draftState;
  if (!session || entry.hidden || !state) return;
  const snapshot = JSON.stringify(orderDraft());
  // 欄位失焦時的 change 可能重複先前的 input，避免覆蓋另一分頁較新的內容。
  if (snapshot === lastDraft) return;
  lastDraft = snapshot;
  draftMessage("草稿加密儲存中…");
  pendingDraftSave = writeDraft(state, snapshot, ++state.revision);
}

async function writeDraft(state, snapshot, revision) {
  try {
    if (!state.cipher) state.cipher = await openDraftCipher(state.key);
    const encrypted = await state.cipher.encrypt(snapshot);
    // 加密可能反序完成，只允許同一份草稿最後一次編輯寫入。
    if (revision !== state.revision) return;
    localStorage.setItem(state.key, encrypted);
    state.saved = encrypted;
    unsavedDrafts.delete(state.key);
    if (draftState === state) draftMessage("草稿已加密儲存在此瀏覽器");
  } catch {
    if (revision !== state.revision) return;
    unsavedDrafts.set(state.key, snapshot);
    if (draftState === state) {
      lastDraft = null;
      draftMessage("草稿儲存失敗，請勿重新整理或關閉頁面。", true);
    }
  }
}

async function restoreDraft() {
  const key = draftPrefix + session.username.trim().toLowerCase();
  const state = { key, revision: 0 };
  draftState = state;
  try {
    await pendingDraftSave;
    if (draftState !== state) return;
    const inMemory = unsavedDrafts.get(key);
    if (!inMemory) state.cipher = await openDraftCipher(key);
    if (draftState !== state) return;
    const raw = inMemory ? null : localStorage.getItem(key);
    if (!inMemory && raw === null) return resetOrder();
    const draft = JSON.parse(inMemory ?? await state.cipher.decrypt(raw));
    if (draftState !== state) return;
    const validItem = item => ["name", "quantity", "amount", "deposit"].every(key => typeof item?.[key] === "string");
    if (!draft?.requestId || !["requestId", "buyerIds", "month", "batchName"].every(key => typeof draft[key] === "string") ||
        !Array.isArray(draft.items) || !draft.items.length || !draft.items.every(validItem)) {
      throw new Error("Invalid draft");
    }
    resetOrder(draft);
    if (inMemory) {
      draftMessage("草稿僅保留在本頁，請勿重新整理或關閉頁面。", true);
    } else {
      state.saved = raw;
      draftMessage("已還原此帳號在本機的加密草稿");
    }
  } catch {
    if (draftState !== state) return;
    resetOrder();
    draftMessage(state.cipher ? "無法讀取本機草稿，請確認內容後再送出。" :
      "無法啟用加密儲存，請勿重新整理或關閉頁面。", true);
  }
}

function addItem(item) {
  const row = document.querySelector("#item-template").content.firstElementChild.cloneNode(true);
  if (item) {
    for (const input of row.querySelectorAll("input")) input.value = item[input.name];
  }
  row.addEventListener("input", () => updateBalance(row));
  row.querySelector(".remove-item").addEventListener("click", () => {
    row.remove();
    updateItems();
    saveDraft();
  });
  itemList.append(row);
  updateBalance(row);
  return row;
}

buyerInput.addEventListener("input", updateBuyers);
entry.addEventListener("input", saveDraft);
entry.addEventListener("change", saveDraft);
document.querySelector("#add-item").addEventListener("click", () => {
  const row = addItem();
  updateItems();
  saveDraft();
  row.querySelector("[name=name]").focus();
});

function resetOrder(values = {}) {
  entry.reset();
  buyerInput.value = values.buyerIds ?? "";
  entry.elements.batchName.value = values.batchName ?? "";
  entry.elements.month.value = values.month ??
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(new Date());
  // 重試時沿用原編號，讓後端能辨識回應遺失的同一筆登記。
  requestId = values.requestId ?? crypto.randomUUID();
  entry.hidden = false;
  receipt.hidden = true;
  document.querySelector("#summary").replaceChildren();
  itemList.replaceChildren();
  if (values.items) values.items.forEach(addItem);
  else addItem();
  updateItems();
  updateBuyers();
  lastDraft = JSON.stringify(orderDraft());
  draftMessage("草稿會自動加密儲存在此瀏覽器");
}

function nextOrder() {
  resetOrder({ month: entry.elements.month.value, batchName: entry.elements.batchName.value });
}

document.querySelector("#next").addEventListener("click", () => {
  nextOrder();
  message("");
  buyerInput.focus();
});

function showReceipt({ createdCount, summary }) {
  const { buyerIds, month, items } = summary;
  receipt.querySelector("h2").textContent = "已登記 " + createdCount + " 筆訂單";
  const fields = [
    ["開團月份", month],
    ...(summary.batchName ? [["開團名稱／批次", summary.batchName]] : []),
    ["買家（" + buyerIds.length + " 位）", buyerIds.join("、")],
    ...items.map((item, i) => ["商品 " + (i + 1), [
      item.name + " × " + item.quantity, "總金額 " + currency.format(item.amount),
      "訂金 " + currency.format(item.deposit), "尾款 " + currency.format(item.balance),
    ].join(" · ")]),
  ];
  const details = document.querySelector("#summary");
  for (const [label, value] of fields) {
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value;
    details.append(term, detail);
  }
  entry.hidden = true;
  receipt.hidden = false;
  receipt.querySelector("h2").focus();
}

function logout(reason = "") {
  adminSession.clear();
  draftState = null;
  session = null;
  supportsBatchName = false;
  buyerSuggestions.reset();
  batchSuggestions.reset();
  if (orderDialog.open) orderDialog.close();
  query.reset();
  selectMode("buyer");
  loadAvatar(null);
  emailOwner = null;
  emailForm.reset();
  emailForm.hidden = true;
  emailStatus.textContent = "";
  document.querySelectorAll(".notice").forEach(node => { node.textContent = ""; });
  change.reset();
  add.reset();
  resetOrder();
  login.elements.password.value = "";
  if (!remember.checked) login.elements.username.value = "";
  displaySession();
  if (reason) message(reason);
}

document.querySelector("#logout").addEventListener("click", () => logout());

async function send(action, fields) {
  const owner = session;
  const resetting = action === "request_password_reset" || action === "confirm_password_reset";
  if (!resetting && action !== "admin_login" && !adminSession.check()) throw new Error("請重新登入。");
  if (!ORDER_CONFIG.apiUrl) throw new Error("請先設定管理服務網址。");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  let data;
  try {
    const response = await fetch(ORDER_CONFIG.apiUrl, {
      method: "POST",
      body: new URLSearchParams({ action, ...fields }),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok && action === "save_avatar") {
      data = { ok: false, message: "頭像服務回應 HTTP " + response.status + "，請確認 Apps Script 部署設定。" };
    } else {
      if (!response.ok) throw new Error();
      data = await response.json();
    }
  } catch {
    if (action === "update_order" || action === "cancel_order") {
      throw new Error("未收到更新結果，請先重新查詢並核對操作紀錄。");
    }
    throw new Error(action === "create_order" ? "未收到登記結果，請先核對試算表再重試。" : "連線失敗，請稍後再試。");
  } finally {
    clearTimeout(timer);
  }

  if (owner && (owner !== session || !adminSession.check())) throw new Error("登入已結束。");
  if (owner && data?.error === "invalid_credentials" && action !== "change_password") {
    logout("登入憑證已失效，請重新登入。");
    throw new Error("登入已結束。");
  }
  if (data?.error === "missing_id") throw new Error("請先更新 Apps Script 的管理功能部署版本。");
  if (data?.error === "unknown_action" && (resetting || action === "get_email" || action === "save_email")) {
    throw new Error("請將 Apps Script 更新至支援電子郵件復原的版本。");
  }
  if (data?.ok !== true) throw new Error(data?.message || "操作失敗，請稍後再試。");
  if (resetting) return data;
  if (data.role !== "admin" || typeof data.username !== "string" ||
      data.username.toLowerCase() !== fields.username.trim().toLowerCase()) {
    throw new Error("無法確認管理員身分，請檢查 Apps Script 的部署版本。");
  }
  return data;
}

function onSubmit(form, operation, button) {
  const publicForm = form === login || form === requestReset || form === confirmReset;
  const target = button || form;
  target.addEventListener(button ? "click" : "submit", async event => {
    event.preventDefault();
    if (busy) return;
    if (!publicForm && !adminSession.check()) return;
    hidePasswords(form);
    const fields = button ? {} : Object.fromEntries(new FormData(form));
    const controls = document.querySelectorAll("button:enabled, input:enabled, textarea:enabled");
    const submit = button || form.querySelector("[type=submit]");
    const label = submit.textContent;
    submit.textContent = form === entry ? "訂單寫入中…" : form === query ? "查詢中…" : "處理中…";
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    message("處理中…", false, form);
    try {
      await operation(fields);
    } catch (error) {
      if (publicForm || session) message(error.message, true, form);
    } finally {
      busy = false;
      submit.textContent = label;
      controls.forEach(control => { control.disabled = false; });
    }
  });
}

async function enterWorkspace(data, password) {
  session = { username: data.username, password };
  const owner = session;
  supportsBatchName = data.supportsBatchName === true;
  autofilledFor = "";
  login.elements.username.value = data.username;
  login.elements.password.value = "";
  await restoreDraft();
  if (session !== owner) return;
  displaySession();
  loadAvatar(data);
  const suggestions = send("get_buyer_suggestions", { ...session, includeBatches: "true" });
  buyerSuggestions.load(suggestions);
  batchSuggestions.load(suggestions);
}

const persistenceWarning = "瀏覽器無法保存工作階段，重新整理後需再次登入。";
onSubmit(login, async fields => {
  const data = await send("admin_login", fields);
  const account = { username: data.username, password: fields.password };
  const saved = await adminSession.start(account, {
    supportsBatchName: data.supportsBatchName === true, avatarSync: typeof data.avatar === "string",
  });
  const warning = await saveLogin(account);
  await enterWorkspace(data, fields.password);
  if (!saved || warning) message((saved ? "" : persistenceWarning) + warning);
});

function showRecovery(step) {
  hidePasswords();
  login.hidden = Boolean(step);
  recovery.hidden = !step;
  requestReset.hidden = step !== requestReset;
  confirmReset.hidden = step !== confirmReset;
  document.querySelector("#login-title").textContent =
    !step ? "管理員登入" : step === requestReset ? "忘記密碼" : "重設密碼";
  message("");
  message("", false, requestReset);
  message("", false, confirmReset);
  confirmReset.reset();
  if (!step) requestReset.reset();
  const input = step ? step.querySelector("input") : login.elements.password;
  requestAnimationFrame(() => input.focus());
}

document.querySelector("#forgot-password").addEventListener("click", () => {
  requestReset.elements.username.value = login.elements.username.value.trim();
  showRecovery(requestReset);
});
document.querySelector("#back-to-login").addEventListener("click", () => showRecovery(null));
document.querySelector("#retry-reset").addEventListener("click", () => showRecovery(requestReset));

onSubmit(requestReset, async ({ username }) => {
  username = username.trim();
  if (!username) throw new Error("請輸入管理員帳號。");
  await send("request_password_reset", { username });
  requestReset.elements.username.value = username;
  showRecovery(confirmReset);
});

onSubmit(confirmReset, async ({ code, resetPassword, resetConfirmation }) => {
  if (!resetPassword.trim()) throw new Error("請輸入新密碼。");
  if (resetPassword !== resetConfirmation) throw new Error("兩次輸入的新密碼不一致。");
  const username = requestReset.elements.username.value.trim();
  await send("confirm_password_reset", { username, code, newPassword: resetPassword });
  // 只清除該帳號的舊密碼，不保存重設表單的密碼，也不自動登入。
  if (rememberedPassword.read()?.username.toLowerCase() === username.toLowerCase()) rememberedPassword.remove();
  autofilledFor = "";
  rememberPassword.checked = false;
  login.elements.username.value = username;
  login.elements.password.value = "";
  showRecovery(null);
  message("密碼已重設，請使用新密碼登入。");
});

function displayEmail(email) {
  emailStatus.textContent = email ? "已綁定 " + email : "尚未綁定信箱，忘記密碼時將無法收到驗證碼。";
  emailForm.elements.email.value = email;
  emailForm.hidden = false;
}

async function loadEmail() {
  if (!session || emailOwner === session) return;
  const owner = emailOwner = session;
  emailStatus.textContent = "正在讀取復原信箱…";
  try {
    const data = await send("get_email", session);
    if (session === owner) displayEmail(data.email);
  } catch (error) {
    if (session !== owner) return;
    emailOwner = null;
    emailStatus.textContent = error.message + " 請重新開啟帳號設定。";
  }
}

onSubmit(emailForm, async ({ email }) => {
  const data = await send("save_email", { ...session, email: email.trim() });
  displayEmail(data.email);
  message("復原信箱已儲存。", false, emailForm);
});

onSubmit(avatarForm, async () => {
  const saved = storeAvatar(selectedAvatar);
  const icon = document.querySelector("#operator-avatar");
  if (saved) icon.src = avatarSource(selectedAvatar);
  if (!avatarSync) {
    if (!saved) throw new Error("無法儲存頭像，請確認瀏覽器儲存權限。");
    message("已儲存於此瀏覽器。跨裝置同步需更新 Apps Script 並確認 admins 的 G 欄可用。", false, avatarForm);
    return;
  }
  try {
    const result = await send("save_avatar", { ...session, avatar: selectedAvatar });
    if (result.avatar !== selectedAvatar) throw new Error("未收到頭像儲存確認。");
    icon.src = avatarSource(selectedAvatar);
    message("頭像已儲存，其他裝置下次登入時會同步。", false, avatarForm);
  } catch (error) {
    if (!saved) throw error;
    throw new Error("僅儲存於此瀏覽器，尚未同步。請重試。" + error.message);
  }
}, saveAvatar);

async function loadReport() {
  buyerSuggestions.close();
  batchSuggestions.close();
  resultArea.replaceChildren();
  if (!supportsBatchName) throw new Error("請先將 Apps Script 的現有部署更新至支援訂單查詢的新版本，再重新登入。");
  const fields = query.elements;
  const filters = queryMode === "buyer" ? { buyerId: fields.buyerId.value.trim() } :
    { month: fields.month.value, batchName: fields.batchName.value.trim() };
  if (!Object.values(filters).some(Boolean)) throw new Error("請輸入買家社團 ID，或填寫開團月份或批次名稱。");
  if (filters.batchName && exactBatch.checked) filters.exactBatch = "true";
  const result = await send("query_orders", { ...session, mode: queryMode, ...filters });
  if (filters.exactBatch && result.exactBatch !== true) {
    throw new Error("目前部署尚未支援精準比對，請更新 Apps Script 後再查詢。");
  }
  renderReport(result);
}
onSubmit(query, loadReport);

const orderDialog = document.querySelector("#order-dialog");
const editor = document.querySelector("#edit-order");
const historyList = document.querySelector("#history-list");
let selectedOrder;

function eventTime(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date.toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }) : "";
}

function renderHistory(order, events) {
  historyList.replaceChildren();
  const describe = o => [statusLabel(o), o.name + " × " + (o.quantity ?? "—"), "金額 " + money(o.amount),
    "訂金 " + money(o.deposit), "尾款 " + money(o.balance), "備註 " + (o.note || "無")].join(" · ");
  for (const event of events) {
    const title = event.action === "cancel_order" ? "取消訂單" : "修改訂單";
    const block = reportNode("div");
    block.append(reportNode("strong", title + " · " + event.operator + " · " + eventTime(event.at)),
      reportNode("p", "原本　" + describe(event.before)), reportNode("p", "更新　" + describe(event.after)));
    if (event.result !== "applied") block.append(reportNode("p", "這次寫入尚未確認，請核對試算表。"));
    historyList.append(block);
  }
  if (order.createdAt) historyList.append(reportNode("p", "新增訂單 · " + order.createdBy + " · " + eventTime(order.createdAt)));
  else historyList.append(reportNode("p", "此筆為舊訂單，未記錄建立時間。"));
}

async function openOrder(order, action) {
  if (!adminSession.check() || busy) return;
  const history = action === "get_order_history";
  const cancel = action === "cancel_order";
  selectedOrder = order;
  document.querySelector("#dialog-title").textContent = history ? "操作紀錄" : cancel ? "確認取消訂單" : "修改訂單";
  document.querySelector("#order-context").textContent = [
    order.buyerId + " · " + batchLabel(order), order.name + " × " + (order.quantity ?? "—") + " · " + money(order.amount) + " · " + statusLabel(order),
    "訂單編號 " + order.orderId, order.updatedBy && "最後更新 " + order.updatedBy + " · " + eventTime(order.updatedAt),
  ].filter(Boolean).join("\n");
  editor.hidden = history;
  editor.dataset.action = action;
  document.querySelector("#order-history").hidden = !history;
  const fields = document.querySelector("#edit-fields");
  fields.disabled = fields.hidden = cancel || history;
  document.querySelector("#cancel-warning").hidden = !cancel;
  editor.querySelector("[type=submit]").textContent = cancel ? "確認取消訂單" : "儲存修改";
  message("", false, editor);
  if (!cancel && !history) {
    for (const key of ["name", "quantity", "amount", "deposit", "note"]) {
      editor.elements.namedItem(key).value = order[key] ?? "";
    }
    updateBalance(editor);
  }
  historyList.textContent = history ? "讀取中…" : "";
  orderDialog.showModal();
  orderDialog.scrollTop = 0;
  if (history) {
    try {
      const result = await send(action, { ...session, orderId: order.orderId });
      if (selectedOrder === order) renderHistory(order, result.events);
    } catch (error) {
      if (selectedOrder === order) historyList.textContent = error.message;
    }
  }
}

editor.addEventListener("input", () => updateBalance(editor));
orderDialog.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => orderDialog.close()));
orderDialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
orderDialog.addEventListener("close", () => {
  if (orderDialog.open) return;
  selectedOrder = null;
  editor.reset();
  historyList.replaceChildren();
  document.querySelector("#order-context").textContent = "";
});

onSubmit(editor, async fields => {
  const action = editor.dataset.action;
  const { orderId, version } = selectedOrder;
  const result = await send(action, { ...session, ...fields, orderId, version });
  if (result.orderId !== orderId) throw new Error("無法確認更新結果，請重新查詢。");
  orderDialog.close();
  const success = action === "cancel_order" ? "已取消訂單。" : "已儲存修改。";
  try {
    await loadReport();
    message(success, false, query);
  } catch {
    if (session) message(success + "請重新查詢最新資料。", true, query);
  }
});

onSubmit(entry, async ({ month, batchName }) => {
  batchName = batchName.trim();
  if (batchName && !supportsBatchName) {
    throw new Error("尚未送出。請更新 Apps Script 部署並重新登入，以儲存開團批次。");
  }
  const buyerIds = parseBuyers();
  const { items } = orderDraft();
  const state = draftState;
  await pendingDraftSave;
  if (state !== draftState) return;
  const result = await send("create_order", {
    ...session, requestId, month, batchName, buyerIds: JSON.stringify(buyerIds), items: JSON.stringify(items),
  });
  if (!result.summary || result.createdCount !== buyerIds.length * items.length) {
    throw new Error("無法確認登記筆數，請先核對試算表。");
  }
  // 送單期間其他分頁可能已經更新草稿，只清除此筆送出的版本。
  try {
    unsavedDrafts.delete(state.key);
    if (state.saved && localStorage.getItem(state.key) === state.saved) localStorage.removeItem(state.key);
    state.saved = null;
    message("");
  } catch {
    message("訂單已登記，但無法清除本機草稿，請勿重複送出。", true);
  }
  clearReport();
  buyerSuggestions.close();
  buyerSuggestions.record(result.summary);
  batchSuggestions.record(result.summary);
  showReceipt(result);
});

onSubmit(change, async ({ oldPassword, newPassword, confirmation }) => {
  if (newPassword !== confirmation) throw new Error("兩次輸入的新密碼不一致。");
  await send("change_password", { username: session.username, oldPassword, newPassword });
  session.password = newPassword;
  const saved = await adminSession.start(session, { supportsBatchName, avatarSync });
  change.reset();
  message("密碼已更新。" + (saved ? "" : persistenceWarning), false, change);
  try {
    if (rememberPassword.checked && localStorage.getItem(rememberedKey) === session.username &&
        rememberedPassword.read()?.username === session.username) {
      await rememberedPassword.save(session);
    }
  } catch {
    message("密碼已更新，但瀏覽器無法更新儲存的密碼。", true, change);
  }
});

onSubmit(add, async fields => {
  const result = await send("add_admin", { ...session, ...fields });
  add.reset();
  message("已新增管理員「" + result.newUsername + "」。", false, add);
});

history.scrollRestoration = "manual";
Promise.all([restoreLogin(), migrateDrafts()]).then(() => adminSession.restore()).then(saved => {
  if (saved) {
    enterWorkspace({
      username: saved.username, supportsBatchName: saved.supportsBatchName,
      avatar: saved.avatarSync ? "" : undefined,
    }, saved.password);
  } else {
    document.querySelector("#login-panel").hidden = false;
  }
});
