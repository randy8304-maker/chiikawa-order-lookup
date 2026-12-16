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
  return lookup_(params.buyerId, params.verification);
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

    const spreadsheetId = (settings.SPREADSHEET_ID || "").trim() || DEFAULT_SPREADSHEET_ID;
    const book = SpreadsheetApp.openById(spreadsheetId);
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
