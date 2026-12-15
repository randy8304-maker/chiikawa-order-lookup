// 正式查詢一律使用此 /exec 網址；只有明確留空才啟用本機示範資料。
const ORDER_CONFIG = Object.freeze({
  apiUrl: "https://script.google.com/macros/s/AKfycbwM1bvHFW2Gvo5VDys5wXy-CHXmFuzcUlUiKSt9Y26jFitxDxZ3QfxxNLZRbPyHlKeyrg/exec",
  requireVerification: false,
});

// API 介面：doPost(e) 從 e.parameter 取得 buyerId 與選填的 verification。
// 伺服器須依自己的政策驗證身分並篩選訂單，只回傳該買家的資料。
// 也可用 GET /exec?id=小兔兔 查詢，啟用驗證時加上 code 參數。
// 成功：{ status: "success", ok: true, buyerId: "小兔兔", orders: [...] }。
// 失敗：{ status: "error", ok: false, error: "verification_failed", message: "...", orders: [] }。
// orders 每筆對應一個品項，格式見 orders.js 的 SAMPLE_ORDERS。
// stage 為 0～3 的物流階段，amount 為該品項總金額，deposit 與 balance 為訂金與二次金額（新台幣）。
// API 必須允許部署網站跨來源讀取。瀏覽器會以 URLSearchParams 傳送 POST 表單。
