"use strict";

function accessKey(mode, operation) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("genki.admin", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("keys");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction("keys", mode);
        const result = operation(tx.objectStore("keys"));
        tx.oncomplete = () => resolve(result.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

// 草稿獨立於登入憑證，登出或改密碼後仍可在同一瀏覽器還原。
async function openDraftCipher(storageKey) {
  const loadKey = () => accessKey("readonly", store => store.get(storageKey));
  let key = await loadKey();
  if (!key) {
    key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    try {
      await accessKey("readwrite", store => store.add(key, storageKey));
    } catch (error) {
      // 兩個分頁首次同時開啟，沿用先寫入的金鑰，避免覆蓋。
      key = await loadKey();
      if (!key) throw error;
    }
  }

  const encoder = new TextEncoder();
  const algorithm = { name: "AES-GCM", additionalData: encoder.encode(storageKey) };
  return {
    async encrypt(text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt({ ...algorithm, iv }, key, encoder.encode(text));
      return JSON.stringify({ version: 1, iv: Array.from(iv), cipher: Array.from(new Uint8Array(bytes)) });
    },
    async decrypt(raw) {
      const record = JSON.parse(raw);
      if (record?.version !== 1 || !Array.isArray(record.iv) || record.iv.length !== 12 ||
          !Array.isArray(record.cipher)) throw new Error("Invalid encrypted draft");
      const iv = Uint8Array.from(record.iv);
      const bytes = await crypto.subtle.decrypt({ ...algorithm, iv }, key, Uint8Array.from(record.cipher));
      return new TextDecoder().decode(bytes);
    },
  };
}

// 每次寫入產生獨立金鑰。工作階段沿用既有的金鑰名稱，記住密碼使用另一組前綴。
function createCredentialStore(storageKey, keyPrefix = "") {
  const encoder = new TextEncoder();

  function read() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return null;
      const record = JSON.parse(raw);
      if (typeof record?.id === "string" && record.id && typeof record.username === "string" &&
          Array.isArray(record.iv) && record.iv.length === 12 && Array.isArray(record.cipher)) return record;
    } catch { /* 瀏覽器限制或紀錄損壞，回到登入頁 */ }
    try { localStorage.removeItem(storageKey); } catch { /* 停用儲存時只在記憶體計時 */ }
    return null;
  }

  function remove(record = read()) {
    if (!record?.id) return;
    try {
      if (read()?.id === record.id) localStorage.removeItem(storageKey);
    } catch { /* 儲存權限可能已被關閉 */ }
    accessKey("readwrite", store => store.delete(keyPrefix + record.id)).catch(() => {});
  }

  function algorithm(record) {
    return { name: "AES-GCM", iv: Uint8Array.from(record.iv), additionalData: encoder.encode(keyPrefix + record.username) };
  }

  async function save({ username, password }, metadata = {}) {
    const previous = read();
    const record = { ...metadata, username };
    try {
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      record.id = crypto.randomUUID();
      record.iv = Array.from(crypto.getRandomValues(new Uint8Array(12)));
      const bytes = await crypto.subtle.encrypt(algorithm(record), key, encoder.encode(password));
      record.cipher = Array.from(new Uint8Array(bytes));
      await accessKey("readwrite", store => store.put(key, keyPrefix + record.id));
      localStorage.setItem(storageKey, JSON.stringify(record));
      return record;
    } catch (error) {
      remove(record);
      throw error;
    } finally {
      remove(previous);
    }
  }

  async function decrypt(record) {
    const key = await accessKey("readonly", store => store.get(keyPrefix + record.id));
    const bytes = await crypto.subtle.decrypt(algorithm(record), key, Uint8Array.from(record.cipher));
    return new TextDecoder().decode(bytes);
  }

  return { read, remove, save, decrypt };
}

function createAdminSession(onEnd) {
  const storageKey = "genki.admin.session";
  const credentials = createCredentialStore(storageKey);
  const idleLimit = 30 * 60 * 1000;
  let active = null;
  let timer;

  function clear() {
    clearTimeout(timer);
    credentials.remove(active);
    active = null;
  }

  function expired(record) {
    const age = Date.now() - record.lastActiveAt;
    return !Number.isSafeInteger(record.lastActiveAt) || age < 0 || age >= idleLimit;
  }

  // 先檢查期限才接受新活動，避免背景分頁計時器暫停後，第一個點擊復活過期登入。
  function check() {
    if (!active) return false;
    const current = active.id ? credentials.read() : active;
    const changed = current?.id !== active.id;
    const idle = expired(changed ? active : current);
    if (changed || idle) {
      onEnd(idle ? "已閒置 30 分鐘，請重新登入。" : "登入狀態已變更，請重新登入。");
      return false;
    }
    active = current;
    return true;
  }

  function schedule() {
    clearTimeout(timer);
    if (check()) timer = setTimeout(schedule, active.lastActiveAt + idleLimit - Date.now());
  }

  function touch() {
    if (!check()) return;
    const now = Date.now();
    if (active.lastActiveAt === now) return;
    active.lastActiveAt = now;
    if (active.id) {
      try { localStorage.setItem(storageKey, JSON.stringify(active)); }
      catch { onEnd("無法更新登入狀態，請重新登入。"); }
    }
    // 原計時器到期時會按最新時間重排，不必在每次捲動時重設。
  }

  for (const type of ["pointerdown", "keydown", "touchstart", "scroll", "input"]) {
    document.addEventListener(type, touch, { capture: true, passive: true });
  }
  window.addEventListener("storage", event => {
    if (event.key === storageKey || event.key === null) check();
  });
  window.addEventListener("pageshow", check);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);

  async function start(account, features) {
    try {
      active = await credentials.save(account, { ...features, lastActiveAt: Date.now() });
    } catch {
      active = { lastActiveAt: Date.now() };
    }
    schedule();
    return Boolean(active?.id);
  }

  async function restore() {
    const record = credentials.read();
    if (!record) return null;
    if (expired(record)) {
      credentials.remove(record);
      onEnd("已閒置 30 分鐘，請重新登入。");
      return null;
    }
    try {
      const password = await credentials.decrypt(record);
      active = record;
      schedule();
      if (active) return { ...record, password };
    } catch {
      credentials.remove(record);
      onEnd("無法恢復登入狀態，請重新登入。");
    }
    return null;
  }

  return { start, restore, check, clear };
}
