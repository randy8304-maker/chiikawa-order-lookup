"use strict";

const login = document.querySelector("#login");
const entry = document.querySelector("#create-order");
const change = document.querySelector("#change-password");
const add = document.querySelector("#add-admin");
const remember = document.querySelector("#remember");
const savePassword = document.querySelector("#save-password");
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

document.querySelector("#save-option").hidden = !(window.PasswordCredential && navigator.credentials?.store);
function offerPasswordSave() {
  if (!savePassword.checked) return;
  const credential = new PasswordCredential({ id: session.username, password: session.password });
  navigator.credentials.store(credential).catch(() => message("請使用瀏覽器的密碼管理員儲存密碼。"));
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

function updateBalance() {
  const amount = Math.round(entry.elements.amount.valueAsNumber * 100);
  const deposit = Math.round(entry.elements.deposit.valueAsNumber * 100);
  entry.elements.deposit.setCustomValidity(deposit > amount ? "訂金不可超過商品總金額。" : "");
  const balance = (amount - deposit) / 100;
  document.querySelector("#balance").value = Number.isFinite(balance) ? currency.format(balance) : "—";
}

function resetOrder(keepMonth) {
  const month = entry.elements.month.value;
  entry.reset();
  entry.elements.month.value = keepMonth ? month :
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(new Date());
  requestId = crypto.randomUUID();
  entry.hidden = false;
  receipt.hidden = true;
  document.querySelector("#summary").replaceChildren();
  updateBalance();
}

entry.addEventListener("input", updateBalance);
document.querySelector("#next").addEventListener("click", () => {
  resetOrder(true);
  message("");
  entry.elements.buyerId.focus();
});

function showReceipt(order) {
  const summary = document.querySelector("#summary");
  const fields = [
    ["下單人社團 ID", order.buyerId], ["開團月份", order.month],
    ["商品名稱", order.name], ["數量", order.quantity],
    ["商品總金額", currency.format(order.amount)], ["訂金", currency.format(order.deposit)],
    ["尾款", currency.format(order.balance)],
  ];
  for (const [label, value] of fields) {
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value;
    summary.append(term, detail);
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
  savePassword.checked = false;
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
    const controls = document.querySelectorAll("button:enabled, input:enabled");
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    message("處理中…");
    try {
      await operation(fields);
    } catch (error) {
      message(error.message, true);
    } finally {
      busy = false;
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
  offerPasswordSave();
});

onSubmit(entry, async fields => {
  const result = await send("create_order", { ...session, ...fields, requestId });
  if (!result.order) throw new Error("未收到訂單摘要，請先核對試算表。");
  message("");
  showReceipt(result.order);
});

onSubmit(change, async ({ oldPassword, newPassword, confirmation }) => {
  if (newPassword !== confirmation) throw new Error("兩次輸入的新密碼不一致。");
  await send("change_password", { username: session.username, oldPassword, newPassword });
  session.password = newPassword;
  change.reset();
  message("密碼已更新。");
  offerPasswordSave();
});

onSubmit(add, async fields => {
  const result = await send("add_admin", { ...session, ...fields });
  add.reset();
  message("已新增管理員「" + result.newUsername + "」。");
});
