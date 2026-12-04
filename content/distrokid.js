// Content script cho distrokid.com: đọc danh sách bài (menu chọn bài), đọc các URL đã allowlist,
// điền một URL + chọn bài rồi bấm DONE. Hộp confirm() của trang được side panel "mở khoá" một lần
// (chạy ở MAIN world) ngay trước khi bấm — sau khi người dùng đã xác nhận cả danh sách.
(function () {
  'use strict';
  if (window.__ytchDistrokid) return;
  window.__ytchDistrokid = true;

  const { SEL, dom, parseCatalogOption, videoIdFromUrl, fold } = window.YTCH;
  const D = SEL.distrokid;
  const { sleep, qsaAll, isVisible, textOf, labelOf, waitFor, click, setValue, findButton } = dom;

  function songSelects() {
    return qsaAll(D.songSelect).filter((s) => [...s.options].some((o) => D.songSelectPlaceholder.test(o.textContent)));
  }
  function urlInputs() { return qsaAll(D.urlInput); }

  function readCatalogFrom(select) {
    const songs = [];
    for (const o of select.options) {
      const s = parseCatalogOption(o.textContent, o.value);
      if (s && o.value !== '') songs.push(s);
    }
    return songs;
  }

  // Các mục đã allowlist hiển thị trên trang: link YouTube + "ISRC: …" ở gần.
  function readExisting() {
    const out = [];
    const has = (id, isrc) => out.some((x) => x.videoId === id && x.isrc === isrc);
    // 1) Theo dòng chữ: mỗi mục trên trang có dạng "Tên bài / ISRC: XXXX / https://www.youtube.com/watch?v=…".
    //    Cách này không phụ thuộc cấu trúc HTML và không lẫn ISRC giữa các mục.
    const lines = String(document.body.innerText || '').split(/\n/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^ISRC:\s*([A-Z0-9-]{10,15})/i);
      if (!m) continue;
      let id = '';
      for (let j = i; j <= i + 2 && j < lines.length && !id; j++) id = videoIdFromUrl(lines[j]);
      if (!id) continue;
      const isrc = m[1].toUpperCase();
      const prev = i > 0 ? lines[i - 1] : '';
      const title = prev && !/^ISRC:/i.test(prev) && !/youtu/i.test(prev) ? prev : '';
      if (!has(id, isrc)) out.push({ videoId: id, isrc, title });
    }
    // 1b) Duyệt DOM theo thứ tự tài liệu (text + link), không phụ thuộc xuống dòng / cấu trúc thẻ.
    const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|SELECT|OPTION|TEXTAREA)$/;
    const toks = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 1) return SKIP.test(n.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      const a = n.parentElement && n.parentElement.closest('a[href]');
      toks.push({ t, href: a ? a.getAttribute('href') || '' : '' });
    }
    for (let i = 0; i < toks.length; i++) {
      let m = toks[i].t.match(/ISRC:?\s*([A-Z0-9-]{10,15})/i);
      let k = i;
      if (!m && /ISRC:?\s*$/i.test(toks[i].t) && toks[i + 1]) { m = toks[i + 1].t.match(/^([A-Z0-9-]{10,15})/i); k = i + 1; }
      if (!m) continue;
      let id = videoIdFromUrl(toks[i].t.slice(toks[i].t.indexOf(m[1]) + m[1].length));
      for (let j = k + 1; j <= k + 4 && j < toks.length && !id; j++) {
        if (/ISRC/i.test(toks[j].t)) break;
        id = videoIdFromUrl(toks[j].href) || videoIdFromUrl(toks[j].t);
      }
      if (!id) continue;
      const isrc = m[1].toUpperCase();
      let title = '';
      for (let j = i - 1; j >= 0 && j >= i - 2; j--) {
        if (!/ISRC/i.test(toks[j].t) && !/youtu/i.test(toks[j].t) && !toks[j].href) { title = toks[j].t; break; }
      }
      if (!has(id, isrc)) out.push({ videoId: id, isrc, title });
    }
    // 2) Dự phòng: link YouTube nằm trong khối chỉ chứa đúng 1 link và có "ISRC: …".
    const forms = songSelects().map((s) => s.closest('form') || s.parentElement);
    const links = qsaAll(['a[href*="youtube.com/watch"]', 'a[href*="youtu.be/"]', 'a[href*="youtube.com/shorts"]']);
    for (const a of links) {
      if (forms.some((f) => f && f.contains(a))) continue;
      const id = videoIdFromUrl(a.getAttribute('href') || a.href || textOf(a));
      if (!id) continue;
      let box = a.parentElement, isrc = '', title = '';
      for (let i = 0; i < 5 && box; i++, box = box.parentElement) {
        if (box.querySelectorAll('a[href*="youtube.com"], a[href*="youtu.be"]').length > 1) break;
        const t = textOf(box);
        const m = t.match(D.isrcInText);
        if (m) {
          isrc = m[1].toUpperCase();
          title = (t.split('\n').find((l) => l.trim() && !D.isrcInText.test(l) && !/youtu/.test(l)) || '').trim();
          break;
        }
      }
      if (isrc && !has(id, isrc)) out.push({ videoId: id, isrc, title });
    }
    return out;
  }

  let addClicked = false;
  async function ensureForm() {
    addClicked = false;
    const ready = () => {
      const sel = songSelects().find(isVisible);
      const inp = urlInputs().find(isVisible);
      return sel && inp ? { sel, inp } : null;
    };
    let f = ready();
    if (f) return f;
    // Form chưa hiện (ô "YouTube URL" ẩn) → bấm "Add New" để mở form.
    const add = findAddNew();
    if (add) {
      addClicked = true;
      click(add); await sleep(SEL.timing.afterClick + 300);
      if (!ready()) { try { add.click(); } catch (e) { /* bỏ qua */ } await sleep(SEL.timing.afterClick + 300); } // thử thêm cú bấm gốc
    }
    return waitFor(ready, { timeout: SEL.timing.waitElement, what: 'form "YouTube URL" + menu chọn bài — đã ' + (add ? 'bấm "Add New" (' + dom.brief(add) + ') nhưng form không hiện' : 'không thấy nút "Add New"') + ' (mở đúng trang allowlist của DistroKid)' });
  }

  // "Add New" có thể là <div>/<span> + icon chứ không phải <button>/<a>: tìm theo chữ, lấy phần tử sâu nhất rồi bấm phần tử bấm được gần nhất.
  function findAddNew() {
    const byBtn = findButton(document, D.button, D.addNewText);
    if (byBtn) return byBtn;
    const norm = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim();
    const cands = [...document.body.querySelectorAll('*')].filter((el) => !/^(SCRIPT|STYLE|SELECT|OPTION|HTML|HEAD|BODY)$/.test(el.tagName) &&
      norm(el).length <= 14 && D.addNewText.test(norm(el)) && isVisible(el));
    const leaf = cands.filter((el) => !cands.some((o) => o !== el && el.contains(o)));
    const el = leaf[0] || cands[0];
    if (!el) return null;
    return el.closest('a, button, [role="button"], [onclick], [tabindex]') || el;
  }

  function formScope(inp, sel) {
    let el = inp.parentElement;
    for (let i = 0; i < 8 && el; i++, el = el.parentElement) {
      if (el.contains(sel) && findButton(el, D.button, D.doneButtonText)) return el;
    }
    return document;
  }

  function pickOption(sel, song) {
    const opts = [...sel.options];
    let o = song.value && opts.find((x) => x.value === song.value);
    if (!o && song.isrc) o = opts.find((x) => (parseCatalogOption(x.textContent) || {}).isrc === song.isrc);
    if (!o) o = opts.find((x) => fold((parseCatalogOption(x.textContent) || {}).title) === fold(song.title));
    return o || null;
  }

  async function readCatalog() {
    const sel = songSelects()[0] || (await ensureForm().catch(() => null) || {}).sel;
    const songs = sel ? readCatalogFrom(sel) : [];
    return { songs, existing: readExisting(), url: location.href, hasForm: !!sel };
  }

  async function fillOne(m) {
    const { sel, inp } = await ensureForm();
    const url = m.url;
    const opt = pickOption(sel, m.song || {});
    if (!opt) return { status: 'error', msg: 'Không thấy bài "' + (m.song && m.song.title) + '" trong menu DistroKid' };
    setValue(inp, url);
    sel.value = opt.value;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(250);
    if (inp.value !== url) return { status: 'error', msg: 'Không điền được ô YouTube URL' };
    if (sel.value !== opt.value) return { status: 'error', msg: 'Không chọn được bài trong menu' };
    const scope = formScope(inp, sel);
    const done = findButton(scope, D.button, D.doneButtonText);
    if (!done) return { status: 'error', msg: 'Không thấy nút DONE' };
    const chosen = textOf(opt);
    if (m.dryRun) {
      if (!m.keepFilled) {
        setValue(inp, '');
        sel.selectedIndex = 0; sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return { status: 'dry', msg: 'Chạy thử: ' + (addClicked ? 'đã bấm Add New, ' : '') + 'điền được, chọn "' + chosen + '", không bấm DONE' };
    }
    // Bấm DONE sau một nhịp để trả lời side panel trước (trang có thể tải lại).
    setTimeout(() => click(done), 50);
    return { status: 'clicked', msg: (addClicked ? 'Đã bấm Add New, điền form, ' : '') + 'đã bấm DONE với "' + chosen + '"' };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const handlers = {
      ping: async () => ({ site: 'distrokid', url: location.href, hasForm: songSelects().length > 0 }),
      readCatalog: () => readCatalog(),
      readExisting: async () => {
        const body = String(document.body.innerText || '');
        const at = body.search(/ISRC:/i);
        return {
          existing: readExisting(),
          debug: {
            url: location.href, isrcCount: (body.match(/ISRC:/gi) || []).length,
            ytLinks: qsaAll(['a[href*="youtube.com"]', 'a[href*="youtu.be"]']).length, bodyLen: body.length,
            frames: document.querySelectorAll('iframe').length, sample: at >= 0 ? body.slice(Math.max(0, at - 60), at + 160).replace(/\n/g, ' ⏎ ') : '',
          },
        };
      },
      fillOne: (m) => fillOne(m),
    };
    const h = handlers[msg && msg.type];
    if (!h) return false;
    Promise.resolve().then(() => h(msg)).then((data) => sendResponse({ ok: true, data }), (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  });
})();
