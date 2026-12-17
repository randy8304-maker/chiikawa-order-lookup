const test = require("node:test");
const assert = require("node:assert/strict");
const fixture = require("./admin-fixture.cjs");

const login = { action: "admin_login", username: "KiKi", password: "0000" };
const email = "owner+genki@example.com";
const bind = { ...login, action: "save_email", email };
const request = { action: "request_password_reset", username: " kiki " };
const reset = { action: "confirm_password_reset", username: "KIKI", newPassword: "new+password 123" };
const codeOf = mail => mail.body.match(/\b\d{6}\b/)[0];

test("復原信箱只供本人存取，保留頭像與自訂欄位並拒絕多收件者", () => {
  const { post, sheets } = fixture();
  post({ ...login, action: "save_avatar", avatar: "usagi" });
  const rows = sheets.admins.rows;
  rows[0][7] = "notes";
  rows[1][7] = "保留";
  const get = { ...login, action: "get_email" };
  assert.equal(post(get).email, "");
  assert.deepEqual(rows[0].slice(6), ["avatar", "notes", "email"]);
  assert.equal(post({ ...bind, email: " " + email + " ", newUsername: "Harrison" }).email, email);
  assert.deepEqual(rows[1].slice(6), ["usagi", "保留", email]);
  for (const value of ["", "abc", "a@b", "a..b@c.tw", "a@b.co,c@d.co", "=a@b.co", "a@b.co\nBcc:x@y.co"]) {
    assert.equal(post({ ...bind, email: value }).error, "invalid_email");
  }
  assert.equal(post(get).email, email);
  assert.equal(post({ ...get, username: "Harrison" }).email, "");
  assert.equal(post({ ...bind, email: "other@example.com" }).email, "other@example.com");
  assert.equal(rows[0].length, 9);
  assert.equal(post(login).email, undefined);
  assert.equal(post({ buyerId: "kiki" }).email, undefined);
});

test("公開寄信回應一致，不接受外部指定收件者，重設後舊密碼與驗證碼立即失效", () => {
  const { post, sheets, cache, mail } = fixture();
  const generic = { ok: true, status: "success" };
  assert.deepEqual(post(request), generic);
  assert.equal(sheets.admins, undefined);
  post(login);
  assert.deepEqual(post(request), generic);
  post(bind);
  const before = [...sheets.admins.rows[1]];
  assert.deepEqual(post({ ...request, username: "missing" }), generic);
  assert.deepEqual(post({ ...request, email: "fake@example.org" }), generic);
  assert.deepEqual(post(request), generic);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, email);
  const code = codeOf(mail[0]);
  assert.match(mail[0].body, /15 分鐘/);
  assert.ok(!mail[0].body.replace(code, "").includes(login.password));
  assert.ok(![...cache.values()].some(value => value.includes('"' + code + '"')));
  const wrong = code === "123456" ? "123457" : "123456";
  const denied = post({ ...reset, code: wrong });
  assert.equal(denied.error, "invalid_reset");
  assert.deepEqual(post({ ...reset, username: "missing", code }), denied);
  assert.deepEqual(post({ ...reset, username: "Harrison", code }), denied);
  assert.equal(post({ ...reset, newPassword: login.password, code }).error, "invalid_password");
  assert.deepEqual(post({ ...reset, code }), generic);
  assert.deepEqual(post({ ...reset, code }), denied);
  const after = sheets.admins.rows[1];
  assert.notEqual(after[2], before[2]);
  assert.match(after[1], /^[0-9a-f]{64}$/);
  assert.equal(after[4], before[4]);
  assert.equal(after[7], email);
  assert.ok(!JSON.stringify(sheets.admins.rows).includes(reset.newPassword));
  assert.equal(post(login).error, "invalid_credentials");
  assert.equal(post({ ...login, password: reset.newPassword }).ok, true);
});

