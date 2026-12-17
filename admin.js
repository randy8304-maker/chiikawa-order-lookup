"use strict";

const login = document.querySelector("#login");
const entry = document.querySelector("#create-order");
const change = document.querySelector("#change-password");
const add = document.querySelector("#add-admin");
const avatarForm = document.querySelector("#avatar-form");
const saveAvatar = document.querySelector("#save-avatar");
const avatarFile = document.querySelector("#avatar-file");
const presets = document.querySelector("#presets");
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
const passwordKey = "genki.admin.password";
const currency = new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD" });
let session = null;
let busy = false;
let requestId;

function message(text, error = false, form) {
  const target = form?.querySelector(".notice") || feedback;
  target.textContent = text;
  target.classList.toggle("error", error);
}

function avatarSource(value) {
  if (Object.hasOwn(avatarNames, value)) return "./assets/avatars/" + value + ".svg";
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
  let value = data?.avatar;
  if (avatarSource(value)) {
    storeAvatar(value);
  } else if (session) {
    try { value = localStorage.getItem(avatarKey()); } catch { /* 仍可使用雲端頭像 */ }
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

function saveLogin() {
  try {
    // 先移除上一組密碼，避免切換帳號時配對到舊密碼。
    localStorage.removeItem(passwordKey);
    if (remember.checked) localStorage.setItem(rememberedKey, session.username);
    else localStorage.removeItem(rememberedKey);
    if (remember.checked && rememberPassword.checked) localStorage.setItem(passwordKey, session.password);
  } catch {
    message("此瀏覽器無法儲存登入偏好，請確認儲存權限。");
  }
}

let autofilledFor = "";
try {
  login.elements.username.value = localStorage.getItem(rememberedKey) || "";
  remember.checked = Boolean(login.elements.username.value);
  if (remember.checked) {
    login.elements.password.value = localStorage.getItem(passwordKey) || "";
    rememberPassword.checked = Boolean(login.elements.password.value);
    if (rememberPassword.checked) autofilledFor = login.elements.username.value.toLowerCase();
  }
} catch {
  remember.disabled = true;
  rememberPassword.disabled = true;
}

function forgetPassword() {
  rememberPassword.checked = false;
  if (autofilledFor) login.elements.password.value = "";
  autofilledFor = "";
  try {
    localStorage.removeItem(passwordKey);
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
    login.elements.password.value = "";
    autofilledFor = "";
    rememberPassword.checked = false;
  }
});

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
  loadAvatar(null);
  document.querySelectorAll(".notice").forEach(node => { node.textContent = ""; });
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
    if (!response.ok && action === "save_avatar") {
      data = { ok: false, message: "頭像服務回應 HTTP " + response.status + "，請確認 Apps Script 部署設定。" };
    } else {
      if (!response.ok) throw new Error();
      data = await response.json();
    }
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

function onSubmit(form, operation, button) {
  const target = button || form;
  target.addEventListener(button ? "click" : "submit", async event => {
    event.preventDefault();
    if (busy) return;
    const fields = button ? {} : Object.fromEntries(new FormData(form));
    const controls = document.querySelectorAll("button:enabled, input:enabled, textarea:enabled");
    const submit = button || form.querySelector("[type=submit]");
    const label = submit.textContent;
    submit.textContent = form === entry ? "訂單寫入中…" : "處理中…";
    busy = true;
    controls.forEach(control => { control.disabled = true; });
    message("處理中…", false, form);
    try {
      await operation(fields);
    } catch (error) {
      message(error.message, true, form);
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
  autofilledFor = "";
  login.elements.username.value = data.username;
  login.elements.password.value = "";
  resetOrder(false);
  displaySession();
  saveLogin();
  loadAvatar(data);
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
  message("密碼已更新。", false, change);
  try {
    if (rememberPassword.checked && localStorage.getItem(rememberedKey) === session.username &&
        localStorage.getItem(passwordKey) === oldPassword) {
      localStorage.setItem(passwordKey, newPassword);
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
