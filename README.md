# 吉伊卡哇代購查詢網站

GitHub Pages 提供靜態前端，Google Apps Script 從私人試算表讀取訂單。`config.js` 的 `ORDER_CONFIG.apiUrl` 留空時，網站使用內建的「小兔兔」示範資料。

## 預設發布流程

完成修改且測試通過後，預設直接提交本次變更並執行 `git push origin main`，不再停下來等確認。若使用者明確要求先預覽或暫緩發布，則依該次指示處理。

1. 檢查 `git status` 與變更內容，執行 `node --test tests/admin.test.cjs tests/orders.test.cjs` 和本次修改相關的測試。
2. 只暫存本次變更，建立清楚的 commit 並推送至 `origin/main`。確認該 commit 的 GitHub Actions 部署結果，回報 commit hash、分支及狀態。
3. 若有修改 `google-apps-script/Code.gs`，提醒管理員依第 2 節更新 Apps Script 現有部署。GitHub Pages 只會自動發布靜態檔案。

## 1. 匯入訂單

1. 建立一份私人 Google 試算表。選擇「檔案 → 匯入 → 上傳」，匯入 [orders_template.csv](google-apps-script/orders_template.csv)，將新工作表的分頁名稱改為 `orders`。
2. 匯入時取消勾選「將文字轉換為數字、日期和公式」，保留前導零與批次月份。日後手動輸入時，將 `buyerId`、`verify_code` 和 `tracking` 欄設為純文字。
3. 保留第一列英文標題，每列填一個品項。實際買家資料與驗證碼只填在私人試算表；儲存庫中的 CSV 是公開範例。

| 欄位 | 填寫方式 |
| --- | --- |
| `buyerId`、`verify_code` | 匿名社團 ID 與驗證碼。驗證預設關閉，關閉時驗證碼可留白。 |
| `month`、`status` | 開團月份如 `2026-12`。`open` 代表未完成，`closed` 代表已結案。 |
| `name`、`quantity` | 商品名稱與購買數量，數量為正整數。 |
| `amount`、`deposit`、`balance` | 該品項總金額、訂金、二次金額。填新台幣非負數，零元填 `0`。 |
| `stage` | `0` 日本倉庫、`1` 回台運送中、`2` 台灣理貨中、`3` 超商已寄出。 |
| `tracking` | 台灣超商寄件編號，尚未寄出時可留白。 |
| `batchName` | 選填的開團名稱／批次，例如 `12/18 吉伊卡哇`。新版後端首次登單時會在最後一個已使用欄位右側自動補上缺少的表頭。 |

管理員重新登入後，可在「訂單查詢」輸入完整買家 ID（忽略英文大小寫），或用開團月份、批次關鍵字篩選。兩個條件同時填寫時只彙總交集。舊訂單不必補批次名稱，可直接查月份。買家待收尾款只計未結案訂單，批次總尾款則包含所有符合的訂單。商品金額是每列的總金額，不會再乘上數量。

### 後台改單與批次查詢

- 更新部署前建議先備份試算表。管理員首次查詢或登單時，系統會在 `orders` 右側補上缺少的 `batchName`、`orderId`、`createdAt`、`createdBy`、`updatedAt`、`updatedBy`、`adminNote`。有買家 ID 的舊訂單會補上唯一編號，未知的建立時間與人員留空。排序時請整列一起移動，勿改寫或複製編號。
- 選擇近期批次會帶入月份，查詢時也會勾選「只查完整批次名稱」。取消勾選即可用關鍵字搜尋。建議清單依試算表中最後出現的列排列。
- 買家訂單清單或批次的「逐筆管理訂單」可修改、取消及查看紀錄。修改時尾款重算為總金額減訂金。若其他人已改單，請重新查詢再操作。
- 取消會將狀態改成 `cancelled` 並保留原列。可在後台「已取消的訂單」檢視，客人查詢、統計及複製明細均會排除。內部備註只供管理員使用。
- 首次修改或取消時會建立 `order_logs` 分頁，記錄時間、操作者、訂單編號和異動前後內容。`applied` 表示已寫入，若持續顯示 `pending`，請依訂單編號核對 `orders` 再操作。直接在試算表中編輯不會產生操作紀錄。

