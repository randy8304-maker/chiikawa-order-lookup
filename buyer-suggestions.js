"use strict";

// 建議、標籤和實際送出的買家名單共用相同的分隔與去重規則。
const buyerSeparator = /[\r\n,，/、]/;

function buyerIdsFrom(text) {
  const unique = new Map();
  for (const raw of text.split(buyerSeparator)) {
    const id = raw.trim();
    if (id && !unique.has(id.toLowerCase())) unique.set(id.toLowerCase(), id);
  }
  return unique;
}

// 一次登入只載入一份名單。各欄位獨立維護游標、選項和鍵盤焦點。
function setupBuyerSuggestions(...fields) {
  const cache = new Map();
  let ranked = [];
  let generation = 0;
  const pickers = fields.map(field => bindSuggestions(field, () => ranked));

  function rank() {
    // 前五個位置優先顯示近期買家，其他位置依出現次數排序，同次數以近期優先。
    const recent = Array.from(cache.values()).reverse();
    ranked = recent.slice(0, 5).concat(recent.slice(5).sort((a, b) => b.count - a.count));
    for (const picker of pickers) picker.refreshIfOpen();
  }

  async function load(request) {
    const current = ++generation;
    try {
      const { buyers } = await request;
      if (current !== generation || !Array.isArray(buyers)) return;
      // 等候回應期間可能已完成登單，保留這些較新的 ID。
      const added = Array.from(cache.values());
      cache.clear();
      for (const { buyerId, count } of buyers.reverse()) {
        const key = buyerId.toLowerCase();
        cache.set(key, { key, buyerId, count });
      }
      for (const buyer of added) {
        const existing = cache.get(buyer.key);
        cache.delete(buyer.key);
        cache.set(buyer.key, existing ? { ...existing, count: existing.count + buyer.count } : buyer);
      }
      rank();
    } catch {
      // 舊版後端或網路異常時仍可手動登單。
    }
  }

  function record({ buyerIds, items }) {
    for (const id of buyerIds) {
      const key = id.toLowerCase();
      const buyer = cache.get(key) || { key, buyerId: id, count: 0 };
      buyer.count += items.length;
      cache.delete(key);
      cache.set(key, buyer);
    }
    rank();
  }

  function close() {
    for (const picker of pickers) picker.close();
  }

  function reset() {
    generation++;
    close();
    cache.clear();
    ranked = [];
  }

  return { load, record, close, reset };
}

