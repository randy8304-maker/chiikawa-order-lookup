const DEFAULT_SPREADSHEET_ID = "13eC5jaR26uK9ABQut9Ffez-XXi-fQe2_DQggEDVLuG8";

const ORDER_COLUMNS = [
  "buyerId", "verify_code", "month", "status", "name", "quantity",
  "amount", "deposit", "balance", "stage", "tracking",
];

function doGet(e) {
  const params = (e && e.parameter) || {};
  return lookup_(params.id, params.code);
}

function doPost(e) {
  const params = (e && e.parameter) || {};
  if (params.action) return adminRequest_(params);
  return lookup_(params.buyerId, params.verification);
}

function spreadsheetId_(settings) {
  return (settings.SPREADSHEET_ID || "").trim() || DEFAULT_SPREADSHEET_ID;
}

function orderBook_(settings) {
  return SpreadsheetApp.openById(spreadsheetId_(settings));
}

function lookup_(id, code) {
  const queryId = String(id ?? "");
  const lookupKey = queryId.trim().toLowerCase();
  if (!lookupKey) return error_("missing_id", "請提供匿名社團 ID。");

  try {
    const settings = PropertiesService.getScriptProperties().getProperties();
    const mode = settings.REQUIRE_VERIFICATION;
    if (mode !== undefined && mode !== "true" && mode !== "false") {
      throw new Error("REQUIRE_VERIFICATION 設定錯誤");
    }
    const verify = mode === "true";
    const denied = () => error_("verification_failed", "社團 ID 或驗證碼不符。");
    const verification = String(code ?? "");
    if (verify && !verification.trim()) return denied();

    const book = orderBook_(settings);
    const sheet = book.getSheetByName("orders");
    if (!sheet) throw new Error("缺少 orders 工作表");
    const [header, ...rows] = sheet.getDataRange().getValues();
    const names = header.map(value => String(value).trim());
    const col = {};
    for (const key of ORDER_COLUMNS) {
      const index = names.indexOf(key);
      const unique = index >= 0 && index === names.lastIndexOf(key);
      if (!unique && (key === "buyerId" || (verify && key === "verify_code"))) {
        throw new Error("買家或驗證欄位缺漏或重複");
      }
      col[key] = unique ? index : -1;
    }

    const matches = rows.filter(row => cellText_(row[col.buyerId]).trim().toLowerCase() === lookupKey);
    // 驗證整組訂單後才回傳；漏填或不一致的驗證碼也會拒絕查詢。
    if (verify && (!matches.length || !matches.every(row => cellText_(row[col.verify_code]) === verification))) {
      return denied();
    }

    const orders = matches.map(row => {
      const quantity = number_(row[col.quantity]);
      const stage = number_(row[col.stage]);
      return {
        month: normalizeMonth_(row[col.month]),
        // 只有明確結案的品項才歸入歷史分頁。
        status: cellText_(row[col.status]).trim().toLowerCase() === "closed" ? "closed" : "open",
        name: cellText_(row[col.name]).trim(),
        quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : null,
        amount: number_(row[col.amount]),
        deposit: number_(row[col.deposit]),
        balance: number_(row[col.balance]),
        stage: Number.isInteger(stage) && stage <= 3 ? stage : null,
        tracking: cellText_(row[col.tracking]).trim(),
      };
    });
    const buyerId = matches.length ? cellText_(matches[0][col.buyerId]).trim() : queryId;
    return json_({ status: "success", ok: true, buyerId, orders });
  } catch (err) {
    return error_("service_error", "無法讀取訂單，請聯絡代購管理員檢查試算表與指令碼設定。");
  }
}

function cellText_(value) {
  if (value instanceof Date || Object.prototype.toString.call(value) === "[object Date]") {
    if (!Number.isFinite(value.getTime())) return "";
    try {
      return Utilities.formatDate(value, "Asia/Taipei", "yyyy-MM");
    } catch {
      return "";
    }
  }
  return String(value ?? "");
}

function normalizeMonth_(value) {
  let month;
  if (Number.isFinite(value)) {
    // Sheets 序號以 1899-12-30 為第 0 天，小數是當天的時間。以 UTC 計算日曆月份。
    const day = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    if (!Number.isFinite(day.getTime())) return "";
    month = day.toISOString().slice(0, 7);
  } else {
    month = cellText_(value).trim();
  }
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : "";
}

