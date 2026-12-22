// Content script cho studio.youtube.com: quét video có claim, đọc bảng claim, giải trình.
// Side panel điều khiển từng bước qua chrome.tabs.sendMessage.
(function () {
  'use strict';
  if (window.__ytchStudio) return;
  window.__ytchStudio = true;

  const { SEL, dom, fold, videoIdFromUrl } = window.YTCH;
  const S = SEL.studio;
  const { sleep, qsaAny, qsAny, qsaAll, isVisible, textOf, labelOf, isDisabled, waitFor, click, setValue, valueOf, findButton, brief, deepPoint, parentOf, composedInside, centerOf, describe, describeChain } = dom;

  // ---------------- Trang Nội dung: video có hạn chế bản quyền ----------------
  function rowVideo(row) {
    const a = qsAny(S.videoTitleLink, row);
    const href = (a && (a.getAttribute('href') || a.href)) || row.getAttribute('video-id') || '';
    const id = videoIdFromUrl(href);
    const title = a ? (textOf(a) || a.getAttribute('aria-label') || a.getAttribute('title') || '') : '';
    return { id, title: title.split('\n')[0].trim() };
  }

  async function listClaimVideos(opts) {
    const maxPages = (opts && opts.maxPages) || 30;
    await waitFor(() => qsaAny(S.videoRow).length, { timeout: SEL.timing.waitElement + 10000, what: 'danh sách video — hãy mở trang "Nội dung" của kênh' });
    const found = new Map();
    let scanned = 0, pages = 0;
    for (;;) {
      await sleep(800);
      const rows = qsaAny(S.videoRow);
      for (const row of rows) {
        const v = rowVideo(row);
        if (!v.id) continue;
        scanned++;
        const cell = qsAny(S.restrictionsCell, row);
        const rtext = textOf(cell || row);
        if (S.copyrightRestrictionText.test(rtext) && !found.has(v.id)) {
          found.set(v.id, { videoId: v.id, videoTitle: v.title, restriction: rtext.replace(/\s+/g, ' ').slice(0, 80) });
        }
      }
      pages++;
      const next = qsAny(S.nextPageButton);
      if (!next || isDisabled(next) || pages >= maxPages) break;
      const firstBefore = rows[0] ? rowVideo(rows[0]).id : '';
      click(next);
      const changed = await waitFor(() => { const r = qsaAny(S.videoRow)[0]; return r && rowVideo(r).id !== firstBefore; }, { timeout: 15000, optional: true });
      if (!changed) break;
    }
    return { videos: [...found.values()], scanned, pages };
  }

  let stopRequested = false;
  const progress = (text) => { try { chrome.runtime.sendMessage({ type: 'ytchProgress', text }).catch(() => {}); } catch (e) { /* panel đóng */ } };

  // Ô "Thông báo" của một hàng (phần tử lá có chữ "Có thể bị hạn chế"/"Bản quyền"...).
  function noticeEl(row) {
    const cell = qsAny(S.restrictionsCell, row);
    const base = cell || row;
    const title = rowVideo(row).title;
    const cands = [...base.querySelectorAll('*')].filter((el) => isVisible(el) && !el.closest('a[href]') &&
      S.copyrightRestrictionText.test(textOf(el)) && textOf(el).length < 80 && textOf(el) !== title);
    const leaf = cands.filter((el) => !cands.some((o) => o !== el && el.contains(o)));
    return leaf[0] || (cell && S.copyrightRestrictionText.test(textOf(cell)) ? cell : null);
  }

  function hover(el) {
    const r = el.getBoundingClientRect();
    const opt = { bubbles: true, cancelable: true, composed: true, view: window, clientX: r.left + Math.min(10, r.width / 2), clientY: r.top + r.height / 2 };
    let t = el;
    for (let i = 0; i < 4 && t; i++, t = t.parentElement) {
      t.dispatchEvent(new PointerEvent('pointerover', opt));
      t.dispatchEvent(new PointerEvent('pointerenter', Object.assign({}, opt, { bubbles: false })));
      t.dispatchEvent(new MouseEvent('mouseover', opt));
      t.dispatchEvent(new MouseEvent('mouseenter', Object.assign({}, opt, { bubbles: false })));
      t.dispatchEvent(new MouseEvent('mousemove', opt));
    }
  }
  function unhover(el) {
    let t = el;
    for (let i = 0; i < 4 && t; i++, t = t.parentElement) {
      t.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, composed: true }));
      t.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, composed: true }));
    }
  }

  function claimsDialog() {
    const d = topDialog();
    return d && findClaimRows(d).length ? d : null;
  }

  // Rê chuột vào ô Thông báo → "Xem chi tiết" → chờ hộp claim.
  async function openClaimsDialog(row) {
    const cell = noticeEl(row);
    if (!cell) throw new Error('Hàng này không có thông báo bản quyền');
    try { cell.scrollIntoView({ block: 'center' }); } catch (e) { /* bỏ qua */ }
    await sleep(200);
    for (let attempt = 0; attempt < 3; attempt++) {
      hover(cell);
      const btn = await waitFor(() => {
        const bs = qsaAll(S.button).filter((b) => isVisible(b) && S.detailsText.test(labelOf(b)) && !row.contains(b));
        return bs[bs.length - 1] || null;
      }, { timeout: 4000, optional: true });
      if (btn) click(btn); else if (!cell.closest('a[href]')) click(cell); // không thấy tooltip thì thử bấm thẳng vào ô
      const d = await waitFor(claimsDialog, { timeout: 12000, optional: true });
      unhover(cell);
      if (d) return d;
      await closeDialog();
    }
    throw new Error('Không mở được hộp claim (rê chuột vào ô Thông báo → "Xem chi tiết")');
  }

  async function closeDialog() {
    for (let i = 0; i < 6; i++) {
      const d = topDialog();
      if (!d) return;
      const x = qsaAll(S.closeButton, d).filter(isVisible)[0];
      if (x) click(x);
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true }));
      if (await waitFor(() => topDialog() !== d, { timeout: 3000, optional: true })) return;
    }
  }

  async function nextPage() {
    const next = qsAny(S.nextPageButton);
    if (!next || isDisabled(next)) return false;
    const rows = qsaAny(S.videoRow);
    const firstBefore = rows[0] ? rowVideo(rows[0]).id : '';
    click(next);
    return !!(await waitFor(() => { const r = qsaAny(S.videoRow)[0]; return r && rowVideo(r).id && rowVideo(r).id !== firstBefore; }, { timeout: 15000, optional: true }));
  }

  // Tìm hàng của video trong danh sách (lật trang tới khi thấy).
  async function findRowById(id, maxPages) {
    await waitFor(() => qsaAny(S.videoRow).length, { timeout: SEL.timing.waitElement + 10000, what: 'danh sách video trang Nội dung' });
    for (let p = 0; p < (maxPages || 40); p++) {
      await sleep(500);
      const row = qsaAny(S.videoRow).find((r) => rowVideo(r).id === id);
      if (row) return row;
      if (!(await nextPage())) break;
    }
    throw new Error('Không thấy video ' + id + ' trong danh sách Nội dung');
  }

  // Quét ngay trên trang Nội dung: mỗi hàng có thông báo → mở hộp claim → đọc → đóng.
  async function scanList(opts) {
    const maxPages = (opts && opts.maxPages) || 40;
    await waitFor(() => qsaAny(S.videoRow).length, { timeout: SEL.timing.waitElement + 10000, what: 'danh sách video — hãy mở trang "Nội dung" của kênh' });
    const claims = [], videos = [], errors = [], unmatched = [];
    let scanned = 0, pages = 0, stoppedAt = null;
    for (;;) {
      await sleep(800);
      await closeDialog();
      const ids = qsaAny(S.videoRow).map((r) => ({ v: rowVideo(r), has: !!noticeEl(r), cell: textOf(qsAny(S.restrictionsCell, r) || r) })).filter((x) => x.v.id);
      scanned += ids.length; pages++;
      for (const { v, has, cell } of ids) {
        if (!has) {
          // Ô Thông báo có chữ nhưng không khớp bộ lọc → ghi lại để biết Studio ghi gì.
          const t = (cell || '').replace(/\s+/g, ' ').trim();
          if (t && !/^[—–-]+$/.test(t) && t.length < 120) unmatched.push({ videoId: v.id, videoTitle: v.title, text: t.slice(0, 80) });
          continue;
        }
        if (stopRequested) break;
        progress('Trang ' + pages + ': ' + (v.title || v.id));
        try {
          const row = qsaAny(S.videoRow).find((r) => rowVideo(r).id === v.id);
          if (!row) throw new Error('hàng biến mất');
          const d = await openClaimsDialog(row);
          await sleep(500);
          // Dùng readClaims để cuộn hết khung (claim ở cuối danh sách có thể chưa được vẽ ra).
          const list = (await readClaims({ videoId: v.id, videoTitle: v.title, timeout: 4000 })).claims;
          if (!list.length || list.every((c) => !c.song)) throw new Error('Mở được hộp claim nhưng không đọc ra tên bài. Hàng đọc được: ' + (list[0] ? list[0].raw : '(trống)'));
          claims.push(...list);
          videos.push({ videoId: v.id, videoTitle: v.title, count: list.length });
          // Chế độ "dừng ở video đầu tiên còn claim chưa xử lý": giữ nguyên hộp claim đang mở, không đóng.
          if (opts && opts.stopAtUnresolved && list.some((c) => c.song && c.actionLit && !c.status)) {
            stoppedAt = { videoId: v.id, videoTitle: v.title };
            break;
          }
        } catch (e) {
          errors.push({ videoId: v.id, videoTitle: v.title, error: String(e.message || e) });
        }
        await closeDialog();
        await sleep(400);
      }
      if (stoppedAt || stopRequested || pages >= maxPages || !(await nextPage())) break;
    }
    return { claims, videos, errors, unmatched, stoppedAt, scanned, pages };
  }

  // ---------------- Bảng claim ----------------
  // Nút trên Studio là nhiều lớp lồng nhau cùng chữ (ytcp-button > button > div…) → chỉ giữ lớp trong cùng,
  // để 1 nút chỉ đếm 1 lần.
  function leaves(list) { return list.filter((el) => !list.some((o) => o !== el && el.contains(o))); }
  function anchorsIn(el) {
    return leaves(qsaAll(S.button, el).filter((b) => isVisible(b) && S.claimRowAnchorText.test(labelOf(b)) && labelOf(b).length < 40));
  }
  function selectActionIn(el) {
    return leaves(qsaAll(S.button, el).filter((b) => isVisible(b) && S.selectActionText.test(labelOf(b)) && labelOf(b).length < 40));
  }

  // Tìm các hàng claim: lấy nút "Chọn cách giải quyết"/"Xem chi tiết", đi ngược lên tới khối hàng.
  function findClaimRows(base) {
    base = base || topDialog() || document;
    const anchors = anchorsIn(base);
    const rows = [];
    for (const a of anchors) {
      let row = null;
      const byCss = a.closest && a.closest(S.claimRow.join(','));
      if (byCss && selectActionIn(byCss).length <= 1 && textOf(byCss).split('\n').length >= 2) row = byCss;
      if (!row) {
        // Leo lên khi khối cha vẫn chỉ chứa 1 claim và vẫn "dẹt" như một hàng bảng.
        const maxH = Math.max(a.getBoundingClientRect().height * 3.5, 150);
        let el = a;
        while (el.parentElement && el.parentElement !== document.body) {
          const p = el.parentElement;
          if (selectActionIn(p).length > 1 || anchorsIn(p).length > 2) break;
          if (p.getBoundingClientRect().height > maxH) break;
          el = p;
        }
        row = el;
      }
      if (!rows.some((r) => r === row || r.contains(row) || row.contains(r))) rows.push(row);
    }
    return rows;
  }

  function parseClaimRow(row, idx) {
    const btnLabels = new Set(qsaAll(S.button, row).map(labelOf).filter(Boolean));
    const lines = textOf(row).split('\n').map((l) => l.trim()).filter((l) => l && !btnLabels.has(l) && !S.claimRowAnchorText.test(l) && !S.claimHeaderText.test(l));
    const typeLines = [], other = [];
    let impact = '', status = '';
    for (const l of lines) {
      if (S.pendingText.test(l) && !status) status = l;
      else if (S.impactText.test(l) && !impact && l.length > 8) impact = l;
      else if (S.claimTypeText.test(l) && l.length < 40) typeLines.push(l);
      else other.push(l);
    }
    const isrc = (textOf(row).match(/\b([A-Z]{2}[A-Z0-9]{3}\d{7})\b/) || [])[1] || '';
    const actionLit = selectActionIn(row).some((b) => !isDisabled(b)); // nút "Chọn cách giải quyết" còn sáng (chưa bị mờ)
    const canDispute = selectActionIn(row).some((b) => !isDisabled(b)) && !status; // nút "Take action" bị mờ = đã giải trình / không làm được
    return {
      idx,
      song: other[0] || '',
      claimant: other[1] || '',
      type: typeLines.join(' · '),
      impact,
      status,
      isrc,
      canDispute,
      actionLit,
      raw: lines.join(' | ').slice(0, 400),
    };
  }

  function currentVideoId(opts) {
    if (opts && opts.videoId) return opts.videoId;
    const m = location.pathname.match(/\/video\/([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    const dlg = topDialog();
    if (dlg) {
      const a = qsaAll(['a[href*="/video/"]', 'a[href*="watch?v="]', 'a[href*="youtu.be/"]'], dlg).map((x) => videoIdFromUrl(x.getAttribute('href') || x.href)).find(Boolean);
      if (a) return a;
    }
    // Hộp claim mở trên trang Nội dung: dò tiêu đề "Video: …" trong danh sách phía sau.
    const t = videoTitleOnPage();
    const row = t && qsaAny(S.videoRow).find((r) => rowVideo(r).title === t);
    return row ? rowVideo(row).id : '';
  }

  function videoTitleOnPage() {
    const dlg = topDialog();
    const t = textOf(dlg || document.body);
    const m = t.match(/^\s*Video:\s*(.+)$/m);
    if (m) return m[1].trim();
    return (document.title || '').replace(/\s*-\s*YouTube Studio\s*$/i, '').trim();
  }

  // Khung cuộn chứa danh sách claim (hàng cuối thường nằm ngoài vùng nhìn, có thể chưa được vẽ ra).
  function claimScroller() {
    const rows = findClaimRows();
    let el = rows.length ? rows[0].parentElement : null;
    for (; el && el !== document.documentElement; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if (/(auto|scroll|overlay)/.test(oy) && el.scrollHeight > el.clientHeight + 4) return el;
    }
    return null;
  }

  // Cuộn từ đầu xuống cuối khung, mỗi bước gọi visit(rows); visit trả về giá trị thì dừng và trả về giá trị đó.
  async function sweepClaimRows(visit) {
    const sc = claimScroller();
    let hit = visit(findClaimRows());
    if (hit || !sc) return hit;
    sc.scrollTop = 0;
    await sleep(250);
    const step = Math.max(120, Math.floor(sc.clientHeight * 0.6));
    for (let i = 0; i < 80; i++) {
      hit = visit(findClaimRows());
      if (hit) return hit;
      const before = sc.scrollTop;
      sc.scrollTop = before + step;
      await sleep(250);
      if (sc.scrollTop === before) { hit = visit(findClaimRows()); break; } // đã tới đáy
    }
    return hit;
  }

  async function readClaims(opts) {
    opts = opts || {};
    const first = await waitFor(() => { const r = findClaimRows(); return r.length ? r : null; },
      { timeout: opts.timeout || SEL.timing.waitElement, what: 'bảng claim (không thấy nút "Chọn cách giải quyết"/"Xem chi tiết")', optional: !!opts.optional });
    const videoId = currentVideoId(opts);
    const videoTitle = opts.videoTitle || videoTitleOnPage();
    const claims = [];
    if (first) {
      const seen = new Set();
      await sweepClaimRows((rows) => {
        for (const r of rows) {
          const c = parseClaimRow(r, claims.length);
          const key = c.song + '|' + c.claimant + '|' + c.type;
          if (c.song && seen.has(key)) continue;
          seen.add(key);
          claims.push(Object.assign(c, { videoId, videoTitle }));
        }
        return null; // quét hết, không dừng sớm
      });
    }
    if (claims.length && claims.every((c) => !c.song)) throw new Error('Thấy hộp claim nhưng không đọc ra tên bài. Hàng đọc được: ' + claims[0].raw);
    return { videoId, videoTitle, claims };
  }

  // ---------------- Giải trình ----------------
  // Phần tử thật sự nằm trên cùng tại (x, y), xuyên qua shadow DOM.
  // Hộp thoại đang hiện trên cùng. Khi 2 hộp chồng nhau (hộp claim + hộp "Chọn một thao tác"),
  // lấy hộp mà điểm giữa của nó không bị hộp khác che.
  function topDialog() {
    let ds = qsaAll(S.dialog).filter(isVisible);
    if (!ds.length) {
      // Dự phòng: hộp thoại không khớp selector nào → lấy phần tử role=dialog / aria-modal / class có "dialog" lớn nhất đang hiện.
      const big = qsaAll(['[role="dialog"]', '[aria-modal="true"]', '[class*="dialog" i]']).filter((el) => {
        if (!isVisible(el)) return false; const r = el.getBoundingClientRect(); return r.width >= 250 && r.height >= 150;
      });
      big.sort((a, b) => (b.getBoundingClientRect().width * b.getBoundingClientRect().height) - (a.getBoundingClientRect().width * a.getBoundingClientRect().height));
      if (big.length) ds = [big[0]];
    }
    const leaf = ds.filter((d) => !ds.some((o) => o !== d && d.contains(o)));
    if (leaf.length <= 1) return leaf[0] || null;
    // Hộp nào có điểm bị hộp khác đè lên → nằm dưới → loại.
    const covered = new Set();
    for (const d of leaf) {
      const r = d.getBoundingClientRect();
      for (let i = 1; i <= 5 && !covered.has(d); i++) {
        for (let j = 1; j <= 5; j++) {
          const x = r.left + (r.width * i) / 6, y = r.top + (r.height * j) / 6;
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
          const e = deepPoint(x, y);
          if (e && leaf.some((o) => o !== d && composedInside(o, e))) { covered.add(d); break; }
        }
      }
    }
    const pool = leaf.filter((d) => !covered.has(d));
    return (pool.length ? pool : leaf)[(pool.length ? pool : leaf).length - 1];
  }
  function visibleButtons(dlg) {
    const bs = qsaAll(S.button, dlg).filter((b) => isVisible(b) && labelOf(b));
    return bs.filter((b) => !bs.some((o) => o !== b && b.contains(o))).map((b) => labelOf(b).slice(0, 30) + (isDisabled(b) ? ' (khoá)' : ''));
  }

  const isChecked = (el) => !!(el.checked || el.getAttribute('aria-checked') === 'true' || (el.tagName !== 'INPUT' && el.hasAttribute('checked')));

  function fieldContext(el) {
    let ctx = [el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('name'), el.id].filter(Boolean).join(' ');
    let p = el.parentElement;
    for (let i = 0; i < 4 && p; i++, p = p.parentElement) {
      const t = textOf(p);
      if (t && t.length < 200) { ctx += ' ' + t; }
      if (t.length >= 200) break;
    }
    const lbl = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    if (lbl) ctx += ' ' + textOf(lbl);
    return ctx;
  }

  // Phần tử chữ ngắn (tiêu đề thẻ lựa chọn) khớp điều kiện; ưu tiên chữ ngắn nhất.
  function choiceLeaf(dlg, test) {
    const btnRe = new RegExp(S.nextText.source + '|' + S.submitText.source + '|^(huỷ|hủy|cancel)$', 'i');
    const c = [...dlg.querySelectorAll('*')].filter((el) => {
      if (!isVisible(el)) return false;
      const t = textOf(el);
      if (!t || t.length > 60 || t.includes('\n') || btnRe.test(t)) return false;
      return test(t);
    });
    const leaf = c.filter((el) => !c.some((o) => o !== el && el.contains(o)));
    leaf.sort((a, b) => textOf(a).length - textOf(b).length);
    return leaf[0] || null;
  }

  // Bấm thẻ lựa chọn: bấm tiêu đề, nếu nút Tiếp tục chưa sáng thì bấm dần lên khung thẻ
  // (dừng trước khi khung chứa cả thẻ khác).
  async function clickChoice(dlg, leaf) {
    const nextOn = () => { const n = findButton(dlg, S.button, S.nextText, { includeDisabled: true }); return !n || !isDisabled(n); };
    let el = leaf;
    for (let i = 0; i < 6 && el && el !== dlg; i++, el = el.parentElement) {
      if (i > 0 && S.otherActionsText.test(textOf(el))) break;
      click(el);
      if (await waitFor(nextOn, { timeout: 700, optional: true })) return true;
    }
    return false;
  }

  function sameText(a, b) { return String(a).replace(/\s+/g, ' ').trim() === String(b).replace(/\s+/g, ' ').trim(); }

  // Bấm "thật" (sự kiện chuột do Chrome tạo, isTrusted) qua chrome.debugger — side panel làm hộ.
  // Chrome sẽ hiện dải "đang gỡ lỗi trình duyệt này" trong lúc chạy; panel tự gỡ khi xong.
  async function trustedClick(el) {
    const att = await chrome.runtime.sendMessage({ type: 'ytchDbg', op: 'attach' });
    if (!att || !att.ok) throw new Error('Không bấm thật được: ' + ((att && att.error) || 'side panel không trả lời'));
    if (att.fresh) await sleep(600); // dải thông báo vừa hiện làm trang dịch xuống
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* bỏ qua */ }
    await sleep(150);
    const { x, y } = centerOf(el);
    const r = await chrome.runtime.sendMessage({ type: 'ytchDbg', op: 'click', x, y });
    if (!r || !r.ok) throw new Error('Không bấm thật được: ' + ((r && r.error) || 'không rõ'));
  }

  // Bấm nút Tiếp tục rồi xem hộp thoại có đổi không. Không đổi thì thử tiếp: bấm thẳng các lớp vỏ
  // (ytcp-button-shape, ytcp-button), rồi bấm thật. Vẫn không đổi → ghi cấu trúc nút vào nhật ký.
  async function pressNext(dlg, btn, L, extra) {
    const before = textOf(dlg);
    const changed = () => {
      if (extra && extra()) return true;
      const d = topDialog();
      return !d || d !== dlg || !btn.isConnected || textOf(d) !== before;
    };
    const tries = [['bấm giữa nút', () => { const t = click(btn); return describe(t); }, 3000]];
    for (let n = parentOf(btn), k = 0; n && n !== dlg && k < 4; n = parentOf(n), k++) {
      if (/button/i.test(n.tagName) || (n.getAttribute && n.getAttribute('role') === 'button')) {
        const w = n;
        tries.push(['bấm lớp vỏ', () => { click(w, { direct: true }); return describe(w); }, 1500]);
      }
    }
    tries.push(['bấm thật', async () => { await trustedClick(btn); return 'chrome.debugger'; }, 4000]);
    for (const [name, fn, wait] of tries) {
      let what;
      try { what = await fn(); } catch (e) { L(name + ' lỗi: ' + (e.message || e)); continue; }
      if (await waitFor(changed, { timeout: wait, optional: true })) {
        L('Bấm ' + brief(btn) + ' (' + name + ': ' + what + ')');
        return true;
      }
      L(name + ' (' + what + ') → hộp thoại không đổi');
    }
    const { x, y } = centerOf(btn);
    L('Chẩn đoán — nút: ' + describeChain(btn, 7));
    L('Chẩn đoán — trên cùng tại giữa nút: ' + describeChain(deepPoint(x, y), 4));
    const marks = qsaAll(['[aria-checked="true"]', '[aria-selected="true"]', '[aria-pressed="true"]', '[selected]', '[checked]', '[active]', '[class*="selected"]'], dlg).filter(isVisible).slice(0, 6);
    L('Chẩn đoán — đang chọn: ' + (marks.length ? marks.map((m) => describe(m) + ' "' + labelOf(m).slice(0, 30) + '"').join(' | ') : '(không thấy)'));
    return false;
  }

  async function disputeClaim(opts) {
    const log = [];
    const L = (m) => { log.push(m); };
    const reasons = (opts.reasonKeywords || []).map((k) => fold(k)).filter(Boolean);
    const target = opts.claim || {};
    const dryRun = opts.dryRun !== false;
    // Chế độ từng bước: dừng chờ người dùng bấm "Next" trong side panel (hoặc Dừng) trước mỗi bước quan trọng.
    const gate = async (text) => {
      if (!opts.stepMode) return true;
      try {
        const r = await chrome.runtime.sendMessage({ type: 'ytchStep', text: 'Claim "' + (target.song || '') + '": ' + text });
        return !!(r && r.go);
      } catch (e) { return false; }
    };
    const STOPPED = { status: 'skip', msg: 'Bạn đã dừng ở chế độ từng bước (hộp thoại để nguyên trên Studio)' };

    // 1) tìm hàng claim (mở hộp claim từ trang Nội dung nếu cần)
    if (opts.viaList) {
      try {
        await closeDialog();
        const row = await findRowById(opts.videoId);
        await openClaimsDialog(row);
      } catch (e) {
        return { status: 'error', stage: 'open', msg: String(e.message || e), log };
      }
    }
    const rows = await waitFor(() => { const r = findClaimRows(); return r.length ? r : null; }, { timeout: SEL.timing.waitElement, what: 'bảng claim', optional: true });
    if (!rows) return { status: 'error', stage: 'open', msg: 'Không thấy bảng claim', log };
    const pickHit = (rs) => {
      const parsed = rs.map((r, i) => ({ row: r, c: parseClaimRow(r, i) }));
      return parsed.find((x) => fold(x.c.song) === fold(target.song) && fold(x.c.claimant) === fold(target.claimant))
        || parsed.find((x) => fold(x.c.song) === fold(target.song)) || null;
    };
    // Hàng ở cuối danh sách có thể chưa được vẽ: cuộn khung để tìm.
    const hit = await sweepClaimRows(pickHit);
    if (!hit) return { status: 'error', msg: 'Không thấy claim "' + target.song + '" trên trang', log };
    L('Hàng claim: ' + hit.c.raw.slice(0, 120));
    if (hit.c.status) return { status: 'skip', msg: 'Đã có trạng thái: ' + hit.c.status, log };
    const act = selectActionIn(hit.row).find((b) => !isDisabled(b));
    if (!act) return { status: 'skip', msg: 'Không có nút "Chọn cách giải quyết" (có thể đã giải trình)', log };

    // 2) mở menu → chọn Giải trình
    if (!(await gate('đã thấy hàng claim. Next = bấm “' + labelOf(act) + '” và chọn Phản đối.'))) return Object.assign({ log }, STOPPED);
    // Nút "Take action" hay không nhận cú bấm giả. Thử lần lượt: bấm giữa nút, lớp vỏ, bấm thật — sau mỗi cách kiểm tra
    // bảng chọn thao tác (Phản đối / Xóa bài hát / Thay thế bài hát…) đã hiện chưa. Không phụ thuộc topDialog().
    L('Trang: visibilityState=' + document.visibilityState + ', hasFocus=' + document.hasFocus() + (document.visibilityState !== 'visible' ? ' → cửa sổ đang bị che/ẩn, Studio có thể không mở được hộp thoại' : ''));
    const PICK_EXACT = /^(phản đối|giải trình|kháng nghị|dispute|appeal)$/i;
    const shortLeaves = () => qsaAll(['*']).filter((el) => !el.children.length && isVisible(el)).map((el) => textOf(el)).filter((t) => t && t.length <= 40);
    const pickerShown = () => shortLeaves().some((t) => PICK_EXACT.test(t) || S.otherActionsText.test(t));
    const before = new Set(shortLeaves());
    const dlgCount = () => qsaAll(['[role="dialog"]', '[aria-modal="true"]', 'ytcp-dialog', 'tp-yt-paper-dialog']).filter(isVisible).length;
    const dlgBefore = dlgCount();
    const pickerOrNew = () => pickerShown() || dlgCount() > dlgBefore;
    if (!pickerShown()) {
      const tries = [['bấm giữa nút', () => describe(click(act)), 2500]];
      for (let n = parentOf(act), k = 0; n && k < 4; n = parentOf(n), k++) {
        if (/button/i.test(n.tagName) || (n.getAttribute && n.getAttribute('role') === 'button')) { const w = n; tries.push(['bấm lớp vỏ', () => { click(w, { direct: true }); return describe(w); }, 1500]); }
      }
      tries.push(['bấm thật', async () => { await trustedClick(act); return 'chrome.debugger'; }, 3500]);
      let opened = false;
      for (const [name, fn, wait] of tries) {
        let what;
        try { what = await fn(); } catch (e) { L(name + ' lỗi: ' + (e.message || e)); continue; }
        if (await waitFor(pickerOrNew, { timeout: wait, optional: true })) { L('Bấm ' + brief(act) + ' (' + name + ': ' + what + ') → đã hiện bảng chọn thao tác'); opened = true; break; }
        L(name + ' (' + what + ') → chưa thấy bảng chọn thao tác');
      }
      if (!opened) {
        const added = shortLeaves().filter((t) => !before.has(t));
        L('Chẩn đoán — chữ mới xuất hiện sau khi bấm: ' + (added.length ? added.slice(0, 25).join(' | ') : '(không có gì mới)'));
        L('Chẩn đoán — nút: ' + describeChain(act, 7));
        return { status: 'error', msg: 'Bấm "' + labelOf(act) + '" nhưng không hiện bảng chọn thao tác (đã thử bấm giữa nút, lớp vỏ, bấm thật). Bấm "Chép nhật ký" gửi cho người sửa.', log };
      }
    }
    await sleep(SEL.timing.afterClick);
    const menu = await waitFor(() => {
      const items = qsaAll(S.menuItem).filter((el) => isVisible(el) && S.disputeMenuText.test(labelOf(el)) && labelOf(el).length < 60);
      if (items.length) return { item: items.filter((el) => !items.some((o) => o !== el && el.contains(o)))[0] };
      const d = topDialog() || document.body;
      const card = choiceLeaf(d, (t) => PICK_EXACT.test(t)) || (d !== document.body ? choiceLeaf(d, (t) => S.disputeMenuText.test(t)) : null);
      if (card) return { dialog: d, card };
      if (d !== document.body && qsaAll(S.radio, d).length) return { dialog: d };
      return null;
    }, { timeout: SEL.timing.waitElement, what: 'mục "Phản đối" sau khi bấm "Chọn cách giải quyết"', optional: true });
    if (!menu) {
      L('Chẩn đoán — chữ đang hiện: ' + shortLeaves().filter((t) => !before.has(t)).slice(0, 25).join(' | '));
      return { status: 'error', msg: 'Đã bấm "' + labelOf(act) + '" nhưng không thấy mục "Phản đối / Dispute". Bấm "Chép nhật ký" gửi cho người sửa.', log };
    }
    if (menu.item) { click(menu.item); L('Chọn ' + brief(menu.item)); await sleep(SEL.timing.afterClick); }
    else if (menu.card) {
      const ok = await clickChoice(menu.dialog, menu.card);
      L('Chọn thẻ "' + labelOf(menu.card) + '"' + (ok ? '' : ' (nút Tiếp tục chưa sáng)'));
    }

    // 3) đi qua các bước của hộp thoại
    let lastSig = '', stuck = 0;
    for (let step = 0; step < 15; step++) {
      const dlg = await waitFor(() => topDialog(), { timeout: SEL.timing.waitElement, what: 'hộp thoại giải trình' });
      await sleep(400);
      const sig = textOf(dlg).slice(0, 400);
      L('— Bước ' + (step + 1) + ' [' + brief(dlg).slice(0, 40) + ']: ' + sig.split('\n').slice(0, 2).join(' / ').slice(0, 100) + ' | nút: ' + visibleButtons(dlg).join(', '));

      const did = [];
      // lựa chọn (radio)
      const radios = qsaAll(S.radio, dlg).filter((r) => isVisible(r) || isVisible(r.parentElement));
      if (radios.length && !radios.some(isChecked)) {
        let pick = radios.find((r) => S.disputeMenuText.test(labelOf(r)));
        if (!pick) for (const k of reasons) { pick = radios.find((r) => fold(labelOf(r)).includes(k)); if (pick) break; }
        if (!pick) return { status: 'error', msg: 'Không thấy lý do phù hợp. Các lựa chọn: ' + radios.map(labelOf).join(' | ') + ' → thêm từ khoá ở "Lý do"', log };
        click(pick); L('Chọn lý do: ' + labelOf(pick).slice(0, 80)); did.push('chọn lý do “' + labelOf(pick).slice(0, 50) + '”');
        await sleep(300);
      }

      // lựa chọn dạng thẻ (không phải radio): bấm thẻ khớp từ khoá lý do khi nút Tiếp tục còn khoá
      const nextAny = findButton(dlg, S.button, S.nextText, { includeDisabled: true });
      if (!radios.length && nextAny && isDisabled(nextAny)) {
        let card = choiceLeaf(dlg, (t) => S.disputeMenuText.test(t));
        if (!card) for (const k of reasons) { card = choiceLeaf(dlg, (t) => fold(t).includes(k)); if (card) break; }
        if (card) { const ok = await clickChoice(dlg, card); L('Chọn thẻ "' + labelOf(card).slice(0, 60) + '"' + (ok ? '' : ' (nút Tiếp tục vẫn khoá)')); }
      }

      // ô đánh dấu xác nhận
      for (const cb of qsaAll(S.checkbox, dlg)) {
        if ((isVisible(cb) || isVisible(cb.parentElement)) && !isChecked(cb) && !isDisabled(cb)) {
          click(cb); L('Đánh dấu: ' + labelOf(cb).slice(0, 80)); did.push('tick ô xác nhận'); await sleep(150);
        }
      }

      // ô chữ
      const areas = qsaAll(S.textArea, dlg).filter(isVisible);
      const leafAreas = areas.filter((a) => !areas.some((o) => o !== a && a.contains(o)));
      for (const f of leafAreas) {
        const ctx = fieldContext(f);
        const val = S.signatureLabelText.test(ctx) && !/giải thích|explain|lý do|reason|rationale/i.test(ctx) ? opts.fullName : opts.text;
        if (val && !sameText(valueOf(f), val)) { setValue(f, val); L('Điền ' + (val === opts.text ? 'nội dung giải trình' : 'chữ ký') + ' vào ' + brief(f)); did.push('điền ' + (val === opts.text ? 'nội dung' : 'chữ ký')); }
      }
      for (const f of qsaAll(S.textInput, dlg).filter(isVisible)) {
        const ctx = fieldContext(f);
        if (S.signatureLabelText.test(ctx) && opts.fullName && !sameText(valueOf(f), opts.fullName)) { setValue(f, opts.fullName); L('Điền chữ ký vào ' + brief(f)); did.push('điền chữ ký'); }
      }
      await sleep(300);

      // nút
      const next = findButton(dlg, S.button, S.nextText);
      const submit = findButton(dlg, S.button, S.submitText, { includeDisabled: true });
      if (next) {
        if (!(await gate('Bước ' + (step + 1) + (did.length ? ' — đã ' + did.join(', ') : '') + '. Hãy xem hộp thoại trên Studio. Next = bấm “' + labelOf(next) + '”.'))) return Object.assign({ log }, STOPPED);
        if (await pressNext(dlg, next, L)) continue;
        return { status: 'error', msg: 'Bấm "' + labelOf(next) + '" nhưng hộp thoại không đổi (đã thử bấm giữa nút, lớp vỏ, bấm thật). Bấm "Chép nhật ký" gửi cho người sửa.', log };
      }
      if (submit) {
        if (isDisabled(submit)) {
          const en = await waitFor(() => !isDisabled(submit), { timeout: 3000, optional: true });
          if (!en) return { status: 'error', msg: 'Nút Gửi đang bị khoá — còn trường chưa điền', log };
        }
        if (!dryRun && !(await gate('Bước cuối' + (did.length ? ' — đã ' + did.join(', ') : '') + '. Next = BẤM “' + labelOf(submit) + '” GỬI THẬT.'))) return Object.assign({ log }, STOPPED);
        if (dryRun) return { status: 'dry', msg: 'Chạy thử: đã điền xong, dừng trước nút "' + labelOf(submit) + '"', log };
        const subBefore = textOf(dlg);
        click(submit); L('Bấm GỬI ' + brief(submit));
        // Không có phản ứng gì (hộp y nguyên, nút vẫn sáng) → bấm thật đúng 1 lần nữa.
        const reacted = await waitFor(() => { const d = topDialog(); return !d || d !== dlg || !submit.isConnected || isDisabled(submit) || textOf(d) !== subBefore; }, { timeout: 5000, optional: true });
        if (!reacted) {
          try { await trustedClick(submit); L('Nút Gửi không phản ứng → bấm thật'); } catch (e) { L(String(e.message || e)); }
        }
        // Chờ kết quả: hộp giải trình đóng (về lại hộp claim / trang), hoặc hiện màn "đã gửi".
        // Nếu hiện hộp hỏi lại "Bạn có chắc…" có nút Gửi/Xác nhận → bấm đúng 1 lần.
        let confirmed = false;
        const done = await waitFor(() => {
          const d = topDialog();
          if (!d || !dlg.isConnected || !isVisible(dlg)) return 'closed';
          const t = textOf(d);
          if (S.successText.test(t) && t !== subBefore) return 'success';
          if (d !== dlg && !findClaimRows(d).length) {
            if (!confirmed && S.confirmAgainText.test(t)) {
              const b = findButton(d, S.button, S.confirmSendText);
              if (b) { confirmed = true; click(b); L('Hộp hỏi lại → bấm ' + brief(b)); return null; }
            }
            return null;
          }
          if (d !== dlg) return 'closed'; // về lại hộp claim
          return null;
        }, { timeout: 30000, optional: true });
        if (!done) {
          const d = topDialog();
          L('Chẩn đoán — sau 30s hộp vẫn là: ' + (d ? brief(d).slice(0, 40) : '(không có hộp)') + ' | nút: ' + (d ? visibleButtons(d).join(', ') : ''));
          L('Chẩn đoán — chữ đang hiện: ' + (d ? textOf(d).split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 14).join(' / ').slice(0, 500) : ''));
        }
        if (!done) return { status: 'unknown', msg: 'Đã bấm Gửi nhưng không thấy xác nhận — kiểm tra tay trên Studio', log };
        L(done === 'success' ? 'Studio báo đã gửi' : 'Hộp giải trình đã đóng');
        if (done === 'success') {
          const close = topDialog() && findButton(topDialog(), S.button, S.doneText);
          if (close) { click(close); L('Đóng hộp thoại'); await sleep(SEL.timing.afterClick); }
        }
        // Đọc lại trạng thái claim trong hộp claim (nếu còn mở) để cập nhật danh sách.
        const studioStatus = await waitFor(() => {
          const r = findClaimRows();
          if (!r.length) return null;
          const p = r.map((x, i) => parseClaimRow(x, i)).find((c) => fold(c.song) === fold(target.song));
          return p && p.status ? p.status : null;
        }, { timeout: 8000, optional: true });
        if (studioStatus) L('Trạng thái trên Studio: ' + studioStatus);
        return { status: 'ok', msg: 'Đã gửi giải trình' + (studioStatus ? ' — Studio: ' + studioStatus : ''), studioStatus: studioStatus || '', log };
      }
      const nextDisabled = findButton(dlg, S.button, S.nextText, { includeDisabled: true });
      if (nextDisabled) {
        const en = await waitFor(() => !isDisabled(nextDisabled), { timeout: 3000, optional: true });
        if (en) continue;
        return { status: 'error', msg: 'Nút "' + labelOf(nextDisabled) + '" đang bị khoá — còn trường chưa điền', log };
      }
      if (sig === lastSig && ++stuck >= 2) break;
      lastSig = sig;
      await sleep(800);
    }
    const dl = topDialog();
    if (dl) {
      // Ghi mã từng ký tự của các nút trông giống Tiếp/Gửi mà không khớp — để biết trang dùng chữ gì.
      const esc = (t) => t.replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
      qsaAll(S.button, dl).filter((b) => isVisible(b) && /^(tiep|continue|next|gui|submit)/.test(fold(labelOf(b))))
        .forEach((b) => L('Chẩn đoán — nút "' + labelOf(b).slice(0, 30) + '" mã: ' + esc(((b.innerText || b.textContent || '') + '').slice(0, 30)) + ' | ' + describe(b) + (isDisabled(b) ? ' (khoá)' : '')));
    }
    return { status: 'error', msg: 'Không đi tiếp được trong hộp thoại (không thấy nút Tiếp/Gửi). Nút thấy được: ' + (dl ? visibleButtons(dl).join(', ') : '(không có hộp)'), log };
  }

  // Kiểm tra nhanh selector trên trang hiện tại (để sửa selectors.js khi Studio đổi giao diện).
  function probe() {
    const out = { url: location.href };
    for (const k of ['videoRow', 'videoTitleLink', 'restrictionsCell', 'nextPageButton', 'dialog']) out[k] = qsaAny(S[k]).length;
    out.claimRows = findClaimRows().length;
    out.selectActionButtons = selectActionIn(document).length;
    const d = topDialog();
    out.topDialog = d ? brief(d) : null;
    if (d) {
      out.dialogButtons = qsaAll(S.button, d).filter(isVisible).map(labelOf).filter(Boolean).slice(0, 20);
      out.dialogRadios = qsaAll(S.radio, d).map(labelOf).slice(0, 10);
    }
    return out;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const handlers = {
      ping: async () => ({ site: 'studio', url: location.href }),
      listClaimVideos: (m) => listClaimVideos(m),
      scanList: (m) => { stopRequested = false; return scanList(m); },
      stop: async () => { stopRequested = true; return true; },
      readClaims: (m) => readClaims(m),
      disputeClaim: (m) => disputeClaim(m),
      probe: async () => probe(),
    };
    const h = handlers[msg && msg.type];
    if (!h) return false;
    Promise.resolve().then(() => h(msg)).then((data) => sendResponse({ ok: true, data }), (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  });
})();