test("驗證碼滿 15 分鐘、輸錯五次、重寄、改信箱或改密碼均失效", () => {
  for (const scenario of ["expire", "fail", "resend", "email", "password"]) {
    const { post, mail, advance } = fixture();
    post(bind);
    post(request);
    const code = codeOf(mail[0]);
    if (scenario === "expire") {
      advance(899999);
      post({ ...reset, code: "x" });
      advance(1);
    }
    if (scenario === "fail") {
      for (let i = 0; i < 5; i++) assert.equal(post({ ...reset, code: "bad" }).error, "invalid_reset");
    }
    if (scenario === "resend") {
      advance(60000);
      post(request);
      assert.equal(mail.length, 2);
      assert.notEqual(codeOf(mail[1]), code);
    }
    if (scenario === "email") post({ ...bind, email: "new@example.org" });
    if (scenario === "password") post({ ...login, action: "change_password", oldPassword: "0000", newPassword: "changed" });
    assert.equal(post({ ...reset, code }).error, "invalid_reset", scenario);
  }
});

test("每小時限制五封，郵件服務失敗時回應不洩漏帳號", () => {
  const { post, mail, advance, stats } = fixture();
  post(bind);
  const unknown = post({ ...request, username: "nobody" });
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(post(request), unknown);
    advance(60000);
  }
  assert.equal(mail.length, 5);
  advance(3600000);
  stats.failMail = true;
  assert.deepEqual(post(request), unknown);
  assert.equal(mail.length, 5);
  advance(60000);
  stats.failMail = false;
  post(request);
  assert.equal(mail.length, 6);
});
const order = {
  username: "kiki", password: "0000", action: "create_order",
  buyerId: " 007 ", name: "吉伊卡哇吊飾", month: "2026-11", quantity: "2",
  amount: "560.30", deposit: "160.10", balance: "999", requestId: "test-01",
};

test("首次管理請求建立兩組帳號，大小寫不影響登入，密碼以不同鹽值雜湊", () => {
  const { post, sheets, lock } = fixture();
  assert.equal(post({ buyerId: "小兔兔" }).ok, true);
  assert.equal(sheets.admins, undefined);
  assert.deepEqual(post(login), { ok: true, status: "success", username: "kiki", role: "admin", avatar: "", supportsBatchName: true });
  assert.equal(post({ ...login, username: "hARRISON" }).username, "Harrison");
  const [header, first, second] = sheets.admins.rows;
  assert.deepEqual(header, ["username", "password_hash", "salt", "role", "created_at", "updated_at", "avatar"]);
  assert.equal(sheets.admins.rows.length, 3);
  assert.match(first[1], /^[0-9a-f]{64}$/);
  assert.notEqual(first[1], second[1]);
  assert.notEqual(first[2], second[2]);
  assert.equal(lock.held, false);
});