function number_(value) {
  if (typeof value === "string") {
    value = value.trim();
    if (!value) return null;
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(value)) value = value.replace(/,/g, "");
    value = Number(value);
  }
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function error_(error, message) {
  return json_({ status: "error", ok: false, error, message, orders: [] });
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

const ADMIN_COLUMNS = ["username", "password_hash", "salt", "role", "created_at", "updated_at"];

function digest_(text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
}

function adminRow_(username, password, createdAt) {
  const now = new Date();
  const salt = Utilities.getUuid();
  return [username, digest_(salt + ":" + password), salt, "admin", createdAt || now, now];
}

// 僅在持有指令碼鎖時初始化。可在首次啟用前以指令碼屬性指定私人初始密碼。
function initializeAdmins_(sheet, settings, lastRow) {
  if (lastRow === 0) {
    sheet.getRange(2, 1, 2, 3).setNumberFormat("@");
    sheet.getRange(1, 1, 3, ADMIN_COLUMNS.length).setValues([
      ADMIN_COLUMNS,
      adminRow_("kiki", settings.INITIAL_KIKI_PASSWORD || "0000"),
      adminRow_("Harrison", settings.INITIAL_HARRISON_PASSWORD || "0000"),
    ]);
    SpreadsheetApp.flush();
  }
  const header = sheet.getRange(1, 1, 1, 6).getValues()[0];
  return ADMIN_COLUMNS.every((name, index) => header[index] === name);
}

function adminRequest_(params) {
  const lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return error_("busy", "系統忙碌中，請稍後再試。");
    return handleAdmin_(params);
  } catch (err) {
    return error_("service_error", "管理服務暫時無法使用，請檢查試算表與部署設定。");
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function validAvatar_(value) {
  if (typeof value !== "string" || value.length > 32000) return false;
  return ["chiikawa", "hachiware", "usagi", "momonga", "kurimanju", "rakko"].includes(value) ||
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);
}

// 保留 A:F 登入快取，僅在登入或儲存頭像時存取自己的 G 欄。
function adminAvatar_(sheet, row, params, success, cache, avatarKey) {
  const saving = params.action === "save_avatar";
  if (saving && !validAvatar_(params.avatar)) {
    return error_("invalid_avatar", "請選擇預設頭像或重新上傳圖片。");
  }
  if (sheet.getLastColumn() < 7) {
    if (sheet.getMaxColumns() < 7) sheet.insertColumnAfter(6);
    sheet.getRange(1, 7, 1, 1).setValues([["avatar"]]);
    SpreadsheetApp.flush();
  } else if (sheet.getRange(1, 7, 1, 1).getValues()[0][0] !== "avatar") {
    return saving ? error_("avatar_column", "admins 的 G 欄已被其他資料使用。") :
      json_({ ...success, avatarSync: false });
  }
  let avatar;
  if (saving) {
    avatar = params.avatar;
    cache.removeAll([avatarKey]);
    sheet.getRange(row, 6, 1, 2).setValues([[new Date(), avatar]]);
    SpreadsheetApp.flush();
  } else {
    const value = sheet.getRange(row, 7, 1, 1).getValues()[0][0];
    avatar = validAvatar_(value) ? value : "";
  }
  cache.put(avatarKey, JSON.stringify(avatar), 300);
  return json_({ ...success, avatar });
}

function handleAdmin_(params) {
  const { action } = params;
  if (!["admin_login", "create_order", "query_orders", "get_buyer_suggestions", "change_password", "add_admin", "save_avatar"].includes(action)) {
    return error_("unknown_action", "不支援的操作。");
  }
  const key = String(params.username ?? "").trim().toLowerCase();
  const password = action === "change_password" ? params.oldPassword : params.password;
  const denied = () => error_("invalid_credentials", "管理員帳號或密碼有誤。");
  if (!key || !password) return denied();

  const settings = PropertiesService.getScriptProperties().getProperties();
  const cache = CacheService.getScriptCache();
  const listKey = "admins:v1:" + spreadsheetId_(settings);
  const readyKey = listKey + ":ready";
  // 修改帳號時直接讀取最新列序與建立時間，避免用快取的列號覆寫其他帳號。
  const editing = action === "change_password" || action === "add_admin" || action === "save_avatar";
  const avatarKey = listKey + ":avatar:" + digest_(key);
  const cachedAvatar = action === "admin_login" ? cache.get(avatarKey) : null;
  // 頭像快取失效時重新核對帳號所在列，避免試算表排序後讀到別人的頭像。
  const cached = !editing && (action !== "admin_login" || cachedAvatar) && cache.get(listKey);
  let book, sheet, admins;
  if (cached) {
    admins = JSON.parse(cached);
  } else {
    book = orderBook_(settings);
    sheet = book.getSheetByName("admins") || book.insertSheet("admins");
    let lastRow = sheet.getLastRow();
    if (!lastRow || editing || !cache.get(readyKey)) {
      if (!initializeAdmins_(sheet, settings, lastRow)) {
        return error_("admin_schema", "請檢查 admins 的欄位順序。");
      }
      if (!lastRow) lastRow = sheet.getLastRow();
      cache.put(readyKey, "1", 21600);
    }
    admins = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 6).getValues() : [];
    if (!editing) {
      const data = JSON.stringify(admins.map(row => row.slice(0, 4)));
      if (data.length < 24000) cache.put(listKey, data, 300);
    }
  }
  const usernames = admins.map(row => String(row[0]).trim().toLowerCase());
  const index = usernames.indexOf(key);
  if (index < 0 || index !== usernames.lastIndexOf(key)) return denied();
  const [username, hash, salt, role, createdAt] = admins[index];
  if (role !== "admin" || !salt || digest_(salt + ":" + password) !== hash) return denied();

  const success = { ok: true, status: "success", username: String(username), role };
  if (action === "admin_login") success.supportsBatchName = true;
  if (action === "admin_login" || action === "save_avatar") {
    if (cached) return json_({ ...success, avatar: JSON.parse(cachedAvatar) });
    return adminAvatar_(sheet, index + 2, params, success, cache, avatarKey);
  }
  if (action === "create_order") return createOrder_(book || orderBook_(settings), params, success);
  if (action === "query_orders") return queryOrders_(book || orderBook_(settings), params, success);
  if (action === "get_buyer_suggestions") return getBuyerSuggestions_(book || orderBook_(settings), success);

  if (action === "change_password") {
    const newPassword = String(params.newPassword ?? "");
    if (!newPassword.trim() || newPassword === password) {
      return error_("invalid_password", "請輸入與目前密碼不同的新密碼。");
    }
    const updated = adminRow_(username, newPassword, createdAt);
    cache.removeAll([listKey, readyKey, avatarKey]);
    sheet.getRange(index + 2, 2, 1, 5).setValues([updated.slice(1)]);
    SpreadsheetApp.flush();
    return json_(success);
  }

  const newUsername = String(params.newUsername ?? "").trim();
  if (!newUsername || newUsername.startsWith("=")) {
    return error_("invalid_username", "請輸入有效的新管理員帳號。");
  }
  if (usernames.includes(newUsername.toLowerCase())) {
    return error_("duplicate_username", "這個管理員帳號已存在。");
  }
  const initialPassword = params.initialPassword || params.newPassword || "0000";
  if (!initialPassword.trim()) return error_("invalid_password", "密碼不能只有空白。");
  const nextRow = admins.length + 2;
  cache.removeAll([listKey, readyKey, avatarKey]);
  sheet.getRange(nextRow, 1, 1, 3).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, ADMIN_COLUMNS.length).setValues([adminRow_(newUsername, initialPassword)]);
  SpreadsheetApp.flush();
  return json_({ ...success, newUsername });
}

