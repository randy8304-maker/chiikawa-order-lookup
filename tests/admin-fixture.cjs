const { createHash, randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

function makeSheet(rows = []) {
  const formats = new Map();
  const reads = [], writes = [], formatCalls = [];
  let maxRows = 5, maxColumns = 26;
  return {
    rows,
    formats,
    reads, writes, formatCalls,
    getMaxRows: () => Math.max(maxRows, rows.length),
    getLastColumn: () => Math.max(0, ...rows.map(row => row.length)),
    getMaxColumns: () => maxColumns,
    insertColumnsAfter(column, count) {
      assert.equal(column, maxColumns);
      maxColumns += count;
    },
    insertRowsAfter(row, count) {
      assert.equal(row, Math.max(maxRows, rows.length));
      maxRows = row + count;
    },
    getLastRow: () => rows.length,
    getDataRange: () => ({ getValues: () => rows.map(row => [...row]) }),
    getRange(row, column, height, width) {
      return {
        getValues() {
          reads.push([row, column, height, width]);
          return rows.slice(row - 1, row - 1 + height).map(r => r.slice(column - 1, column - 1 + width));
        },
        setNumberFormat(format) {
          formatCalls.push([row, column, height, width, format]);
          for (let i = 0; i < height; i++) {
            for (let j = 0; j < width; j++) formats.set([row + i, column + j].join(","), format);
          }
          return this;
        },
        setValues(values) {
          assert.ok(row + height - 1 <= Math.max(maxRows, rows.length));
          assert.ok(column + width - 1 <= maxColumns);
          writes.push([row, column, height, width]);
          assert.equal(values.length, height);
          values.forEach((cells, i) => {
            assert.equal(cells.length, width);
            const target = rows[row - 1 + i] ??= [];
            cells.forEach((value, j) => { target[column - 1 + j] = value; });
          });
        },
      };
    },
  };
}

module.exports = function adminFixture(settings = {}) {
  const headers = ["buyerId", "verify_code", "month", "status", "name", "quantity",
    "amount", "deposit", "balance", "stage", "tracking"];
  const sheets = { orders: makeSheet([headers]) };
  const book = {
    getSheetByName: name => sheets[name],
    insertSheet(name) {
      assert.ok(lock.held);
      assert.ok(!sheets[name]);
      sheets[name] = makeSheet();
      return sheets[name];
    },
  };
  const lock = {
    held: false,
    tryLock() {
      if (this.held) return false;
      this.held = true;
      return true;
    },
    hasLock: () => lock.held,
    releaseLock: () => { lock.held = false; },
  };
  const cache = new Map();
  const stats = { opens: 0 };
  const mail = [];
  let now = Date.now();
  const context = vm.createContext({
    Date: class extends Date {
      static now() { return now; }
      constructor(...args) { super(...(args.length ? args : [now])); }
    },
    MailApp: {
      sendEmail(to, subject, body) {
        assert.ok(lock.held);
        if (stats.failMail) throw new Error("Mail unavailable");
        mail.push({ to, subject, body });
      },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperties: () => settings }) },
    LockService: { getScriptLock: () => lock },
    SpreadsheetApp: { openById() { stats.opens++; return book; }, flush: () => assert.ok(lock.held) },
    CacheService: { getScriptCache: () => ({
      get: key => cache.get(key),
      put: (key, val) => cache.set(key, val),
      removeAll: keys => keys.forEach(key => cache.delete(key)),
    }) },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: text => ({ setMimeType(type) {
        assert.equal(type, "application/json");
        return JSON.parse(text);
      } }),
    },
    Utilities: {
      getUuid: randomUUID,
      DigestAlgorithm: { SHA_256: "sha256" },
      Charset: { UTF_8: "utf8" },
      computeDigest: (algorithm, text, charset) => Array.from(new Int8Array(createHash(algorithm).update(text, charset).digest())),
    },
  });
  vm.runInContext(readFileSync(path.join(__dirname, "../google-apps-script/Code.gs"), "utf8"), context);
  return { sheets, lock, cache, stats, mail, advance: ms => { now += ms; },
    post: parameter => context.doPost({ parameter }) };
};
