"use strict";

const STAGES = ["日本倉庫", "回台運送中", "台灣理貨中", "超商已寄出"];
const SAMPLE_ORDERS = [
  { month: "2026-12", status: "open", name: "吉伊卡哇 冬日圍巾吊飾", quantity: 2, amount: 960, deposit: 400, balance: 560, stage: 0, tracking: "" },
  { month: "2026-12", status: "open", name: "小八貓 刺繡束口袋", quantity: 1, amount: 380, deposit: 150, balance: 230, stage: 1, tracking: "" },
  { month: "2026-11", status: "open", name: "烏薩奇 迷你收納包", quantity: 1, amount: 520, deposit: 200, balance: 320, stage: 2, tracking: "" },
  { month: "2026-10", status: "closed", name: "吉伊卡哇 郵便局明信片組", quantity: 1, amount: 280, deposit: 100, balance: 180, stage: 3, tracking: "DEMO00123456" },
];
const form = document.querySelector("#lookup");
const buyerInput = form.elements.buyerId;
const codeInput = form.elements.verification;
const demoButton = document.querySelector("#demo");
const results = document.querySelector("#results");
const statusLine = document.querySelector("#announcement");
const filters = [...document.querySelectorAll("[data-filter]")];
const currency = new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", currencyDisplay: "code", maximumFractionDigits: 0 });
let activeFilter = "all";
let records = [];
let view = "idle";
let request;

document.querySelector("#verification").hidden = !ORDER_CONFIG.requireVerification;
codeInput.required = ORDER_CONFIG.requireVerification;
codeInput.disabled = !ORDER_CONFIG.requireVerification;
demoButton.hidden = Boolean(ORDER_CONFIG.apiUrl) || ORDER_CONFIG.requireVerification;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function validOrder(row) {
  return row && (row.month === "" || /^\d{4}-(0[1-9]|1[0-2])$/.test(row.month)) &&
    ["open", "closed"].includes(row.status) && typeof row.name === "string" &&
    (row.quantity === null || (Number.isInteger(row.quantity) && row.quantity > 0)) &&
    [row.amount, row.deposit, row.balance].every(n => n === null || (Number.isFinite(n) && n >= 0)) &&
    (row.stage === null || (Number.isInteger(row.stage) && row.stage >= 0 && row.stage < STAGES.length)) &&
    (row.tracking == null || typeof row.tracking === "string");
}

async function fetchOrders(buyerId, verification, signal) {
  if (!ORDER_CONFIG.apiUrl) {
    if (ORDER_CONFIG.requireVerification) throw new Error("請先設定驗證服務，再重新查詢。");
    return { buyerId, orders: buyerId === "小兔兔" ? SAMPLE_ORDERS : [] };
  }

  const body = new URLSearchParams({ buyerId });
  if (ORDER_CONFIG.requireVerification) body.set("verification", verification);
  const response = await fetch(ORDER_CONFIG.apiUrl, { method: "POST", body, signal, cache: "no-store" });
  if (!response.ok) throw new Error("查詢服務暫時無法使用，請稍後再試。");
  const data = await response.json();
  if (data?.error === "verification_failed") throw new Error("驗證未通過，請確認社團 ID 與驗證碼。");
  if (data?.error === "service_error") throw new Error("暫時無法讀取訂單，請聯絡代購管理員。");
  const displayId = typeof data?.buyerId === "string" ? data.buyerId.trim() : "";
  if (data?.ok !== true || displayId.toLowerCase() !== buyerId.toLowerCase() ||
      !Array.isArray(data.orders) || !data.orders.every(validOrder)) {
    throw new Error("查詢服務回傳的資料格式有誤，請聯絡代購管理員。");
  }
  return { buyerId: displayId, orders: data.orders };
}

function showMessage(title, detail) {
  const box = element("div", undefined, "empty");
  const icon = element("span", "✉", "envelope");
  icon.setAttribute("aria-hidden", "true");
  box.append(icon, element("h3", title), element("p", detail));
  results.replaceChildren(box);
}

async function copyTracking(button, tracking) {
  try {
    await navigator.clipboard.writeText(tracking);
    button.textContent = "已複製";
    statusLine.textContent = "已複製超商寄件編號。";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(button.previousElementSibling);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent = "請手動複製";
    statusLine.textContent = "已選取寄件編號，請使用裝置的複製功能。";
  }
}