// 訂單沒有建立時間，依最後出現的列由新到舊回傳，保留首次登記的大小寫。
function getBuyerSuggestions_(book, success) {
  const sheet = book.getSheetByName("orders");
  if (!sheet) return error_("orders_missing", "找不到 orders 工作表。");
  const rows = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 1), 1).getValues();
  if (String(rows[0][0]).trim() !== "buyerId") {
    return error_("order_schema", "請確認 orders 的 A 欄是 buyerId。");
  }
  const buyers = new Map();
  for (let i = 1; i < rows.length; i++) {
    const buyerId = cellText_(rows[i][0]).trim();
    if (!buyerId) continue;
    const key = buyerId.toLowerCase();
    const buyer = buyers.get(key) || { buyerId, count: 0 };
    buyer.count++;
    buyers.delete(key);
    buyers.set(key, buyer);
  }
  return json_({ ...success, buyers: Array.from(buyers.values()).reverse() });
}

function orderCents_(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const text = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function orderItem_(item) {
  if (!item || typeof item.name !== "string") return null;
  const name = item.name.trim();
  const quantity = item.quantity ?? 1;
  const amount = orderCents_(item.amount ?? 0);
  const deposit = orderCents_(item.deposit ?? 0);
  if (!name || name.startsWith("=") || !["string", "number"].includes(typeof quantity) ||
      !Number.isSafeInteger(Number(quantity)) || Number(quantity) < 1 ||
      amount === null || deposit === null || deposit > amount) return null;
  return { name, quantity: Number(quantity), amount: amount / 100, deposit: deposit / 100,
    balance: (amount - deposit) / 100 };
}

// 舊訂單只有 A:K。擴充欄位按表頭辨識，避免把其他用途的 L 欄當作批次。
function batchColumn_(header) {
  let column = 0;
  for (let i = 0; i < header.length; i++) {
    if (!["batchName", "開團名稱／批次", "開團名稱/批次"].includes(String(header[i]).trim())) continue;
    if (column) return -1;
    column = i + 1;
  }
  return column;
}

function createOrder_(book, params, success) {
  const month = String(params.month ?? "").trim();
  const batchName = String(params.batchName ?? "").trim();
  if (batchName.startsWith("=")) return error_("invalid_batch", "開團名稱不可用等號開頭。");
  const invalid = () => error_("invalid_order", "請檢查社團 ID、商品、月份、數量與金額，訂金不可超過總金額。");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return invalid();

  let ids, products;
  try {
    ids = params.buyerIds === undefined ? [params.buyerId] : JSON.parse(params.buyerIds);
    products = params.items === undefined ? [params] : JSON.parse(params.items);
  } catch {
    return invalid();
  }
  if (!Array.isArray(ids) || !Array.isArray(products) || !products.length) return invalid();
  const buyers = new Map();
  for (const raw of ids) {
    if (typeof raw !== "string" && typeof raw !== "number") return invalid();
    const id = String(raw).trim();
    if (id.startsWith("=")) return invalid();
    if (id && !buyers.has(id.toLowerCase())) buyers.set(id.toLowerCase(), id);
  }
  const buyerIds = Array.from(buyers.values());
  const items = products.map(orderItem_);
  if (!buyerIds.length || items.includes(null)) return invalid();

  const sheet = book.getSheetByName("orders");
  if (!sheet) return error_("orders_missing", "找不到 orders 工作表。");
  const lastColumn = sheet.getLastColumn();
  const header = sheet.getRange(1, 1, 1, Math.max(lastColumn, ORDER_COLUMNS.length)).getValues()[0];
  if (!ORDER_COLUMNS.every((key, index) => String(header[index]).trim() === key)) {
    return error_("order_schema", "請先確認 orders 前 11 欄與訂單範本順序一致。");
  }

  let batchColumn = batchColumn_(header);
  if (batchColumn < 0) return error_("order_schema", "請確認 orders 只有一個批次欄位。");
  const rows = [];
  for (const id of buyerIds) {
    for (const item of items) {
      rows.push([id, "", month, "open", item.name, item.quantity, item.amount, item.deposit, item.balance, 0, ""]);
    }
  }
  const summary = { month, buyerIds, items };
  if (batchName) summary.batchName = batchName;
  // 回應遺失時，同一表單重試沿用原請求編號。下一筆即使內容相同也使用新編號。
  const cache = CacheService.getScriptCache();
  const payload = rows.length === 1 && !batchName ? rows[0] : summary;
  const receipt = params.requestId && digest_(JSON.stringify([success.username, params.requestId, payload]));
  if (!receipt || !cache.get(receipt)) {
    if (!batchColumn) {
      batchColumn = lastColumn + 1;
      if (batchColumn > sheet.getMaxColumns()) sheet.insertColumnAfter(lastColumn);
      sheet.getRange(1, batchColumn, 1, 1).setValues([["batchName"]]);
    }
    const startRow = sheet.getLastRow() + 1;
    const maxRows = sheet.getMaxRows();
    const extraRows = startRow + rows.length - 1 - maxRows;
    if (extraRows > 0) sheet.insertRowsAfter(maxRows, extraRows);
    sheet.getRange(startRow, 1, rows.length, 1).setNumberFormat("@");
    sheet.getRange(startRow, 3, rows.length, 1).setNumberFormat("@");
    sheet.getRange(startRow, 5, rows.length, 1).setNumberFormat("@");
    if (batchName) {
      sheet.getRange(startRow, batchColumn, rows.length, 1).setNumberFormat("@");
      // 僅寫入最後一筆資料下方的全新列，保留既有欄位與列。
      for (const row of rows) {
        while (row.length < batchColumn - 1) row.push("");
        row.push(batchName);
      }
    }
    sheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);
    SpreadsheetApp.flush();
    if (receipt) cache.put(receipt, "saved", 21600);
  }
  const result = { ...success, createdCount: rows.length, summary };
  if (rows.length === 1) result.order = { buyerId: buyerIds[0], month, batchName, ...items[0] };
  return json_(result);
}

