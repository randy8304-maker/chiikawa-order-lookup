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
  const buyerId = String(id || "").trim();
  if (!buyerId) return error_("missing_id", "請提供匿名社團 ID。");

  try {
    const settings = PropertiesService.getScriptProperties().getProperties();
    const mode = settings.REQUIRE_VERIFICATION;
    if (mode !== undefined && mode !== "true" && mode !== "false") {
      throw new Error("REQUIRE_VERIFICATION 設定錯誤");
    }
    const verify = mode === "true";
    const denied = () => error_("verification_failed", "社團 ID 或驗證碼不符。");
    if (verify && !String(code || "").trim()) return denied();

    const spreadsheetId = (settings.SPREADSHEET_ID || "").trim() || DEFAULT_SPREADSHEET_ID;
    const book = SpreadsheetApp.openById(spreadsheetId);
    const sheet = book.getSheetByName("orders");
    if (!sheet) throw new Error("缺少 orders 工作表");
    const [header, ...rows] = sheet.getDataRange().getValues();
    const names = header.map(value => String(value).trim());
    const col = {};
    for (const key of ORDER_COLUMNS) {
      const index = names.indexOf(key);
      if (index < 0 || index !== names.lastIndexOf(key)) throw new Error("標題缺漏或重複");
      col[key] = index;
    }

    const matches = rows.filter(row => String(row[col.buyerId]).trim() === buyerId);
    // 驗證整組訂單後才回傳；漏填或不一致的驗證碼也會拒絕查詢。
    if (verify && (!matches.length || !matches.every(row => String(row[col.verify_code]) === code))) {
      return denied();
    }

    const timeZone = book.getSpreadsheetTimeZone();
    const orders = matches.map(row => {
      const rawMonth = row[col.month];
      const month = rawMonth instanceof Date
        ? Utilities.formatDate(rawMonth, timeZone, "yyyy-MM") : String(rawMonth).trim();
      const status = String(row[col.status]).trim();
      const name = String(row[col.name]).trim();
      const quantity = number_(row[col.quantity]);
      const stage = number_(row[col.stage]);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !["open", "closed"].includes(status) ||
          !name || !Number.isInteger(quantity) || quantity < 1 || !Number.isInteger(stage) || stage > 3) {
        throw new Error("訂單格式錯誤");
      }
      return {
        month, status, name, quantity,
        amount: number_(row[col.amount]), deposit: number_(row[col.deposit]),
        balance: number_(row[col.balance]), stage, tracking: String(row[col.tracking]).trim(),
      };
    });
    return json_({ status: "success", ok: true, buyerId, orders });
  } catch (err) {
    return error_("service_error", "無法讀取訂單，請聯絡代購管理員檢查試算表與指令碼設定。");
  }
}

function number_(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) {
    throw new Error("缺少數字");
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error("數字格式錯誤");
  return number;
}

function error_(error, message) {
  return json_({ status: "error", ok: false, error, message, orders: [] });
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
