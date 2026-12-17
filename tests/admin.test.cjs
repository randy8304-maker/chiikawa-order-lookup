const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("./admin-fixture.cjs");

const login = { action: "admin_login", username: "KiKi", password: "0000" };
const order = {
  username: "kiki", password: "0000", action: "create_order",
  buyerId: " 007 ", name: "吉伊卡哇吊飾", month: "2026-11", quantity: "2",
  amount: "560.30", deposit: "160.10", balance: "999", requestId: "test-01",
};

test("首次管理請求建立兩組帳號，大小寫不影響登入，密碼以不同鹽值雜湊", () => {
  const { post, sheets, lock } = fixture();
  assert.equal(post({ buyerId: "小兔兔" }).ok, true);
  assert.equal(sheets.admins, undefined);
  assert.deepEqual(post(login), { ok: true, status: "success", username: "kiki", role: "admin" });
  assert.equal(post({ ...login, username: "hARRISON" }).username, "Harrison");
  const [header, first, second] = sheets.admins.rows;
  assert.deepEqual(header, ["username", "password_hash", "salt", "role", "created_at", "updated_at"]);
  assert.equal(sheets.admins.rows.length, 3);
  assert.match(first[1], /^[0-9a-f]{64}$/);
  assert.notEqual(first[1], second[1]);
  assert.notEqual(first[2], second[2]);
  assert.equal(lock.held, false);
});

test("四種操作均拒絕密碼錯誤，管理員與訂單資料完整", () => {
  const { post, sheets } = fixture();
  for (const action of ["admin_login", "create_order", "change_password", "add_admin"]) {
    const result = post({ ...order, action, password: "wrong", oldPassword: "wrong", newPassword: "new", newUsername: "New" });
    assert.equal(result.error, "invalid_credentials");
  }
  assert.equal(sheets.orders.rows.length, 1);
  assert.equal(sheets.admins.rows.length, 3);
  assert.equal(post(login).ok, true);
});

test("新增訂單依指定 11 欄寫入，保留 ID、純文字月份，重算尾款並防止重複送單", () => {
  const { post, sheets } = fixture();
  const saved = post(order);
  assert.equal(saved.order.balance, 400.2);
  assert.deepEqual(sheets.orders.rows[1], ["007", "", "2026-11", "open", order.name, 2, 560.3, 160.1, 400.2, 0, ""]);
  assert.equal(sheets.orders.formats.get("2,3"), "@");
  assert.deepEqual(post(order), saved);
  assert.equal(post({ buyerId: "007" }).orders.length, 1);
  assert.equal(post({ ...order, requestId: "next" }).ok, true);
  assert.equal(sheets.orders.rows.length, 3);
});

test("錯誤金額、數量、月份、公式、缺欄與錯置表頭均不寫入", () => {
  const { post, sheets } = fixture();
  for (const invalid of [{ buyerId: " " }, { name: "=1+1" }, { quantity: 0 }, { month: "2026-13" },
    { amount: "無" }, { deposit: 600 }, { quantity: 1.5 }, { amount: -1 }]) {
    assert.equal(post({ ...order, ...invalid }).error, "invalid_order");
  }
  sheets.orders.rows[0].reverse();
  assert.equal(post(order).error, "order_schema");
  assert.equal(sheets.orders.rows.length, 1);
});

test("修改密碼保留帳號與建立時間，舊密碼失效，新密碼可立即登單", () => {
  const { post, sheets } = fixture();
  post(login);
  const before = [...sheets.admins.rows[1]];
  const newPassword = "安全+密碼 9";
  assert.equal(post({ action: "change_password", username: "KIKI", oldPassword: "0000", newPassword }).ok, true);
  const after = sheets.admins.rows[1];
  assert.equal(after[0], before[0]);
  assert.notEqual(after[1], before[1]);
  assert.notEqual(after[2], before[2]);
  assert.equal(after[4], before[4]);
  assert.notEqual(after[5], before[5]);
  assert.equal(post(login).ok, false);
  assert.equal(post({ ...login, password: newPassword }).ok, true);
  assert.equal(post({ ...order, password: newPassword }).ok, true);
});

test("新增帳號可自訂或使用預設密碼，拒絕大小寫重複的帳號", () => {
  const { post } = fixture();
  const add = { ...login, action: "add_admin", newUsername: "Alice" };
  assert.equal(post({ ...add, initialPassword: "專用&密碼" }).ok, true);
  assert.equal(post({ ...add, newUsername: " aLiCe " }).error, "duplicate_username");
  assert.equal(post({ ...login, username: "alice", password: "專用&密碼" }).username, "Alice");
  assert.equal(post({ ...add, newUsername: "Bob", initialPassword: "" }).ok, true);
  assert.equal(post({ ...login, username: "bob" }).username, "Bob");
});

test("可在初始化前指定私人密碼，鎖定時回傳忙碌狀態", () => {
  const { post, lock } = fixture({ INITIAL_KIKI_PASSWORD: "first-private" });
  lock.tryLock = () => false;
  assert.equal(post(login).error, "busy");
  const privateSetup = fixture({ INITIAL_KIKI_PASSWORD: "first-private" });
  assert.equal(privateSetup.post(login).ok, false);
  assert.equal(privateSetup.post({ ...login, password: "first-private" }).ok, true);
});