function queryOrders_(book, params, success) {
  const byBuyer = params.mode === "buyer";
  const buyerKey = String(params.buyerId ?? "").trim().toLowerCase();
  const month = String(params.month ?? "").trim();
  const keyword = String(params.batchName ?? "").trim().toLowerCase();
  if (byBuyer ? !buyerKey : params.mode !== "batch" || (!month && !keyword) ||
      (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) {
    return error_("invalid_filter", "請輸入買家社團 ID，或指定開團月份或批次名稱。");
  }

  const sheet = book.getSheetByName("orders");
  if (!sheet) return error_("orders_missing", "找不到 orders 工作表。");
  const [header, ...rows] = sheet.getDataRange().getValues();
  const columns = header.map(value => String(value).trim());
  const batchColumn = batchColumn_(columns);
  const col = {};
  // 僅允許管理報表所需的欄位。驗證碼、物流編號和自訂備註皆不傳回。
  for (const field of ["buyerId", "month", "status", "name", "quantity", "amount", "deposit", "balance"]) {
    const index = columns.indexOf(field);
    if (index < 0 || index !== columns.lastIndexOf(field) || batchColumn < 0) {
      return error_("order_schema", "請檢查 orders 工作表的欄位名稱是否缺漏或重複。");
    }
    col[field] = index;
  }
  const orders = [];
  for (const row of rows) {
    const id = cellText_(row[col.buyerId]).trim();
    if (!id || (byBuyer && id.toLowerCase() !== buyerKey)) continue;
    const orderMonth = normalizeMonth_(row[col.month]);
    const batchName = batchColumn ? cellText_(row[batchColumn - 1]).trim() : "";
    if (!byBuyer && ((month && orderMonth !== month) ||
        (keyword && !batchName.toLowerCase().includes(keyword)))) continue;
    const quantity = number_(row[col.quantity]);
    orders.push({
      buyerId: id, month: orderMonth, batchName,
      status: cellText_(row[col.status]).trim().toLowerCase() === "closed" ? "closed" : "open",
      name: cellText_(row[col.name]).trim(),
      quantity: Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null,
      amount: number_(row[col.amount]), deposit: number_(row[col.deposit]), balance: number_(row[col.balance]),
    });
  }
  const summary = {
    count: orders.length, ...orderTotals_(orders),
    incomplete: orders.some(o => [o.quantity, o.amount, o.deposit, o.balance].includes(null)),
  };
  if (byBuyer) {
    summary.outstanding = orderTotals_(orders.filter(o => o.status !== "closed")).balance;
    const buyerId = orders.length ? orders[0].buyerId : params.buyerId.trim();
    orders.sort((a, b) => b.month.localeCompare(a.month));
    return json_({ ...success, buyerId, summary, orders });
  }

  const products = new Map();
  const buyers = new Map();
  const batches = new Set();
  for (const order of orders) {
    const key = order.buyerId.toLowerCase();
    if (!buyers.has(key)) buyers.set(key, []);
    buyers.get(key).push(order);
    if (!products.has(order.name)) products.set(order.name, []);
    products.get(order.name).push(order);
    batches.add([order.month, order.batchName || "未命名批次"].filter(Boolean).join(" · "));
  }
  summary.buyerCount = buyers.size;
  summary.quantity = orders.reduce((sum, o) => sum + (o.quantity || 0), 0);
  return json_({
    ...success, summary, batches: Array.from(batches),
    products: Array.from(products, ([name, lines]) => ({
      name, quantity: lines.reduce((sum, o) => sum + (o.quantity || 0), 0),
      amount: orderTotals_(lines).amount,
    })),
    buyers: Array.from(buyers.values(), lines => ({
      buyerId: lines[0].buyerId, ...orderTotals_(lines),
      items: lines.map(({ name, quantity }) => ({ name, quantity })),
    })),
  });
}

function orderTotals_(orders) {
  // 以分加總，避免小數金額累計誤差。
  const total = field => orders.reduce((sum, row) => sum + Math.round((row[field] || 0) * 100), 0) / 100;
  return { amount: total("amount"), deposit: total("deposit"), balance: total("balance") };
}