## 2. 部署 Apps Script

1. 在試算表選擇「擴充功能 → Apps Script」，將 [Code.gs](google-apps-script/Code.gs) 的完整內容貼入編輯器並儲存。
2. 開啟 Apps Script 的「專案設定 → 指令碼屬性」，新增 `SPREADSHEET_ID`。值取自試算表網址中 `/spreadsheets/d/` 與下一個 `/` 之間的字串。
3. 選擇「部署 → 新增部署作業 → 網頁應用程式」，執行身分選「我」，存取權選允許匿名訪客的「所有人」。以可讀取該試算表的帳號完成授權並複製結尾為 `/exec` 的網址。試算表的共用權限可維持「受限制」。[Google 部署說明](https://developers.google.com/apps-script/guides/web)
4. 日後修改 `Code.gs`，請從「部署 → 管理部署作業」編輯原部署，選取新版本並部署，以沿用同一個網址。

管理員頭像會依帳號保存在瀏覽器。更新 Apps Script 後，管理員登入時會自動在 `admins` 工作表的空白 G 欄建立 `avatar` 表頭。儲存頭像後，其他瀏覽器下次登入同一帳號時會同步。若 G 欄已用於其他資料，系統會保留原資料，頭像僅存於本機。

### 啟用管理員密碼復原

1. 由部署者在 Apps Script 編輯器儲存新版程式碼，選取並執行 `authorizeRecoveryMail`，同意 [MailApp 寄信權限](https://developers.google.com/apps-script/reference/mail/mail-app)。這一步只查詢寄信配額，不會寄出信件。再依上方第 4 步更新既有部署，保留原本的 `/exec` 網址。
2. 每位管理員登入後，進入「帳號設定 → 電子郵件設定」儲存自己的復原信箱。請核對地址，儲存時只檢查格式。第一次讀取或儲存信箱時會自動在 `admins` 右側新增缺少的 `email` 欄，通常是 H 欄。G 欄頭像和其他既有資料會保留。
3. 忘記密碼時，輸入管理員帳號申請驗證碼。畫面會顯示相同的查信提示，以保護帳號資訊。未綁定信箱的帳號無法使用此功能。若未收到信，請檢查垃圾郵件、部署者授權、寄信配額與 Apps Script 執行紀錄。
4. 每個帳號寄信間隔至少 60 秒，每小時最多 5 封。6 位數驗證碼最長有效 15 分鐘，重寄成功、輸錯 5 次、儲存信箱或更新密碼後舊碼失效。驗證碼摘要和限流計數使用 [Apps Script 快取](https://developers.google.com/apps-script/reference/cache/cache)，快取可能提早清除，屆時請重新申請。重設成功後，使用新密碼登入。

## 3. 連接網站並試查

將部署網址填入 [config.js](config.js) 的 **`ORDER_CONFIG.apiUrl`**，提交並推送到 `main`。GitHub Pages 部署完成後即可在網站查詢。

```js
const ORDER_CONFIG = Object.freeze({
  apiUrl: "https://script.google.com/macros/s/你的部署ID/exec",
  requireVerification: false,
});
```

匯入原始範本後，查「小兔兔」應看到一筆未完成和一筆已結案，查「小八貓」應只看到一筆未完成。也可用 `/exec?id=小兔兔` 測試 GET。網站以 POST 表單送出 `buyerId` 和選填的 `verification`。兩種方式都只回傳該 ID 的公開訂單欄位，錯誤回應的 `orders` 一律是空陣列。

## 啟用第二道驗證（選用）

預設只要知道社團 ID 就能查詢該 ID 的訂單。要啟用驗證，先為同一買家的每筆訂單填入相同的非空白 `verify_code`，再於指令碼屬性新增 `REQUIRE_VERIFICATION` 並填入小寫 `true`，最後將前端 `ORDER_CONFIG.requireVerification` 改為 `true` 並推送。前端開關控制輸入欄，後端開關決定是否准許讀取。

以範本測試時可用 `/exec?id=小兔兔&code=DEMO-RABBIT`。正式驗證碼請透過網站表單送出，以免留在網址紀錄。驗證開啟後，未知 ID、驗證碼錯誤或同一買家的驗證碼不一致，都會收到 `verification_failed`。