function orderCard(row) {
  const card = element("article", undefined, "card");
  const head = element("div", undefined, "item-head");
  head.append(element("h4", row.name || "商品名稱待補"),
    element("span", row.quantity === null ? "數量待補" : "數量 × " + row.quantity, "qty"));
  const money = element("dl", undefined, "money");
  for (const [label, value] of [["商品金額", row.amount], ["訂金", row.deposit], ["二次金額", row.balance]]) {
    const pair = element("div");
    pair.append(element("dt", label), element("dd", value === null ? "待補" : currency.format(value)));
    money.append(pair);
  }
  const tracking = element("div", undefined, "tracking");
  tracking.append(element("span", "超商寄件編號"), element("code", row.tracking || "尚未提供"));
  if (row.tracking) {
    const button = element("button", "複製編號", "copy");
    button.type = "button";
    button.addEventListener("click", () => copyTracking(button, row.tracking));
    tracking.append(button);
  }
  card.append(head, money);
  if (row.stage === null) {
    card.append(element("p", "物流進度待補"));
  } else {
    const steps = element("ol", undefined, "steps");
    steps.setAttribute("aria-label", "物流進度：" + STAGES[row.stage]);
    STAGES.forEach((label, i) => {
      const step = element("li", label, i <= row.stage ? "done" : "");
      if (i === row.stage) step.setAttribute("aria-current", "step");
      steps.append(step);
    });
    card.append(steps);
  }
  card.append(tracking);
  return card;
}

function ordersForFilter(filter) {
  return filter === "all" ? records : records.filter(row => row.status === filter);
}

function updateFilters() {
  for (const button of filters) {
    const state = button.dataset.filter;
    button.setAttribute("aria-pressed", String(state === activeFilter));
    button.querySelector(".count").textContent = view === "ready" ? ordersForFilter(state).length : "";
  }
}

function renderOrders() {
  updateFilters();
  if (view !== "ready") return;
  const rows = ordersForFilter(activeFilter);
  const selectedButton = filters.find(button => button.dataset.filter === activeFilter);
  statusLine.textContent = selectedButton.textContent.trim() + " 筆。";
  if (!rows.length) {
    showMessage(records.length ? "此分頁沒有訂單" : "查無購買紀錄", records.length ? "可切換分頁查看其他紀錄。" : "請確認社團 ID 與登記時填寫的一致。");
    return;
  }
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.month)) groups.set(row.month, []);
    groups.get(row.month).push(row);
  }
  const fragment = document.createDocumentFragment();
  for (const month of [...groups.keys()].sort().reverse()) {
    const [year, monthNumber] = month.split("-");
    const section = element("section");
    const title = month ? year + " 年 " + Number(monthNumber) + " 月開團" : "開團月份待補";
    section.append(element("h3", title, "month"));
    for (const row of groups.get(month)) section.append(orderCard(row));
    fragment.append(section);
  }
  results.replaceChildren(fragment);
}

filters.forEach(button => button.addEventListener("click", () => {
  activeFilter = button.dataset.filter;
  renderOrders();
}));

buyerInput.addEventListener("input", () => buyerInput.setCustomValidity(""));
demoButton.addEventListener("click", () => {
  buyerInput.value = "小兔兔";
  buyerInput.setCustomValidity("");
  form.requestSubmit();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const buyerId = buyerInput.value.trim();
  if (!buyerId) {
    buyerInput.setCustomValidity("請輸入代購社團ID。");
    buyerInput.reportValidity();
    return;
  }
  request?.abort();
  const current = new AbortController();
  request = current;
  const timer = setTimeout(() => current.abort(), 30000);
  records = [];
  view = "loading";
  activeFilter = "all";
  document.querySelector("#owner").textContent = "";
  updateFilters();
  statusLine.textContent = "查詢中";
  showMessage("查詢中", "正在讀取你的購買紀錄。");
  try {
    const result = await fetchOrders(buyerId, codeInput.value, current.signal);
    if (request !== current) return;
    records = result.orders;
    view = "ready";
    document.querySelector("#owner").textContent = "社團 ID · " + result.buyerId;
    renderOrders();
  } catch (error) {
    if (request !== current) return;
    view = "error";
    const detail = error.name === "AbortError" ? "連線逾時，請重新查詢。" :
      error instanceof TypeError || error instanceof SyntaxError ? "無法讀取訂單，請稍後再試。" : error.message;
    showMessage("查詢失敗", detail);
    statusLine.textContent = detail;
  } finally {
    clearTimeout(timer);
  }
});
