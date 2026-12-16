const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../google-apps-script/Code.gs"), "utf8");
const columns = ["buyerId", "verify_code", "month", "status", "name", "quantity",
  "amount", "deposit", "balance", "stage", "tracking"];

function service(rows, { verify = false, headers = columns } = {}) {
  const sheet = { getDataRange: () => ({ getValues: () => [headers, ...rows] }) };
  const book = {
    getSheetByName: name => name === "orders" ? sheet : null,
    getSpreadsheetTimeZone: () => "Etc/GMT",
  };
  const context = vm.createContext({
    Date,
    PropertiesService: { getScriptProperties: () => ({
      getProperties: () => ({ REQUIRE_VERIFICATION: String(verify) }),
    }) },
    SpreadsheetApp: { openById: () => book },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }),
    },
    Utilities: {
      formatDate(date, timeZone, pattern) {
        assert.equal(timeZone, "Asia/Taipei");
        assert.equal(pattern, "yyyy-MM");
        const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(date);
        return parts.find(p => p.type === "year").value + "-" + parts.find(p => p.type === "month").value;
      },
    },
  });
  vm.runInContext(source, context);
  return {
    get: (id, code) => context.doGet({ parameter: { id, code } }),
    post: (buyerId, verification) => context.doPost({ parameter: { buyerId, verification } }),
  };
}

const rows = [
  ["小兔兔", "R", "2026-12", "open", "吊飾", 2, 960, 400, 560, 0, ""],
  ["小兔兔", "R", "2026-10", "closed", "明信片", 1, 280, 100, 180, 3, "00123"],
  ["小八貓", "C", 46327.5, "open", "收納包", "1", "1,600", 0, 1600, "2", ""],
  ["小白", "W", new Date("2026-10-31T16:00:00Z"), "closed", "小包", 1, 520, 200, 320, 3, ""],
];

test("三位買家只取得自己的訂單，保留分頁、月份、數字與寄件編號", () => {
  const { get, post } = service(rows);
  for (const lookup of [get, post]) {
    const rabbit = lookup(" 小兔兔 ");
    assert.equal(rabbit.ok, true);
    assert.deepEqual(rabbit.orders.map(o => [o.name, o.month, o.status, o.tracking]),
      [["吊飾", "2026-12", "open", ""], ["明信片", "2026-10", "closed", "00123"]]);
    assert.deepEqual(lookup("小八貓").orders, [{
      month: "2026-11", status: "open", name: "收納包", quantity: 1,
      amount: 1600, deposit: 0, balance: 1600, stage: 2, tracking: "",
    }]);
    assert.equal(lookup("小白").orders[0].month, "2026-11");
    assert.deepEqual(lookup("無此買家"), { status: "success", ok: true, buyerId: "無此買家", orders: [] });
    assert.equal(lookup("").error, "missing_id");
  }
});

test("買家 ID 忽略頭尾空白與大小寫，回傳第一筆完全命中的原始寫法", () => {
  const { get, post } = service([
    ["Kiki2", "", "2026-11", "open", "其他買家"],
    ["  Kiki ", "", "2026-11", "open", "吊飾"],
    ["kiKI", "", "2026-10", "closed", "明信片"],
  ]);
  for (const lookup of [get, post]) {
    for (const id of ["kiki", "KIKI", "  KiKi "]) {
      const result = lookup(id);
      assert.equal(result.ok, true);
      assert.equal(result.buyerId, "Kiki");
      assert.deepEqual(result.orders.map(order => order.name), ["吊飾", "明信片"]);
    }
    assert.deepEqual(lookup(" KiK "), { status: "success", ok: true, buyerId: " KiK ", orders: [] });
  }
});

test("異常欄位只影響自身，買家名下的其他資料完整保留", () => {
  const invalid = ["小兔兔", "R", "2026-13", "未知", "", 1.5, "待填", 0, -5, 7, ""];
  const other = ["小白", "W", "", "CLOSED", "杯子", true, false, "", null, "在途", 123];
  const { get, post } = service([...rows, invalid, other, ["小八貓"]]);
  for (const lookup of [get, post]) {
    const rabbit = lookup("小兔兔");
    assert.equal(rabbit.orders.length, 3);
    assert.equal(rabbit.orders[1].tracking, "00123");
    assert.deepEqual(rabbit.orders[2], { month: "", status: "open", name: "", quantity: null,
      amount: null, deposit: 0, balance: null, stage: null, tracking: "" });
    assert.deepEqual(lookup("小白").orders[1], { month: "", status: "closed", name: "杯子", quantity: null,
      amount: null, deposit: null, balance: null, stage: null, tracking: "123" });
    assert.equal(lookup("小八貓").orders.length, 2);
  }
});

test("不支援的月份統一回傳空字串", () => {
  const months = ["", "2026-00", "2026-1", "46327", null, false, Infinity, 1e99, new Date(NaN)];
  const { post } = service(months.map(month => ["小白", "W", month]));
  const result = post("小白");
  assert.equal(result.ok, true);
  assert.deepEqual(result.orders.map(o => o.month), months.map(() => ""));
});

test("所有文字欄位的 Date 依台北時區轉換；序號月份同樣正規化", () => {
  const date = new Date("2026-10-31T16:00:00Z");
  const otherRealmDate = vm.runInNewContext("new Date('2026-10-31T16:00:00Z')");
  const { get, post } = service([
    [date, date, otherRealmDate, date, date, 1, 520, 200, 320, 2, date],
    ["小八貓", "C", 46327, "open", "收納包", 1, 520, 200, 320, 2, ""],
  ], { verify: true });
  for (const lookup of [get, post]) {
    const result = lookup("2026-11", "2026-11");
    assert.deepEqual(result.orders, [{ month: "2026-11", status: "open", name: "2026-11",
      quantity: 1, amount: 520, deposit: 200, balance: 320, stage: 2, tracking: "2026-11" }]);
    assert.equal(lookup("小八貓", "C").orders[0].month, "2026-11");
  }
});

test("數字型買家 ID、驗證碼與寄件編號以字串處理，文字驗證碼仍完整比對", () => {
  const { get, post } = service([
    [0, 0, "2026-11", "open", 123, 1, 0, 0, 0, 0, 98765],
    [123, "0012", "2026-11", "closed", "商品", 1, 0, 0, 0, 3, "00034"],
  ], { verify: true });
  for (const lookup of [get, post]) {
    const result = lookup("0", "0");
    assert.equal(result.buyerId, "0");
    assert.equal(result.orders[0].name, "123");
    assert.equal(result.orders[0].tracking, "98765");
    assert.equal(lookup(0, 0).ok, true);
    assert.equal(lookup("123", "0012").orders[0].tracking, "00034");
    assert.equal(lookup("123", "12").error, "verification_failed");
  }
});

test("買家與驗證欄位仍須明確，啟用驗證時僅回傳已驗證買家的訂單", () => {
  const { get } = service(rows, { verify: true });
  assert.equal(get("小兔兔", "R").orders.length, 2);
  for (const code of ["", "C"]) assert.equal(get("小兔兔", code).error, "verification_failed");
  assert.deepEqual(get("小白", "R").orders, []);
  assert.equal(service([...rows, ["小兔兔"]], { verify: true }).post("小兔兔", "R").error, "verification_failed");
  assert.equal(service([], { headers: ["buyerId", "buyerId"] }).get("小兔兔").error, "service_error");
  assert.equal(service([], { headers: ["buyerId"], verify: true }).get("小兔兔", "R").error, "service_error");
  assert.equal(service([["小兔兔"]], { headers: ["buyerId"] }).get("小兔兔").orders.length, 1);
});
