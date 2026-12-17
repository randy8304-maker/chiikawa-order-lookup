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
  assert.deepEqual(post(login), { ok: true, status: "success", username: "kiki", role: "admin", avatar: "" });
  assert.equal(post({ ...login, username: "hARRISON" }).username, "Harrison");
  const [header, first, second] = sheets.admins.rows;
  assert.deepEqual(header, ["username", "password_hash", "salt", "role", "created_at", "updated_at", "avatar"]);
  assert.equal(sheets.admins.rows.length, 3);
  assert.match(first[1], /^[0-9a-f]{64}$/);
  assert.notEqual(first[1], second[1]);
  assert.notEqual(first[2], second[2]);
  assert.equal(lock.held, false);
});

test("五種操作均拒絕密碼錯誤，管理員與訂單資料完整", () => {
  const { post, sheets } = fixture();
  for (const action of ["admin_login", "create_order", "change_password", "add_admin", "save_avatar"]) {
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
  assert.equal(saved.createdCount, 1);
  assert.deepEqual(saved.summary.buyerIds, ["007"]);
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

test("登入命中快取時不開表，登單沿用名單，過期只額外讀取自己的頭像", () => {
  const { post, sheets, stats, cache } = fixture();
  assert.equal(post(login).ok, true);
  const initial = [[1, 1, 1, 6], [2, 1, 2, 6], [2, 7, 1, 1]];
  assert.deepEqual(sheets.admins.reads, initial);
  assert.equal(post(login).ok, true);
  assert.equal(post({ ...login, password: "wrong" }).ok, false);
  assert.equal(stats.opens, 1);
  assert.equal(post(order).ok, true);
  assert.deepEqual(sheets.admins.reads, initial);
  for (const key of cache.keys()) if (!key.endsWith(":ready")) cache.delete(key);
  assert.equal(post(login).ok, true);
  assert.deepEqual(sheets.admins.reads, [...initial, [2, 1, 2, 6], [1, 7, 1, 1], [2, 7, 1, 1]]);
});

test("帳號分開同步頭像，修改密碼和快取過期後仍保留，顧客查詢不含頭像", () => {
  const { post, cache, sheets } = fixture();
  const save = { ...login, action: "save_avatar", avatar: "usagi", newUsername: "Harrison" };
  assert.equal(post(login).avatar, "");
  const before = sheets.admins.rows[1].slice(0, 5);
  assert.equal(post(save).avatar, "usagi");
  assert.deepEqual(sheets.admins.rows[1].slice(0, 5), before);
  assert.equal(post(login).avatar, "usagi");
  assert.equal(post({ ...login, username: "Harrison" }).avatar, "");
  assert.equal(post({ ...login, action: "change_password", oldPassword: "0000", newPassword: "test1" }).ok, true);
  cache.clear();
  assert.equal(post({ ...login, password: "test1" }).avatar, "usagi");
  assert.equal(post({ buyerId: "kiki" }).avatar, undefined);
});

test("拒絕不安全或過大的頭像，G 欄已使用時仍可登入且不覆寫", () => {
  const { post, sheets, cache } = fixture();
  const save = { ...login, action: "save_avatar", avatar: "chiikawa" };
  for (const avatar of ["=1+1", "https://example.org", "data:image/svg+xml;base64,ABCD", "data:image/jpeg;base64,/9j/" + "a".repeat(32000)]) {
    assert.equal(post({ ...save, avatar }).error, "invalid_avatar");
  }
  sheets.admins.rows[0][6] = "notes";
  sheets.admins.rows[1][6] = "備註";
  cache.clear();
  assert.equal(post(login).avatarSync, false);
  assert.equal(post(save).error, "avatar_column");
  assert.equal(sheets.admins.rows[1][6], "備註");
});

test("修改密碼清除快取、保留建立時間，舊密碼失效，新密碼可立即登單", () => {
  const { post, sheets, cache } = fixture();
  post(login);
  const before = [...sheets.admins.rows[1]];
  const newPassword = "安全+密碼 9";
  assert.equal(post({ action: "change_password", username: "KIKI", oldPassword: "0000", newPassword }).ok, true);
  assert.equal(cache.size, 0);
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
  const { post, cache } = fixture();
  assert.equal(post(login).ok, true);
  const add = { ...login, action: "add_admin", newUsername: "Alice" };
  assert.equal(post({ ...add, initialPassword: "專用&密碼" }).ok, true);
  assert.equal(cache.size, 0);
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

const batch = {
  ...login, action: "create_order", month: "2026-12", requestId: "batch-1",
  buyerIds: JSON.stringify([" Alice ", "小白", "", "007", "alice", "小白"]),
  items: JSON.stringify([
    { name: "吊飾", quantity: 2, amount: "320.3", deposit: "20.1", balance: 99 },
    { name: "玩偶", amount: 200 },
  ]),
};

test("3 位買家 × 2 樣商品只寫入一次 6 列，月份整批設為文字，重送不重複寫入", () => {
  const { post, sheets } = fixture();
  const result = post(batch);
  assert.equal(result.ok, true);
  assert.equal(result.createdCount, 6);
  assert.deepEqual(result.summary.buyerIds, ["Alice", "小白", "007"]);
  assert.equal(result.summary.items[0].balance, 300.2);
  assert.deepEqual(post(batch), result);
  assert.deepEqual(sheets.orders.writes, [[2, 1, 6, 11]]);
  assert.deepEqual(sheets.orders.formatCalls.filter(call => call[1] === 3), [[2, 3, 6, 1, "@"]]);
  assert.deepEqual(sheets.orders.rows.slice(1), ["Alice", "小白", "007"].flatMap(id => [
    [id, "", batch.month, "open", "吊飾", 2, 320.3, 20.1, 300.2, 0, ""],
    [id, "", batch.month, "open", "玩偶", 1, 200, 0, 200, 0, ""],
  ]));
  assert.equal(post({ buyerId: "ALICE" }).orders.length, 2);
});

test("批次格式或任一商品錯誤時不寫入任何一列", () => {
  const { post, sheets } = fixture();
  for (const invalid of [{ buyerIds: "[]" }, { buyerIds: "bad" }, { buyerIds: '["A","=1"]' },
    { items: "{}" }, { items: "[]" }, { items: '[{"name":"A"},null]' },
    { items: '[{"name":"A"},{"name":"B","deposit":5}]' }]) {
    assert.equal(post({ ...batch, ...invalid }).error, "invalid_order");
  }
  assert.deepEqual(sheets.orders.writes, []);
});
