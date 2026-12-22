// Hàm DOM dùng chung cho content script: tìm xuyên shadow DOM, chờ phần tử,
// điền ô nhập kiểu React/Polymer, tìm nút theo chữ.
(function (root) {
  'use strict';

  // Khi tab chạy nền (document.hidden), Chrome làm chậm setTimeout (có khi 1 phút/lần).
  // Lúc đó nhờ side panel (không bị làm chậm) đếm giờ hộ; panel đóng thì quay về setTimeout.
  const sleep = (ms) => new Promise((resolve) => {
    let done = false;
    const fin = () => { if (!done) { done = true; resolve(); } };
    if (document.hidden && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) {
      try { chrome.runtime.sendMessage({ type: 'ytchSleep', ms }).then(fin, () => setTimeout(fin, ms)); }
      catch (e) { setTimeout(fin, ms); }
    } else setTimeout(fin, ms);
  });

  // Firefox (Xray) chỉ cho content script thấy shadow root của trang qua openOrClosedShadowRoot.
  const shadowOf = (el) => (el && (el.openOrClosedShadowRoot || el.shadowRoot)) || null;

  // querySelectorAll xuyên qua các shadow root đang mở.
  function qsaDeep(selector, base) {
    base = base || document;
    const out = [];
    const seen = new Set();
    const walk = (node) => {
      if (!node) return;
      try { node.querySelectorAll(selector).forEach((el) => { if (!seen.has(el)) { seen.add(el); out.push(el); } }); } catch (e) { return; }
      for (const el of node.querySelectorAll('*')) { const sr = shadowOf(el); if (sr) walk(sr); }
    };
    walk(base);
    { const sr = shadowOf(base); if (sr) walk(sr); }
    return out;
  }

  // Thử lần lượt danh sách selector, trả về các phần tử của selector đầu tiên có kết quả.
  function qsaAny(list, base) {
    for (const s of [].concat(list)) {
      const r = qsaDeep(s, base);
      if (r.length) return r;
    }
    return [];
  }
  function qsAny(list, base) { return qsaAny(list, base)[0] || null; }
  // Gộp kết quả của mọi selector (không dừng ở cái đầu tiên).
  function qsaAll(list, base) {
    const set = new Set();
    for (const s of [].concat(list)) qsaDeep(s, base).forEach((e) => set.add(e));
    return [...set];
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function textOf(el) {
    if (!el) return '';
    const t = (el.innerText != null && el.innerText !== '' ? el.innerText : el.textContent) || '';
    return clean(t).replace(/[ \t ]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  }
  // Chữ trên trang có thể ở dạng dấu tách rời (NFD) hoặc kèm ký tự vô hình (zero-width) → regex không khớp.
  // Đưa về dạng chuẩn NFC, bỏ ký tự vô hình, đổi khoảng trắng cứng thành dấu cách trước khi so.
  function clean(t) {
    return String(t || '').normalize('NFC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '').replace(/\u00a0/g, ' ');
  }
  function labelOf(el) {
    return clean(textOf(el) || el.getAttribute('aria-label') || el.value || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  }

  // Xét chính nút và các lớp vỏ của nó (ytcp-button > div > ytcp-button-shape > button): đi lên chừng nào
  // lớp cha vẫn chỉ chứa đúng chữ của nút; gặp khung lớn hơn (hộp thoại, chân hộp…) thì dừng.
  function isDisabled(el) {
    const own = labelOf(el);
    let n = el;
    for (let i = 0; i < 6 && n && n.getAttribute; i++) {
      if (n.disabled || n.getAttribute('aria-disabled') === 'true' || n.hasAttribute('disabled')) return true;
      const p = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      if (!p || !p.getAttribute || /^(dialog|form|body|html)$/i.test(p.tagName) || /dialog/i.test(p.tagName)) break;
      if (labelOf(p) !== own) break;
      n = p;
    }
    return false;
  }

  // Chờ fn() trả về giá trị truthy.
  async function waitFor(fn, opts) {
    opts = opts || {};
    const timeout = opts.timeout || 15000;
    const interval = opts.interval || 250;
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < timeout) {
      try { last = fn(); if (last) return last; } catch (e) { /* thử lại */ }
      await sleep(interval);
    }
    if (opts.optional) return null;
    throw new Error(opts.what ? ('Hết giờ chờ: ' + opts.what) : 'Hết giờ chờ phần tử');
  }

  // Phần tử sâu nhất tại điểm (x, y), xuyên shadow DOM.
  function deepPoint(x, y) {
    let e = document.elementFromPoint(x, y);
    while (e && shadowOf(e)) {
      const inner = shadowOf(e).elementFromPoint(x, y);
      if (!inner || inner === e) break;
      e = inner;
    }
    return e;
  }
  function parentOf(n) { return n && (n.parentElement || (n.getRootNode && n.getRootNode().host) || null); }
  function composedInside(d, e) {
    for (let n = e; n; n = parentOf(n)) if (n === d) return true;
    return false;
  }
  function centerOf(el) {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }

  // Bấm như người: bấm vào phần tử nằm trên cùng tại giữa nút (nút YouTube thường có lớp con phủ lên
  // để nhận cú bấm), đủ chuỗi sự kiện chuột, và đúng MỘT sự kiện click (tránh bấm 2 lần = bật rồi tắt).
  // direct: bấm thẳng vào el (dùng khi thử lớp vỏ ngoài).
  function click(el, { direct = false } = {}) {
    if (!el) throw new Error('Không có phần tử để bấm');
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* bỏ qua */ }
    const { x, y } = centerOf(el);
    let target = el;
    if (!direct) { const top = deepPoint(x, y); if (top && composedInside(el, top)) target = top; }
    const base = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y };
    const ptr = Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true }, base);
    target.dispatchEvent(new PointerEvent('pointerover', ptr));
    target.dispatchEvent(new MouseEvent('mouseover', base));
    target.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ button: 0, buttons: 1 }, ptr)));
    target.dispatchEvent(new MouseEvent('mousedown', Object.assign({ button: 0, buttons: 1, detail: 1 }, base)));
    target.dispatchEvent(new PointerEvent('pointerup', Object.assign({ button: 0, buttons: 0 }, ptr)));
    target.dispatchEvent(new MouseEvent('mouseup', Object.assign({ button: 0, buttons: 0, detail: 1 }, base)));
    target.dispatchEvent(new MouseEvent('click', Object.assign({ button: 0, buttons: 0, detail: 1 }, base)));
    return target;
  }

  // Mô tả 1 phần tử để ghi nhật ký chẩn đoán: tag#id.class[role][aria-…].
  function describe(el) {
    if (!el || !el.tagName) return String(el);
    let s = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '');
    const cls = (typeof el.className === 'string' ? el.className : '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
    if (cls.length) s += '.' + cls.join('.');
    for (const a of ['role', 'aria-disabled', 'disabled', 'aria-checked', 'aria-selected', 'aria-pressed', 'selected', 'checked', 'active', 'tabindex']) {
      if (el.hasAttribute && el.hasAttribute(a)) s += '[' + a + (el.getAttribute(a) ? '=' + el.getAttribute(a) : '') + ']';
    }
    if (shadowOf(el)) s += '{shadow}';
    return s;
  }
  // Chuỗi từ phần tử lên các lớp cha (xuyên shadow DOM).
  function describeChain(el, depth) {
    const out = [];
    for (let n = el, i = 0; n && i < (depth || 6); n = parentOf(n), i++) out.push(describe(n));
    return out.join(' < ');
  }

  // Điền ô input/textarea (gọi setter gốc để React/Polymer nhận) hoặc contenteditable.
  // KHÔNG focus và KHÔNG "gõ" (execCommand): trên Mac, Chrome coi đó là đang gõ phím và ẩn con trỏ chuột.
  // Chỉ khi gán thẳng không ăn (ô contenteditable không nhận) mới dùng cách gõ làm phương án cuối.
  function setValue(el, value) {
    if (!el) throw new Error('Không có ô để điền');
    const want = String(value).replace(/\n\s*\n+/g, '\n').trim();
    if (el.isContentEditable) {
      el.innerText = value;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: value, inputType: 'insertText' }));
      if (textOf(el) !== want && document.execCommand) {
        el.focus && el.focus();
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges(); sel.addRange(range);
        document.execCommand('insertText', false, value);
      }
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : (el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype);
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('blur', { bubbles: false, composed: true }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  function valueOf(el) {
    if (!el) return '';
    return el.isContentEditable ? textOf(el) : (el.value || '');
  }

  // Tìm nút hiển thị có chữ khớp regex. Lấy phần tử sâu nhất (tránh khớp cả khối cha).
  function findButton(base, selList, re, { includeDisabled = false } = {}) {
    const cands = qsaAll(selList, base).filter((el) => isVisible(el) && re.test(labelOf(el)) && (includeDisabled || !isDisabled(el)));
    // ưu tiên phần tử không chứa phần tử khớp khác
    const leaf = cands.filter((el) => !cands.some((o) => o !== el && el.contains(o)));
    return (leaf.length ? leaf : cands)[0] || null;
  }

  // Dòng log ngắn cho side panel.
  function brief(el) {
    if (!el) return '(null)';
    return (el.tagName || '').toLowerCase() + (el.id ? '#' + el.id : '') + ' "' + labelOf(el).slice(0, 60) + '"';
  }

  root.YTCH = Object.assign(root.YTCH || {}, {
    dom: { clean, sleep, qsaDeep, qsaAny, qsAny, qsaAll, isVisible, textOf, labelOf, isDisabled, waitFor, click, setValue, valueOf, findButton, brief, deepPoint, parentOf, composedInside, centerOf, describe, describeChain },
  });
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
