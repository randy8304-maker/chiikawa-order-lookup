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

    const matches = rows.filter(row => !cancelled_(row[col.status]) &&
      cellText_(row[col.buyerId]).trim().toLowerCase() === lookupKey);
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

// 部署者可在編輯器執行此函式完成寄信授權，不會寄出測試信。
function authorizeRecoveryMail() {
  return MailApp.getRemainingDailyQuota();
}

function validEmail_(email) {
  if (!email || email.length > 254 || email.includes("..")) return false;
  const [local, domain, extra] = email.split("@");
  return extra === undefined && !!domain && local.length <= 64 &&
    /^[a-z0-9_+%-][a-z0-9._+%-]*$/i.test(local) && !local.endsWith(".") &&
    domain.includes(".") && domain.split(".").every(part =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

// A:F 為帳號資料，G 保留給頭像。既有自訂欄位（含無表頭的資料）不移動。
function emailColumn_(sheet, create) {
  const last = sheet.getLastColumn();
  const header = sheet.getRange(1, 1, 1, last).getValues()[0].map(v => String(v).trim().toLowerCase());
  const index = header.indexOf("email");
  if (index >= 0) return index >= 6 && index === header.lastIndexOf("email") ? index + 1 : 0;
  if (!create) return 0;
  const column = Math.max(8, last + 1);
  const max = sheet.getMaxColumns();
  if (column > max) sheet.insertColumnsAfter(max, column - max);
  if (last < 7) sheet.getRange(1, 7, 1, 1).setValues([["avatar"]]);
  sheet.getRange(1, column, 1, 1).setValues([["email"]]);
  SpreadsheetApp.flush();
  return column;
}

function accountEmail_(sheet, row, params, success, cache, resetKey) {
  const saving = params.action === "save_email";
  let email = String(params.email ?? "").trim();
  if (saving && !validEmail_(email)) return error_("invalid_email", "請輸入有效的電子郵件地址。");
  const column = emailColumn_(sheet, true);
  if (!column) return error_("email_schema", "請確認 admins 只有一個 email 欄位。");
  const cell = sheet.getRange(row, column, 1, 1);
  if (saving) {
    cache.removeAll([resetKey]);
    cell.setNumberFormat("@").setValues([[email]]);
    sheet.getRange(row, 6, 1, 1).setValues([[new Date()]]);
    SpreadsheetApp.flush();
  } else {
    email = String(cell.getValues()[0][0] ?? "").trim();
    if (!validEmail_(email)) email = "";
  }
  return json_({ ...success, email });
}

// 兩種改密碼流程都保留建立時間、頭像與信箱，並撤銷舊憑證與驗證碼。
function replacePassword_(sheet, row, admin, password, cache, listKey, avatarKey) {
  const updated = adminRow_(admin[0], password, admin[4]);
  cache.removeAll([listKey, listKey + ":ready", avatarKey, avatarKey + ":reset"]);
  sheet.getRange(row, 2, 1, 5).setValues([updated.slice(1)]);
  SpreadsheetApp.flush();
}

function passwordRecovery_(params, settings, cache, listKey, avatarKey, key) {
  const request = params.action === "request_password_reset";
  const success = () => json_({ ok: true, status: "success" });
  const reject = () => error_("invalid_reset", "驗證碼錯誤或已失效，請確認帳號或重新申請。");
  const resetKey = avatarKey + ":reset";
  const now = Date.now();
  const state = JSON.parse(cache.get(resetKey) || "null");
  if (!request && (!state || now >= state.expiresAt)) {
    if (state) cache.removeAll([resetKey]);
    return reject();
  }
  // 公開端點不建立帳號、分頁或表頭，收件者僅取自試算表。
  const sheet = orderBook_(settings).getSheetByName("admins");
  const count = sheet ? sheet.getLastRow() - 1 : 0;
  if (!key || count < 1) return request ? success() : reject();
  const column = emailColumn_(sheet, false);
  const header = sheet.getRange(1, 1, 1, 6).getValues()[0];
  if (!column || !ADMIN_COLUMNS.every((v, i) => header[i] === v)) return request ? success() : reject();
  const admins = sheet.getRange(2, 1, count, 6).getValues();
  const emails = sheet.getRange(2, column, count, 1).getValues();
  const names = admins.map(row => String(row[0]).trim().toLowerCase());
  const index = names.indexOf(key);
  const admin = admins[index];
  const email = String(emails[index]?.[0] ?? "").trim();
  if (!admin || index !== names.lastIndexOf(key) || admin[3] !== "admin" || !admin[1] || !admin[2] ||
      !validEmail_(email)) return request ? success() : reject();

  const proof = code => digest_(JSON.stringify([key, email, admin[1], admin[2], code]));
  if (request) {
    const rateKey = resetKey + ":sent";
    const sent = JSON.parse(cache.get(rateKey) || "[]").filter(at => now - at < 3600000);
    if (sent.length >= 5 || (sent.length && now - sent[sent.length - 1] < 60000)) return success();
    cache.put(rateKey, JSON.stringify([...sent, now]), 3600);
    const random = digest_(Utilities.getUuid() + Utilities.getUuid());
    const number = parseInt(random.slice(0, 12), 16) % 1000000;
    let code = String(number).padStart(6, "0");
    if (state && state.proof === proof(code)) code = String((number + 1) % 1000000).padStart(6, "0");
    try {
      MailApp.sendEmail(email, "Genki 登單系統｜重設密碼驗證碼",
        "你的驗證碼為 " + code + "，15 分鐘內有效，請勿轉交他人。\n若非本人申請，請忽略這封信。");
      cache.put(resetKey, JSON.stringify({ proof: proof(code), expiresAt: now + 900000, attempts: 5 }), 900);
    } catch {
      console.error("密碼復原信寄送或驗證碼儲存失敗，請檢查 MailApp 授權和配額。");
    }
    return success();
  }
  const code = String(params.code ?? "").trim();
  if (!/^\d{6}$/.test(code) || proof(code) !== state.proof) {
    if (--state.attempts <= 0) cache.removeAll([resetKey]);
    else cache.put(resetKey, JSON.stringify(state), Math.ceil((state.expiresAt - now) / 1000));
    return reject();
  }
  const password = String(params.newPassword ?? "");
  if (!password.trim() || digest_(admin[2] + ":" + password) === admin[1]) {
    return error_("invalid_password", "請輸入與目前密碼不同的新密碼。");
  }
  replacePassword_(sheet, index + 2, admin, password, cache, listKey, avatarKey);
  return success();
}

function handleAdmin_(params) {
  const { action } = params;
  const recovery = action === "request_password_reset" || action === "confirm_password_reset";
  const emailAction = action === "get_email" || action === "save_email";
  const manage = ["update_order", "cancel_order", "get_order_history"].includes(action);
  if (!recovery && !emailAction && !manage && !["admin_login", "create_order", "query_orders", "get_buyer_suggestions", "change_password", "add_admin", "save_avatar"].includes(action)) {
    return error_("unknown_action", "不支援的操作。");
  }
  const key = String(params.username ?? "").trim().toLowerCase();
  const password = action === "change_password" ? params.oldPassword : params.password;
  const denied = () => error_("invalid_credentials", "管理員帳號或密碼有誤。");
  if (!recovery && (!key || !password)) return denied();

  const settings = PropertiesService.getScriptProperties().getProperties();
  const cache = CacheService.getScriptCache();
  const listKey = "admins:v1:" + spreadsheetId_(settings);
  const readyKey = listKey + ":ready";
  // 修改帳號時直接讀取最新列序與建立時間，避免用快取的列號覆寫其他帳號。
  const editing = emailAction || action === "change_password" || action === "add_admin" || action === "save_avatar";
  const avatarKey = listKey + ":avatar:" + digest_(key);
  if (recovery) return passwordRecovery_(params, settings, cache, listKey, avatarKey, key);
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
  const [username, hash, salt, role] = admins[index];
  if (role !== "admin" || !salt || digest_(salt + ":" + password) !== hash) return denied();

  const success = { ok: true, status: "success", username: String(username), role };
  if (emailAction) return accountEmail_(sheet, index + 2, params, success, cache, avatarKey + ":reset");
  if (action === "admin_login") success.supportsBatchName = true;
  if (action === "admin_login" || action === "save_avatar") {
    if (cached) return json_({ ...success, avatar: JSON.parse(cachedAvatar) });
    return adminAvatar_(sheet, index + 2, params, success, cache, avatarKey);
  }
  if (action === "create_order") return createOrder_(book || orderBook_(settings), params, success);
  if (action === "query_orders") return queryOrders_(book || orderBook_(settings), params, success);
  if (manage) return manageOrder_(book || orderBook_(settings), params, success);
  if (action === "get_buyer_suggestions") return getBuyerSuggestions_(book || orderBook_(settings), success, params);

  if (action === "change_password") {
    const newPassword = String(params.newPassword ?? "");
    if (!newPassword.trim() || newPassword === password) {
      return error_("invalid_password", "請輸入與目前密碼不同的新密碼。");
    }
    replacePassword_(sheet, index + 2, admins[index], newPassword, cache, listKey, avatarKey);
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

// 舊訂單沒有建立時間，依最後出現的列由新到舊回傳，保留首次登記的大小寫。
function getBuyerSuggestions_(book, success, params) {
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
  const result = { ...success, buyers: Array.from(buyers.values()).reverse() };
  if (params.includeBatches === "true") {
    const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(v => String(v).trim());
    const batch = batchColumn_(header);
    const monthColumn = header.indexOf("month") + 1;
    const recent = new Map();
    if (batch > 0 && monthColumn && rows.length > 1) {
      const names = sheet.getRange(2, batch, rows.length - 1, 1).getValues();
      const months = sheet.getRange(2, monthColumn, rows.length - 1, 1).getValues();
      for (let i = names.length - 1; i >= 0; i--) {
        const batchName = cellText_(names[i][0]).trim();
        const month = normalizeMonth_(months[i][0]);
        if (!month || !batchName || !cellText_(rows[i + 1][0]).trim()) continue;
        const key = month + ":" + batchName.toLowerCase();
        if (!recent.has(key)) recent.set(key, { month, batchName });
      }
    }
    result.batches = Array.from(recent.values());
  }
  return json_(result);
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

const ORDER_META = ["orderId", "createdAt", "createdBy", "updatedAt", "updatedBy", "adminNote"];
const LOG_COLUMNS = ["at", "operator", "action", "orderId", "before", "after", "result"];

function cancelled_(status) {
  return ["cancelled", "canceled"].includes(cellText_(status).trim().toLowerCase());
}

// 僅由已驗證、持有指令碼鎖的管理操作呼叫。自訂欄位維持原位，既有編號不重寫。
function prepareOrders_(sheet, header, rows) {
  const columns = header.map(value => String(value).trim());
  const lastColumn = sheet.getLastColumn();
  while (columns.length < lastColumn) columns.push("");
  const batch = batchColumn_(columns);
  if (batch < 0) return null;
  const col = {};
  for (const field of [...ORDER_COLUMNS, ...ORDER_META]) {
    col[field] = columns.indexOf(field);
    if (col[field] !== columns.lastIndexOf(field) || (col[field] < 0 && ORDER_COLUMNS.includes(field))) return null;
  }
  const missing = batch ? [] : ["batchName"];
  col.batchName = batch ? batch - 1 : columns.length;
  for (const field of ORDER_META) {
    if (col[field] < 0) {
      col[field] = columns.length + missing.length;
      missing.push(field);
    }
  }
  if (missing.length) {
    const extra = columns.length + missing.length - sheet.getMaxColumns();
    if (extra > 0) sheet.insertColumnsAfter(sheet.getMaxColumns(), extra);
    sheet.getRange(1, columns.length + 1, 1, missing.length).setValues([missing]);
  }
  const length = sheet.getLastRow() - 1;
  if (!length) return col;
  const values = index => rows ? rows.map(row => row[index]) :
    sheet.getRange(2, index + 1, length, 1).getValues().map(row => row[0]);
  const ids = values(col.orderId).map(v => cellText_(v).trim());
  const existing = ids.filter(Boolean);
  if (new Set(existing).size !== existing.length) return null;
  if (!ids.includes("")) return col;
  const buyers = values(col.buyerId);
  for (let i = 0; i < length;) {
    if (ids[i] || !cellText_(buyers[i]).trim()) { i++; continue; }
    const start = i;
    const block = [];
    while (i < length && !ids[i] && cellText_(buyers[i]).trim()) {
      const id = Utilities.getUuid();
      if (rows) rows[i][col.orderId] = id;
      block.push([id]);
      i++;
    }
    sheet.getRange(start + 2, col.orderId + 1, block.length, 1).setValues(block);
  }
  return col;
}

function layoutError_() {
  return error_("order_schema", "請檢查 orders 的欄位名稱與訂單編號是否缺漏或重複。");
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
    const col = prepareOrders_(sheet, header);
    if (!col) return layoutError_();
    const now = new Date().toISOString();
    const startRow = sheet.getLastRow() + 1;
    const maxRows = sheet.getMaxRows();
    const extraRows = startRow + rows.length - 1 - maxRows;
    if (extraRows > 0) sheet.insertRowsAfter(maxRows, extraRows);
    sheet.getRange(startRow, 1, rows.length, 1).setNumberFormat("@");
    sheet.getRange(startRow, 3, rows.length, 1).setNumberFormat("@");
    sheet.getRange(startRow, 5, rows.length, 1).setNumberFormat("@");
    for (const field of ["batchName", "createdAt", "updatedAt"]) {
      sheet.getRange(startRow, col[field] + 1, rows.length, 1).setNumberFormat("@");
    }
    for (const row of rows) {
      while (row.length <= Math.max(...Object.values(col))) row.push("");
      row[col.batchName] = batchName;
      row[col.orderId] = Utilities.getUuid();
      row[col.createdAt] = row[col.updatedAt] = now;
      row[col.createdBy] = row[col.updatedBy] = success.username;
    }
    sheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);
    SpreadsheetApp.flush();
    if (receipt) cache.put(receipt, "saved", 21600);
  }
  const result = { ...success, createdCount: rows.length, summary };
  if (rows.length === 1) result.order = { buyerId: buyerIds[0], month, batchName, ...items[0] };
  return json_(result);
}

function adminOrder_(row, col) {
  const quantity = number_(row[col.quantity]);
  const status = cellText_(row[col.status]).trim().toLowerCase();
  const time = v => v instanceof Date ? v.toISOString() : String(v ?? "");
  const order = {
    buyerId: cellText_(row[col.buyerId]).trim(), month: normalizeMonth_(row[col.month]),
    batchName: cellText_(row[col.batchName]).trim(), orderId: cellText_(row[col.orderId]).trim(),
    status: cancelled_(status) ? "cancelled" : status === "closed" ? "closed" : "open",
    name: cellText_(row[col.name]).trim(),
    quantity: Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null,
    amount: number_(row[col.amount]), deposit: number_(row[col.deposit]), balance: number_(row[col.balance]),
    note: cellText_(row[col.adminNote]), createdAt: time(row[col.createdAt]), createdBy: cellText_(row[col.createdBy]),
    updatedAt: time(row[col.updatedAt]), updatedBy: cellText_(row[col.updatedBy]),
  };
  order.version = digest_(JSON.stringify(order));
  return order;
}

function manageOrder_(book, params, success) {
  const sheet = book.getSheetByName("orders");
  if (!sheet) return error_("orders_missing", "找不到 orders 工作表。");
  const [header, ...rows] = sheet.getDataRange().getValues();
  const col = prepareOrders_(sheet, header, rows);
  if (!col) return layoutError_();
  const id = String(params.orderId || "").trim();
  const index = rows.findIndex(row => cellText_(row[col.orderId]).trim() === id);
  if (!id || id.startsWith("=") || index < 0 || !cellText_(rows[index][col.buyerId]).trim()) {
    return error_("order_missing", "找不到這筆訂單，請重新查詢。");
  }
  const order = adminOrder_(rows[index], col);
  const history = params.action === "get_order_history";
  const cancel = params.action === "cancel_order";
  const item = orderItem_(params);
  const note = String(params.note ?? order.note).trim();
  if (!history) {
    if (order.status === "cancelled") return error_("cancelled", "此訂單已取消。");
    if (order.version !== params.version) return error_("conflict", "訂單已變更，請重新查詢後再操作。");
    if (!cancel && (!item || params.quantity == null || params.amount == null || params.deposit == null ||
        note.startsWith("=") || note.length > 500)) {
      return error_("invalid_order", "請確認商品、數量、金額與備註，訂金不可超過商品總金額。");
    }
    if (!cancel && !["name", "quantity", "amount", "deposit", "balance"].every((field, i) => col[field] === col.name + i)) {
      return layoutError_();
    }
  }
  let log = book.getSheetByName("order_logs");
  if (!log && !history) log = book.insertSheet("order_logs");
  if (log && log.getLastRow()) {
    const titles = log.getRange(1, 1, 1, LOG_COLUMNS.length).getValues()[0];
    if (!LOG_COLUMNS.every((field, i) => field === titles[i])) {
      return error_("log_schema", "order_logs 已有其他用途，請先確認紀錄表欄位。");
    }
  } else if (!history) {
    log.getRange(1, 1, 1, LOG_COLUMNS.length).setValues([LOG_COLUMNS]);
  }
  if (history) {
    const events = log && log.getLastRow() > 1 ?
      log.getRange(2, 1, log.getLastRow() - 1, LOG_COLUMNS.length).getValues() : [];
    return json_({ ...success, events: events.filter(row => row[3] === id).reverse()
      .map(([at, operator, action, , before, after, result]) =>
        ({ at, operator, action, before: JSON.parse(before), after: JSON.parse(after), result })) });
  }

  const { name, quantity, amount, deposit, balance, status } = order;
  const before = { name, quantity, amount, deposit, balance, status, note: order.note };
  const after = cancel ? { ...before, status: "cancelled" } : { ...item, status, note };
  const at = new Date().toISOString();
  const logRow = log.getLastRow() + 1;
  if (logRow > log.getMaxRows()) log.insertRowsAfter(logRow - 1, 1);
  // 試算表不支援跨分頁交易，先留下待核對紀錄，寫入成功後再標為完成。
  log.getRange(logRow, 1, 1, LOG_COLUMNS.length).setNumberFormat("@").setValues([[
    at, success.username, params.action, id, JSON.stringify(before), JSON.stringify(after), "pending",
  ]]);
  SpreadsheetApp.flush();
  const row = index + 2;
  if (cancel) {
    sheet.getRange(row, col.status + 1, 1, 1).setValues([["cancelled"]]);
  } else {
    sheet.getRange(row, col.name + 1, 1, 1).setNumberFormat("@");
    sheet.getRange(row, col.name + 1, 1, 5).setValues([[item.name, item.quantity, item.amount, item.deposit, item.balance]]);
    sheet.getRange(row, col.adminNote + 1, 1, 1).setNumberFormat("@").setValues([[note]]);
  }
  sheet.getRange(row, col.updatedAt + 1, 1, 1).setNumberFormat("@").setValues([[at]]);
  sheet.getRange(row, col.updatedBy + 1, 1, 1).setNumberFormat("@").setValues([[success.username]]);
  SpreadsheetApp.flush();
  log.getRange(logRow, LOG_COLUMNS.length, 1, 1).setValues([["applied"]]);
  SpreadsheetApp.flush();
  return json_({ ...success, orderId: id, updatedAt: at });
}

function queryOrders_(book, params, success) {
  const byBuyer = params.mode === "buyer";
  const buyerKey = String(params.buyerId ?? "").trim().toLowerCase();
  const month = String(params.month ?? "").trim();
  const keyword = String(params.batchName ?? "").trim().toLowerCase();
  const exactBatch = params.exactBatch === "true";
  if (byBuyer ? !buyerKey : params.mode !== "batch" || (!month && !keyword) ||
      (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) {
    return error_("invalid_filter", "請輸入買家社團 ID，或指定開團月份或批次名稱。");
  }

  const sheet = book.getSheetByName("orders");
  if (!sheet) return error_("orders_missing", "找不到 orders 工作表。");
  const [header, ...rows] = sheet.getDataRange().getValues();
  const col = prepareOrders_(sheet, header, rows);
  if (!col) return layoutError_();
  const orders = [];
  const cancelled = [];
  for (const row of rows) {
    const id = cellText_(row[col.buyerId]).trim();
    if (!id || (byBuyer && id.toLowerCase() !== buyerKey)) continue;
    const orderMonth = normalizeMonth_(row[col.month]);
    const batchName = cellText_(row[col.batchName]).trim().toLowerCase();
    if (!byBuyer && ((month && orderMonth !== month) ||
        (keyword && !(exactBatch ? batchName === keyword : batchName.includes(keyword))))) continue;
    const order = adminOrder_(row, col);
    if (order.status === "cancelled") cancelled.push(order);
    else orders.push(order);
  }
  const summary = {
    count: orders.length, ...orderTotals_(orders),
    incomplete: orders.some(o => [o.quantity, o.amount, o.deposit, o.balance].includes(null)),
  };
  if (byBuyer) {
    summary.outstanding = orderTotals_(orders.filter(o => o.status !== "closed")).balance;
    const buyerId = (orders[0] || cancelled[0] || {}).buyerId || params.buyerId.trim();
    orders.sort((a, b) => b.month.localeCompare(a.month));
    return json_({ ...success, buyerId, summary, orders, cancelled });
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
    ...success, summary, orders, cancelled, exactBatch, batches: Array.from(batches),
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
