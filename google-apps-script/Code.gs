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

function orderBook_(settings) {
  const spreadsheetId = (settings.SPREADSHEET_ID || "").trim() || DEFAULT_SPREADSHEET_ID;
  return SpreadsheetApp.openById(spreadsheetId);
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
function initializeAdmins_(book, settings) {
  const sheet = book.getSheetByName("admins") || book.insertSheet("admins");
  if (sheet.getLastRow() === 0) {
    sheet.getRange(2, 1, 2, 3).setNumberFormat("@");
    sheet.getRange(1, 1, 3, ADMIN_COLUMNS.length).setValues([
      ADMIN_COLUMNS,
      adminRow_("kiki", settings.INITIAL_KIKI_PASSWORD || "0000"),
      adminRow_("Harrison", settings.INITIAL_HARRISON_PASSWORD || "0000"),
    ]);
  }
  return sheet;
}

function adminRequest_(params) {
  const lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(10000)) return error_("busy", "系統忙碌中，請稍後再試。");
    const result = handleAdmin_(params);
    SpreadsheetApp.flush();
    return result;
  } catch (err) {
    return error_("service_error", "管理服務暫時無法使用，請檢查試算表與部署設定。");
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function handleAdmin_(params) {
  const { action } = params;
  if (!["admin_login", "create_order", "change_password", "add_admin"].includes(action)) {
    return error_("unknown_action", "不支援的操作。");
  }
  const key = String(params.username ?? "").trim().toLowerCase();
  const password = action === "change_password" ? params.oldPassword : params.password;
  const denied = () => error_("invalid_credentials", "管理員帳號或密碼有誤。");
  if (!key || !password) return denied();

  const settings = PropertiesService.getScriptProperties().getProperties();
  const book = orderBook_(settings);
  const sheet = initializeAdmins_(book, settings);
  const [header, ...admins] = sheet.getDataRange().getValues();
  if (!ADMIN_COLUMNS.every((name, index) => header[index] === name)) {
    return error_("admin_schema", "請檢查 admins 的欄位順序。");
  }
  const usernames = admins.map(row => String(row[0]).trim().toLowerCase());
  const index = usernames.indexOf(key);
  if (index < 0 || index !== usernames.lastIndexOf(key)) return denied();
  const [username, hash, salt, role, createdAt] = admins[index];
  if (role !== "admin" || !salt || digest_(salt + ":" + password) !== hash) return denied();

  const success = { ok: true, status: "success", username: String(username), role };
  if (action === "admin_login") return json_(success);
  if (action === "create_order") return createOrder_(book, params, success);

  if (action === "change_password") {
    const newPassword = String(params.newPassword ?? "");
    if (!newPassword.trim() || newPassword === password) {
      return error_("invalid_password", "請輸入與目前密碼不同的新密碼。");
    }
    const updated = adminRow_(username, newPassword, createdAt);
    sheet.getRange(index + 2, 2, 1, 5).setValues([updated.slice(1)]);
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
  const nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, 3).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, ADMIN_COLUMNS.length).setValues([adminRow_(newUsername, initialPassword)]);
  return json_({ ...success, newUsername });
}

function orderCents_(value) {
  const text = String(value ?? "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function createOrder_(book, params, success) {
  const buyerId = String(params.buyerId ?? "").trim();
  const name = String(params.name ?? "").trim();
  const month = String(params.month ?? "").trim();
  const quantity = Number(params.quantity ?? 1);
  const amount = orderCents_(params.amount ?? 0);
  const deposit = orderCents_(params.deposit ?? 0);
  if (!buyerId || !name || buyerId.startsWith("=") || name.startsWith("=") ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isSafeInteger(quantity) || quantity < 1 ||
      amount === null || deposit === null || deposit > amount) {
    return error_("invalid_order", "請檢查社團 ID、商品、月份、數量與金額，訂金不可超過總金額。");
  }

  const sheet = book.getSheetByName("orders");
  if (!sheet) return error_("orders_missing", "找不到 orders 工作表。");
  const header = sheet.getRange(1, 1, 1, ORDER_COLUMNS.length).getValues()[0];
  if (!ORDER_COLUMNS.every((key, index) => String(header[index]).trim() === key)) {
    return error_("order_schema", "請先確認 orders 前 11 欄與訂單範本順序一致。");
  }
  const balance = (amount - deposit) / 100;
  const order = { buyerId, month, name, quantity, amount: amount / 100, deposit: deposit / 100, balance };
  const values = [buyerId, "", month, "open", name, quantity, order.amount, order.deposit, balance, 0, ""];

  // 回應遺失時，同一表單重試沿用原請求編號。下一筆即使內容相同也使用新編號。
  const cache = CacheService.getScriptCache();
  const receipt = params.requestId && digest_(JSON.stringify([success.username, params.requestId, values]));
  if (!receipt || !cache.get(receipt)) {
    const row = sheet.getLastRow() + 1;
    sheet.getRange(row, 1, 1, 5).setNumberFormat("@");
    sheet.getRange(row, 1, 1, values.length).setValues([values]);
    SpreadsheetApp.flush();
    if (receipt) cache.put(receipt, "saved", 21600);
  }
  return json_({ ...success, order });
}