test("管理操作均拒絕密碼錯誤，管理員與訂單資料完整", () => {
  const { post, sheets } = fixture();
  for (const action of ["admin_login", "create_order", "query_orders", "get_buyer_suggestions", "change_password", "add_admin", "save_avatar",
    "update_order", "cancel_order", "get_order_history", "get_email", "save_email"]) {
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
  assert.deepEqual(sheets.orders.rows[1].slice(0, 11), ["007", "", "2026-11", "open", order.name, 2, 560.3, 160.1, 400.2, 0, ""]);
  assert.equal(sheets.orders.formats.get("2,3"), "@");
  assert.deepEqual(post(order), saved);
  assert.equal(post({ buyerId: "007" }).orders.length, 1);
  assert.equal(post({ ...order, requestId: "next" }).ok, true);
  assert.equal(sheets.orders.rows.length, 3);
});

test("舊訂單補編號、排序後修改、衝突保護、取消與操作紀錄", () => {
  const { post, sheets } = fixture();
  const sheet = sheets.orders;
  sheet.rows[0].push("內部欄位", "batchName");
  sheet.rows.push(["May", "private-code", "2026-10", "open", "吊飾", 1, 300, 80, 220, 2, "track", "自訂", "秋季"]);
  sheet.rows.push(["Amy", "", "2026-10", "closed", "玩偶", 1, 500, 50, 450, 3, "", "", "秋季"]);
  const find = () => post({ ...query, mode: "buyer", buyerId: "may" });
  const first = find().orders[0];
  assert.ok(first.orderId && first.version);
  [sheet.rows[1], sheet.rows[2]] = [sheet.rows[2], sheet.rows[1]];
  const edit = { ...login, username: "harrison", action: "update_order", orderId: first.orderId,
    version: first.version, name: "吊飾新版", quantity: "3", amount: "700.25", deposit: "120.10", balance: "1", note: "管理備註" };
  for (const invalid of [{ quantity: "0" }, { name: "=1+1" }, { note: " =1" }, { deposit: 777 },
    { quantity: undefined }, { amount: undefined }, { deposit: undefined }]) {
    assert.equal(post({ ...edit, ...invalid }).error, "invalid_order");
  }
  assert.equal(post({ ...edit, orderId: "missing" }).error, "order_missing");
  assert.equal(post({ ...edit, password: "bad" }).error, "invalid_credentials");
  assert.equal(sheets.order_logs, undefined);
  assert.equal(post(edit).ok, true);
  assert.equal(post(edit).error, "conflict");
  assert.equal(sheet.rows[1][4], "玩偶");
  assert.deepEqual(sheet.rows[2].slice(0, 13), ["May", "private-code", "2026-10", "open", "吊飾新版", 3,
    700.25, 120.1, 580.15, 2, "track", "自訂", "秋季"]);
  const updated = find().orders[0];
  assert.equal(updated.note, edit.note);
  assert.equal(updated.updatedBy, "Harrison");
  assert.ok(Date.parse(updated.updatedAt));
  assert.equal(updated.orderId, first.orderId);
  const pub = post({ buyerId: "May" });
  assert.equal(pub.orders[0].balance, 580.15);
  assert.doesNotMatch(JSON.stringify(pub), /管理備註|updatedBy|orderId|version|private-code/);
  const cancel = { ...login, action: "cancel_order", orderId: updated.orderId, version: updated.version };
  assert.equal(post({ ...cancel, version: first.version }).error, "conflict");
  assert.equal(post(cancel).ok, true);
  assert.equal(post(cancel).error, "cancelled");
  assert.equal(sheet.rows.length, 3);
  assert.equal(sheet.rows[2][3], "cancelled");
  assert.equal(find().summary.count, 0);
  assert.equal(find().cancelled[0].note, edit.note);
  assert.equal(find().summary.outstanding, 0);
  assert.deepEqual(post({ buyerId: "May" }).orders, []);
  const group = post({ ...query, month: "2026-10" });
  assert.deepEqual(group.summary, { count: 1, amount: 500, deposit: 50, balance: 450, incomplete: false, buyerCount: 1, quantity: 1 });
  assert.equal(group.buyers[0].buyerId, "Amy");
  assert.deepEqual(group.products.map(p => p.name), ["玩偶"]);
  const log = post({ ...cancel, action: "get_order_history" }).events;
  assert.deepEqual(log.map(e => [e.action, e.operator, e.result]), [
    ["cancel_order", "kiki", "applied"], ["update_order", "Harrison", "applied"],
  ]);
  assert.equal(log[0].after.status, "cancelled");
  assert.equal(log[1].before.amount, 300);
  assert.equal(log[1].after.note, edit.note);
  assert.doesNotMatch(JSON.stringify(log), /private-code|track|自訂|password/);
});

test("近期批次依最後登記排序，精準比對不混入追加團或跨月同名團", () => {
  const { post } = fixture();
  const batches = [["2026-10", "秋季"], ["2026-11", "秋季"], ["2026-11", "秋季追加"], ["2026-11", "秋季"]];
  batches.forEach(([month, batchName], i) => {
    assert.equal(post({ ...order, month, batchName, requestId: "r" + i }).ok, true);
  });
  const choices = post({ ...login, action: "get_buyer_suggestions", includeBatches: "true" });
  assert.deepEqual(choices.batches, [
    { month: "2026-11", batchName: "秋季" }, { month: "2026-11", batchName: "秋季追加" },
    { month: "2026-10", batchName: "秋季" },
  ]);
  const filter = { ...query, batchName: "秋季" };
  assert.equal(post(filter).summary.count, 4);
  assert.equal(post({ ...filter, exactBatch: "true" }).summary.count, 3);
  const result = post({ ...filter, exactBatch: "true", month: "2026-11" });
  assert.equal(result.summary.count, 2);
  assert.equal(result.orders[0].createdBy, "kiki");
  assert.ok(Date.parse(result.orders[0].createdAt));
  assert.notEqual(result.orders[0].orderId, result.orders[1].orderId);
});

test("拒絕重複訂單編號與不相容的紀錄表，保留既有資料", () => {
  const { post, sheets } = fixture();
  post(order);
  const find = () => post({ ...query, month: order.month });
  const first = find().orders[0];
  const cancel = { ...login, action: "cancel_order", orderId: first.orderId, version: first.version };
  sheets.orders.rows.push([...sheets.orders.rows[1]]);
  assert.equal(post(cancel).error, "order_schema");
  sheets.orders.rows.pop();
  sheets.order_logs = sheets.admins;
  assert.equal(post(cancel).error, "log_schema");
  assert.equal(find().orders[0].status, "open");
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
  assert.deepEqual(sheets.orders.writes, [[1, 12, 1, 7], [2, 1, 6, 18]]);
  assert.equal(new Set(sheets.orders.rows.slice(1).map(row => row[12])).size, 6);
  assert.equal(sheets.orders.rows[0][11], "batchName");
  assert.deepEqual(sheets.orders.formatCalls.filter(call => call[1] === 3), [[2, 3, 6, 1, "@"]]);
  assert.deepEqual(sheets.orders.rows.slice(1).map(row => row.slice(0, 11)), ["Alice", "小白", "007"].flatMap(id => [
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

const query = { ...login, action: "query_orders", mode: "batch" };

test("買家建議只讀 A 欄，忽略大小寫與空列，保留首次寫法並按最近出現排序", () => {
  const { post, sheets } = fixture();
  const params = { ...login, action: "get_buyer_suggestions" };
  const sheet = sheets.orders;
  sheet.rows.push([" Kiki ", "secret"], [123, "private"], [" kIKI"], [""], ["小白"], [" "]);
  assert.equal(post({ ...params, password: "" }).error, "invalid_credentials");
  assert.deepEqual(sheet.reads, []);
  const result = post(params);
  assert.deepEqual(sheet.reads, [[1, 1, 7, 1]]);
  assert.deepEqual(result.buyers, [
    { buyerId: "小白", count: 1 }, { buyerId: "Kiki", count: 2 }, { buyerId: "123", count: 1 },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /secret|private|password_hash|verify_code/);
  sheet.rows[0][0] = "verify_code";
  assert.equal(post(params).error, "order_schema");
});

test("未授權或空白查詢不回傳任何訂單，買家查詢不外洩驗證碼、備註與物流", () => {
  const { post, sheets } = fixture();
  sheets.orders.rows.push(["KiKi", "private-code", "2026-11", "closed", "吊飾", 2, 100, 40, 60, 3, "private-tracking", "private-note"]);
  sheets.orders.rows.push([" kiki ", "", "2026-12", "open", "玩偶", 1, 220.3, 20.1, 200.2]);
  sheets.orders.rows.push(["Kiki2", "", "2026-12", "open", "不相關商品", 2, 300, 100, 200]);
  for (const filters of [{}, { mode: "buyer", buyerId: " " }, { mode: "all" }, { month: "2026-99" }]) {
    assert.equal(post({ ...query, ...filters }).error, "invalid_filter");
  }
  const params = { ...query, mode: "buyer", buyerId: " KIKI " };
  assert.deepEqual(post({ ...params, password: "" }).orders, []);
  const report = post(params);
  assert.equal(report.buyerId, "KiKi");
  assert.deepEqual(report.summary, { count: 2, amount: 320.3, deposit: 60.1, balance: 260.2, outstanding: 200.2, incomplete: false });
  assert.deepEqual(report.orders.map(o => o.status), ["open", "closed"]);
  assert.doesNotMatch(JSON.stringify(report), /private-|不相關商品|password_hash|verify_code|tracking/);
  assert.equal(post({ ...params, buyerId: "無人" }).summary.count, 0);
});

test("傳統 11 欄舊訂單可用月份查詢，日期序號與文字同月，首次查詢只補一次編號", () => {
  const { post, sheets } = fixture();
  const serial = (Date.UTC(2026, 11, 1) - Date.UTC(1899, 11, 30)) / 86400000;
  sheets.orders.rows.push(["A", "", serial, "open", "吊飾", 1, 10, 0, 10, 0, ""]);
  sheets.orders.rows.push(["B", "", "2026-12", "open", "吊飾", 2, 30, 10, 20, 0, ""]);
  assert.equal(post({ ...query, month: "2026-12" }).summary.quantity, 3);
  assert.equal(post({ ...query, batchName: "舊團" }).summary.count, 0);
  assert.equal(sheets.orders.rows[0][12], "orderId");
  assert.deepEqual(sheets.orders.writes, [[1, 12, 1, 7], [2, 13, 2, 1]]);
});

test("保留其他欄位，跨買家同品項加總，批次和月份可交集篩選，買家忽略大小寫去重", () => {
  const { post, sheets } = fixture();
  const sheet = sheets.orders;
  sheet.rows[0].push("原備註");
  sheet.rows.push(["B", "", "2026-12", "open", "其他", 1, 20, 10, 10, 0, "", "原始內容"]);
  const named = { ...batch, batchName: " 12/18 吉伊卡哇 " };
  const result = post(named);
  assert.equal(result.summary.batchName, "12/18 吉伊卡哇");
  assert.deepEqual(post(named), result);
  assert.equal(sheet.rows[1][11], "原始內容");
  assert.deepEqual(sheet.rows[0].slice(11), ["原備註", "batchName", "orderId", "createdAt", "createdBy", "updatedAt", "updatedBy", "adminNote"]);
  assert.deepEqual(sheet.writes, [[1, 13, 1, 7], [2, 14, 1, 1], [3, 1, 6, 19]]);
  assert.equal(sheet.formats.get("8,13"), "@");
  assert.equal(post({ ...order, buyerId: "alice", month: "2026-12", name: "吊飾", batchName: named.batchName }).ok, true);
  assert.equal(post({ ...order, month: "2025-12", batchName: named.batchName }).ok, true);
  const report = post({ ...query, batchName: "吉伊", month: "2026-12" });
  assert.deepEqual(report.products, [{ name: "吊飾", quantity: 8, amount: 1521.2 }, { name: "玩偶", quantity: 3, amount: 600 }]);
  assert.deepEqual(report.summary, { count: 7, amount: 2121.2, deposit: 220.4, balance: 1900.8, buyerCount: 3, quantity: 11, incomplete: false });
  const alice = report.buyers[0];
  assert.equal(alice.buyerId, "Alice");
  assert.equal(alice.items.length, 3);
  assert.deepEqual([alice.amount, alice.deposit, alice.balance], [1080.6, 180.2, 900.4]);
  assert.equal(post({ ...query, batchName: "吉伊" }).summary.count, 8);
  assert.equal(post({ ...query, month: "2026-12" }).summary.count, 8);
  assert.doesNotMatch(JSON.stringify(report), /原始內容|其他|verify_code|tracking/);
  assert.equal(post({ buyerId: "alice" }).orders[0].batchName, undefined);
});

test("批次名稱不得寫入公式，辨識既有中文欄名，重複表頭時拒絕寫入", () => {
  const { post, sheets } = fixture();
  assert.equal(post({ ...order, batchName: " =1+1" }).error, "invalid_batch");
  sheets.orders.rows[0].push("開團名稱／批次");
  assert.equal(post({ ...order, batchName: "A" }).ok, true);
  assert.equal(post({ ...order, batchName: "B" }).ok, true);
  assert.equal(sheets.orders.rows[2][11], "B");
  assert.equal(post({ ...query, batchName: "a" }).summary.count, 1);
  sheets.orders.rows[0].push("batchName");
  assert.equal(post({ ...order, batchName: "C" }).error, "order_schema");
  assert.equal(sheets.orders.rows.length, 3);
});
