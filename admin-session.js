"use strict";

// 現有 API 每次操作都需要密碼。工作階段只保存密文，與使用者選填的記住密碼分開。
function createAdminSession(onEnd) {
  const storageKey = "genki.admin.session";
  const idleLimit = 30 * 60 * 1000;
  const encoder = new TextEncoder();
  let active = null;
  let timer;

  // 每次登入產生一把不可匯出的金鑰，讓同源的後台分頁可在期限內恢復登入。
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

  function remove(record) {
    if (!record?.id) return;
    try {
      if (read()?.id === record.id) localStorage.removeItem(storageKey);
    } catch { /* 儲存權限可能已被關閉 */ }
    accessKey("readwrite", store => store.delete(record.id)).catch(() => {});
  }

  function clear() {
    clearTimeout(timer);
    remove(active);
    active = null;
  }

  function expired(record) {
    const age = Date.now() - record.lastActiveAt;
    return !Number.isSafeInteger(record.lastActiveAt) || age < 0 || age >= idleLimit;
  }

  // 先檢查期限才接受新活動，避免背景分頁計時器暫停後，第一個點擊復活過期登入。
  function check() {
    if (!active) return false;
    const current = active.id ? read() : active;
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

  function algorithm(record) {
    return { name: "AES-GCM", iv: Uint8Array.from(record.iv), additionalData: encoder.encode(record.username) };
  }

  async function start({ username, password }, features) {
    const record = { username, ...features, lastActiveAt: Date.now() };
    const previous = read();
    try {
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      record.id = crypto.randomUUID();
      record.iv = Array.from(crypto.getRandomValues(new Uint8Array(12)));
      record.cipher = Array.from(new Uint8Array(await crypto.subtle.encrypt(algorithm(record), key, encoder.encode(password))));
      await accessKey("readwrite", store => store.put(key, record.id));
      localStorage.setItem(storageKey, JSON.stringify(record));
      active = record;
    } catch {
      remove(record);
      active = { lastActiveAt: Date.now() };
    }
    remove(previous);
    schedule();
    return Boolean(active?.id);
  }

  async function restore() {
    const record = read();
    if (!record) return null;
    if (expired(record)) {
      remove(record);
      onEnd("已閒置 30 分鐘，請重新登入。");
      return null;
    }
    try {
      const key = await accessKey("readonly", store => store.get(record.id));
      const bytes = await crypto.subtle.decrypt(algorithm(record), key, Uint8Array.from(record.cipher));
      active = record;
      schedule();
      if (active) return { ...record, password: new TextDecoder().decode(bytes) };
    } catch {
      remove(record);
      onEnd("無法恢復登入狀態，請重新登入。");
    }
    return null;
  }

  return { start, restore, check, clear };
}
