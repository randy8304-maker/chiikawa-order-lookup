"use strict";

const login = document.querySelector("#login");
const entry = document.querySelector("#create-order");
const change = document.querySelector("#change-password");
const add = document.querySelector("#add-admin");
const remember = document.querySelector("#remember");
const feedback = document.querySelector("#feedback");
const tabs = document.querySelectorAll(".tabs button");
const receipt = document.querySelector("#receipt");
const rememberedKey = "genki.admin.username";
const currency = new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD" });
let session = null;
let busy = false;
let requestId;

function message(text, error = false) {
  feedback.textContent = text;
  feedback.classList.toggle("error", error);
}

function saveUsername() {
  try {
    if (remember.checked) localStorage.setItem(rememberedKey, session.username);
    else localStorage.removeItem(rememberedKey);
  } catch {
    message("此瀏覽器無法記住帳號。");
  }
}

try {
  login.elements.username.value = localStorage.getItem(rememberedKey) || "";
  remember.checked = Boolean(login.elements.username.value);
} catch {
  remember.disabled = true;
}

function selectTab(button) {
  for (const tab of tabs) {
    tab.setAttribute("aria-pressed", String(tab === button));
    document.getElementById(tab.getAttribute("aria-controls")).hidden = tab !== button;
  }
  message("");
}

tabs.forEach(tab => tab.addEventListener("click", () => selectTab(tab)));

function displaySession() {
  document.querySelector("#login-panel").hidden = Boolean(session);
  document.querySelector("#session").hidden = !session;
  document.querySelector("#workspace").hidden = !session;
  document.querySelector("#operator").textContent = session?.username || "";
  selectTab(tabs[0]);
}

const buyerInput = entry.elements.buyerIds;
const itemList = document.querySelector("#items");

function parseBuyers() {
  const unique = new Map();
  for (const raw of buyerInput.value.split(/[\r\n,，]/)) {
    const id = raw.trim();
    if (id && !unique.has(id.toLowerCase())) unique.set(id.toLowerCase(), id);
  }
  return Array.from(unique.values());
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

function addItem() {
  const row = document.querySelector("#item-template").content.firstElementChild.cloneNode(true);
  row.addEventListener("input", () => updateBalance(row));
  row.querySelector(".remove-item").addEventListener("click", () => {
    row.remove();
    updateItems();
  });
  itemList.append(row);
  updateBalance(row);
  updateItems();
  return row;
}

buyerInput.addEventListener("input", updateBuyers);
document.querySelector("#add-item").addEventListener("click", () => {
  addItem().querySelector("[name=name]").focus();
});

function resetOrder(keepMonth) {
  const month = entry.elements.month.value;
  entry.reset();
  entry.elements.month.value = keepMonth ? month :
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(new Date());
  requestId = crypto.randomUUID();
  entry.hidden = false;
  receipt.hidden = true;
  document.querySelector("#summary").replaceChildren();
  itemList.replaceChildren();
  addItem();
  updateBuyers();
}

document.querySelector("#next").addEventListener("click", () => {
  resetOrder(true);
  message("");
  buyerInput.focus();
});

function showReceipt({ createdCount, summary }) {
  const { buyerIds, month, items } = summary;
  receipt.querySelector("h2").textContent = "已登記 " + createdCount + " 筆訂單";
  const fields = [
    ["開團月份", month], ["買家（" + buyerIds.length + " 位）", buyerIds.join("、")],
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

function logout() {
  session = null;
  change.reset();
  add.reset();
  resetOrder(false);
  login.elements.password.value = "";
  if (!remember.checked) login.elements.username.value = "";
  displaySession();
}

document.querySelector("#logout").addEventListener("click", logout);

async function send(action, fields) {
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
    if (!response.ok) throw new Error();
    data = await response.json();
  } catch {
    throw new Error(action === "create_order" ? "未收到登記結果，請先核對試算表再重試。" : "連線失敗，請稍後再試。");
  } finally {
    clearTimeout(timer);
  }

  if (data?.error === "missing_id") throw new Error("請先更新 Apps Script 的管理功能部署版本。");
  if (data?.ok !== true) throw new Error(data?.message || "操作失敗，請稍後再試。");
  if (data.role !== "admin" || typeof data.username !== "string" ||
      data.username.toLowerCase() !== fields.username.trim().toLowerCase()) {
    throw new Error("無法確認管理員身分，請檢查 Apps Script 的部署版本。");
  }
  return data;
}

function onSubmit(form, operation) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(form));
    const controls = document.querySelectorAll("button:enabled, input:enabled, textarea:enabled");
    const submit = form.querySelector("[type=submit]");
    const label = submit.textContent;
    submit.textContent = form === entry ? "訂單寫入中…" : "處理中…";
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    message("處理中…");
    try {
      await operation(fields);
    } catch (error) {
      message(error.message, true);
    } finally {
      busy = false;
      submit.textContent = label;
      controls.forEach(control => { control.disabled = false; });
    }
  });
}

onSubmit(login, async fields => {
  const data = await send("admin_login", fields);
  session = { username: data.username, password: fields.password };
  login.elements.username.value = data.username;
  login.elements.password.value = "";
  resetOrder(false);
  displaySession();
  saveUsername();
});

onSubmit(entry, async ({ month }) => {
  const buyerIds = parseBuyers();
  const items = Array.from(itemList.children, row =>
    Object.fromEntries(Array.from(row.querySelectorAll("input"), input => [input.name, input.value]))
  );
  const result = await send("create_order", {
    ...session, requestId, month, buyerIds: JSON.stringify(buyerIds), items: JSON.stringify(items),
  });
  if (!result.summary || result.createdCount !== buyerIds.length * items.length) {
    throw new Error("無法確認登記筆數，請先核對試算表。");
  }
  message("");
  showReceipt(result);
});

onSubmit(change, async ({ oldPassword, newPassword, confirmation }) => {
  if (newPassword !== confirmation) throw new Error("兩次輸入的新密碼不一致。");
  await send("change_password", { username: session.username, oldPassword, newPassword });
  session.password = newPassword;
  change.reset();
  message("密碼已更新。");
});

onSubmit(add, async fields => {
  const result = await send("add_admin", { ...session, ...fields });
  add.reset();
  message("已新增管理員「" + result.newUsername + "」。");
});