function setupBatchSuggestions(...fields) {
  let recent = [];
  let generation = 0;
  const pickers = fields.map(({ form, menu, exact }) => {
    const { month, batchName: input } = form.elements;
    return bindSuggestions({
      input, menu, batch: true,
      onSelect(option) {
        month.value = option.month;
        if (exact) exact.checked = true;
        // 兩欄都帶入後才儲存草稿或清除過期的查詢結果。
        month.dispatchEvent(new Event("input", { bubbles: true }));
      },
    }, () => recent.filter(item => !exact || !month.value || month.value === item.month));
  });
  function merge(batches) {
    const seen = new Set();
    recent = batches.filter(b => b.month && b.batchName).map(b => ({
      month: b.month, batchName: b.batchName, key: b.batchName.toLowerCase(),
    })).filter(b => {
      const id = b.month + ":" + b.key;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    for (const picker of pickers) picker.refreshIfOpen();
  }
  function close() { for (const picker of pickers) picker.close(); }
  return {
    close,
    reset() { generation++; close(); recent = []; },
    record({ month, batchName }) { if (batchName) merge([{ month, batchName }, ...recent]); },
    async load(request) {
      const token = ++generation;
      try {
        const { batches } = await request;
        if (generation === token && Array.isArray(batches)) merge([...recent, ...batches]);
      } catch { /* 建議清單載入失敗時保留手動輸入 */ }
    },
  };
}

function bindSuggestions({ input, menu, onSelect, batch = false }, getRanked) {
  const single = input.tagName === "INPUT";
  let matches = [];
  let active = -1;
  let caret = -1;
  let listening = false;
  let composing = false;

  function close() {
    listening = false;
    menu.hidden = true;
    menu.replaceChildren();
    matches = [];
    active = -1;
    caret = -1;
    input.removeAttribute("aria-activedescendant");
    if (single) input.setAttribute("aria-expanded", "false");
  }

  function segment() {
    const text = input.value;
    let start = input.selectionStart;
    let end = start;
    while (start > 0 && !buyerSeparator.test(text[start - 1])) start--;
    while (end < text.length && !buyerSeparator.test(text[end])) end++;
    return { start, end, key: text.slice(start, end).trim().toLowerCase() };
  }

  function appendOptions() {
    const first = menu.childElementCount;
    const fragment = document.createDocumentFragment();
    for (let i = first; i < Math.min(matches.length, first + 40); i++) {
      const buyer = matches[i];
      const option = document.createElement("li");
      option.id = menu.id + "-option-" + i;
      option.dataset.index = i;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.setAttribute("aria-setsize", matches.length);
      option.setAttribute("aria-posinset", i + 1);
      const name = document.createElement("span");
      name.textContent = batch ? buyer.batchName : buyer.buyerId;
      const count = document.createElement("small");
      count.textContent = batch ? buyer.month : buyer.count + " 筆";
      option.append(name, count);
      fragment.append(option);
    }
    menu.append(fragment);
  }

  function refresh() {
    close();
    if (composing || document.activeElement !== input || input.selectionStart !== input.selectionEnd) return;
    listening = true;
    caret = input.selectionStart;
    const key = single ? input.value.trim().toLowerCase() : segment().key;
    const selected = single ? null : buyerIdsFrom(input.value);
    const contains = [];
    for (const buyer of getRanked()) {
      if (selected?.has(buyer.key)) continue;
      if (single && !batch && buyer.key === key) matches.unshift(buyer);
      else if (buyer.key.startsWith(key)) matches.push(buyer);
      else if (buyer.key.includes(key)) contains.push(buyer);
      if (!key && matches.length === 10) break;
    }
    matches = matches.concat(contains);
    if (!matches.length) return;
    appendOptions();
    menu.hidden = false;
    if (single) input.setAttribute("aria-expanded", "true");
    menu.scrollTop = 0;
  }

  function choose(index) {
    const buyer = matches[index];
    if (!buyer) return;
    if (single) {
      input.value = batch ? buyer.batchName : buyer.buyerId;
      close();
      onSelect(buyer);
      return;
    }
    const { start, end } = segment();
    input.setRangeText(buyer.buyerId + "\n", start, end, "end");
    input.focus({ preventScroll: true });
    if (input.selectionStart === input.value.length) input.scrollTop = input.scrollHeight;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function highlight(index) {
    if (active >= 0) menu.children[active].setAttribute("aria-selected", "false");
    active = index;
    while (active >= menu.childElementCount) appendOptions();
    const option = menu.children[active];
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    // 只捲動下拉清單，不連帶捲動主頁。
    if (option.offsetTop < menu.scrollTop) menu.scrollTop = option.offsetTop;
    const bottom = option.offsetTop + option.offsetHeight;
    if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }

  menu.addEventListener("scroll", () => {
    if (menu.childElementCount < matches.length && menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 80) {
      appendOptions();
    }
  });
  menu.addEventListener("mousedown", event => {
    if (event.target.closest('[role="option"]')) event.preventDefault();
  });
  menu.addEventListener("click", event => {
    const option = event.target.closest('[role="option"]');
    if (option) choose(Number(option.dataset.index));
  });
  for (const type of ["focus", "click", "input", "compositionend"]) {
    input.addEventListener(type, () => {
      if (type === "focus" || type === "compositionend") composing = false;
      refresh();
    });
  }
  input.addEventListener("compositionstart", () => {
    composing = true;
    close();
  });
  input.addEventListener("selectionchange", () => {
    if (listening && (input.selectionStart !== caret || input.selectionEnd !== caret)) refresh();
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (event.key === "Escape" || event.key === "Tab") {
      close();
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "Enter" && matches.length && ((single && !batch) || active >= 0)) {
      event.preventDefault();
      choose(active < 0 ? 0 : active);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && matches.length) {
      event.preventDefault();
      const down = event.key === "ArrowDown";
      highlight(active < 0 ? (down ? 0 : matches.length - 1) :
        (active + (down ? 1 : -1) + matches.length) % matches.length);
    }
  });
  for (const type of ["pointerdown", "focusin"]) {
    document.addEventListener(type, event => {
      if (listening && event.target !== input && !menu.contains(event.target)) close();
    });
  }

  return { close, refreshIfOpen() { if (listening) refresh(); } };
}
