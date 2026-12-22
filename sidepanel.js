// Side panel: giao diện 3 bước + điều khiển chạy hàng loạt trên tab Studio / DistroKid.
(() => {
  'use strict';
  const Y = window.YTCH;
  const SEL = Y.SEL;
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const HAS_CHROME = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
  const HAS_TABS = HAS_CHROME && !!chrome.tabs;

  const DEFAULT_REASONS = ['Nội dung gốc', 'Original content', 'Tôi sở hữu', 'I own', 'Giấy phép', 'License'];
  const DEFAULT_SETTINGS = { template: Y.DEFAULT_TEMPLATE, signature: 'Thành Vinh', fullName: 'Thành Vinh', reasons: DEFAULT_REASONS.join('\n'), dryRun: false, realDefault: true, distrokidUrl: '', stepMode: true };

  const state = {
    items: [],
    scanMeta: {},
    catalog: { songs: [], existing: [], url: '', readAt: '' },
    overrides: {},
    results: { allow: {}, dispute: {} },
    settings: Object.assign({}, DEFAULT_SETTINGS),
    selected: {}, // claimKey → true: các claim người dùng tick chọn để xử lý
  };
  const KEYS = ['items', 'scanMeta', 'catalog', 'overrides', 'results', 'settings', 'selected'];
  let running = false, stopFlag = false;
  const logLines = [];

  // ---------------- lưu trữ ----------------
  async function storageGet() {
    if (HAS_CHROME) return chrome.storage.local.get(KEYS);
    const o = {};
    for (const k of KEYS) { try { const v = localStorage.getItem('ytch:' + k); if (v) o[k] = JSON.parse(v); } catch (e) { /* bỏ qua */ } }
    return o;
  }
  async function save(...keys) {
    const o = {};
    for (const k of (keys.length ? keys : KEYS)) o[k] = state[k];
    if (HAS_CHROME) return chrome.storage.local.set(o);
    for (const k in o) { try { localStorage.setItem('ytch:' + k, JSON.stringify(o[k])); } catch (e) { /* bỏ qua */ } }
  }

  // ---------------- tiện ích ----------------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function log(msg) {
    const t = new Date().toLocaleTimeString('vi-VN', { hour12: false });
    logLines.push('[' + t + '] ' + msg);
    if (logLines.length > 500) logLines.splice(0, logLines.length - 500);
    const el = $('log');
    el.textContent = logLines.join('\n');
    el.scrollTop = el.scrollHeight;
    if (running) $('runText').textContent = msg.slice(0, 120);
    persistLog();
  }
  // Nhật ký được lưu lại để mở lại side panel / tải lại extension vẫn còn.
  let logT = null;
  function persistLog() {
    clearTimeout(logT);
    logT = setTimeout(() => {
      const v = logLines.slice(-300);
      if (HAS_CHROME) chrome.storage.local.set({ logs: v }).catch(() => {});
      else { try { localStorage.setItem('ytch:logs', JSON.stringify(v)); } catch (e) { /* bỏ qua */ } }
    }, 300);
  }
  async function restoreLog() {
    try {
      const v = HAS_CHROME ? (await chrome.storage.local.get('logs')).logs : JSON.parse(localStorage.getItem('ytch:logs') || 'null');
      if (Array.isArray(v) && v.length) { logLines.unshift(...v); $('log').textContent = logLines.join('\n'); }
    } catch (e) { /* bỏ qua */ }
  }
  function setInfo(id, html) { $(id).innerHTML = html || ''; }
  function badge(text, cls) { return '<span class="badge ' + (cls || '') + '">' + esc(text) + '</span>'; }

  const STATUS = {
    ok: ['✓ xong', 'b-ok'], clicked: ['đã bấm', 'b-info'], dry: ['chạy thử OK', 'b-info'], error: ['✗ lỗi', 'b-err'],
    skip: ['bỏ qua', 'b-warn'], unknown: ['? chưa rõ', 'b-warn'], sent: ['✓ đã gửi', 'b-ok'],
  };
  function statusBadge(prefix, r) {
    if (!r) return '';
    const s = STATUS[r.status] || [r.status, ''];
    return '<span class="badge ' + s[1] + '" title="' + esc(r.msg || '') + '">' + esc(prefix + s[0]) + '</span>';
  }

  function resolved() { return Y.resolveClaims(state.items, state.catalog.songs, state.overrides); }
  function pairKey(videoId, song) { return videoId + '|' + Y.songId(song); }
  function existingSet() {
    const set = new Set();
    for (const e of state.catalog.existing || []) {
      if (e.isrc) { set.add(e.videoId + '|' + e.isrc); set.add(e.videoId + '#' + e.isrc); }
      if (e.title) { set.add(e.videoId + '|' + e.title); set.add(e.videoId + '#' + Y.titleKey(e.title, { keepVol: true, folded: true })); }
    }
    for (const [k, r] of Object.entries(state.results.allow)) if (r.status === 'ok') set.add(k);
    return set;
  }
  // Claim này đã có trên danh sách allowlist của DistroKid? (khớp theo ISRC, hoặc theo tên bài nếu trang không ghi ISRC)
  function isAllowlisted(c, ex) {
    ex = ex || existingSet();
    if (c.dk && ex.has(pairKey(c.videoId, c.dk))) return true;
    const isrcs = [c.dk && c.dk.isrc, c.isrc].filter(Boolean);
    if (isrcs.some((i) => ex.has(c.videoId + '#' + i))) return true;
    const titles = [c.dk && c.dk.title, c.song].filter(Boolean);
    return titles.some((t) => ex.has(c.videoId + '#' + Y.titleKey(t, { keepVol: true, folded: true })));
  }
  // Claim đã allowlist thì không chọn được (không cần allowlist lại).
  const selectedKeys = () => {
    const ex = existingSet();
    const done = new Set(resolved().filter((c) => isAllowlisted(c, ex)).map((c) => c.key));
    return new Set(Object.keys(state.selected || {}).filter((k) => state.selected[k] && !done.has(k)));
  };

  function matchBadge(c) {
    if (!state.catalog.songs.length) return ['Chưa có danh sách bài', 'b-info'];
    if (c.source === 'auto') return [c.match.level === 'isrc' ? 'Khớp ISRC' : 'Khớp', 'b-ok'];
    if (c.source === 'manual') return ['Chọn tay', 'b-info'];
    if (c.source === 'fuzzy') return ['Gần đúng – kiểm tra', 'b-warn'];
    if (c.match.level === 'ambiguous') return ['Trùng tên – chọn bài', 'b-warn'];
    return ['Bài lạ', 'b-err'];
  }

  // ---------------- hiển thị ----------------
  function renderSummary() {
    const res = resolved();
    const vids = new Set(state.items.map((c) => c.videoId)).size;
    const ok = res.filter((c) => c.source === 'auto' || c.source === 'manual').length;
    const foreign = res.filter((c) => !c.dk).length;
    const parts = [];
    if (state.items.length) parts.push(vids + ' video · ' + state.items.length + ' claim');
    if (state.items.length && state.catalog.songs.length) parts.push(ok + ' khớp bài', foreign + ' chưa ghép/bài lạ');
    if (state.catalog.songs.length) parts.push(state.catalog.songs.length + ' bài DistroKid');
    $('summary').textContent = parts.length ? parts.join(' · ') : 'Chưa có dữ liệu';
    const dry = state.settings.dryRun;
    $('dryRun').checked = dry;
    $('dryRun').parentElement.classList.toggle('off', !dry);
    $('dryRun').nextElementSibling.textContent = dry ? 'Chạy thử (không bấm gửi)' : 'CHẠY THẬT';
  }

  function renderScanInfo() {
    const m = state.scanMeta || {};
    if (!state.items.length) { setInfo('scanInfo', ''); return; }
    const vids = new Set(state.items.map((c) => c.videoId)).size;
    let h = '<strong>' + state.items.length + '</strong> claim trên <strong>' + vids + '</strong> video';
    if (m.scannedAt) h += ' <span class="muted">· quét lúc ' + esc(new Date(m.scannedAt).toLocaleString('vi-VN')) + '</span>';
    if (m.errors && m.errors.length) h += '<br><span class="badge b-err">' + m.errors.length + ' video đọc lỗi</span> <span class="muted">xem nhật ký</span>';
    setInfo('scanInfo', h);
  }

  function renderCatalogInfo() {
    const c = state.catalog;
    if (!c.songs.length && !(c.existing || []).length) { setInfo('catalogInfo', '<span class="muted">Chưa có danh sách bài. Mở trang allowlist DistroKid rồi bấm “Đọc danh sách bài”.</span>'); return; }
    let h = '<strong>' + c.songs.length + '</strong> bài · <strong>' + (c.existing || []).length + '</strong> URL đã allowlist';
    const when = c.refreshedAt || c.readAt;
    if (when) h += ' <span class="muted">· cập nhật lúc ' + esc(new Date(when).toLocaleString('vi-VN')) + '</span>';
    if (state.items.length) {
      const ex = existingSet(), res = resolved();
      const done = res.filter((x) => isAllowlisted(x, ex)).length;
      h += '<br>' + badge('✓ ' + done + ' claim đã allowlist', 'b-ok') + ' ' + badge((res.length - done) + ' chưa allowlist', res.length - done ? 'b-warn' : '');
    }
    const exl = c.existing || [];
    if (exl.length) {
      h += '<details class="sub"><summary>Xem ' + exl.length + ' URL đọc được từ DistroKid</summary>' +
        exl.map((e) => '<div class="cm">' + esc((e.title || '(không rõ tên)') + ' · ' + (e.isrc || 'không ISRC') + ' · ') + '<a href="' + esc(Y.videoUrl(e.videoId)) + '" target="_blank">' + esc(Y.videoUrl(e.videoId)) + '</a></div>').join('') + '</details>';
    }
    setInfo('catalogInfo', h);
  }

  function songOptions(selected) {
    const selId = selected ? Y.songId(selected) : '';
    let h = '<option value="">— Không ghép (bài lạ) —</option>';
    for (const s of state.catalog.songs) {
      const id = Y.songId(s);
      h += '<option value="' + esc(id) + '"' + (id === selId ? ' selected' : '') + '>' + esc(s.title + (s.isrc ? ' (' + s.isrc + ')' : '')) + '</option>';
    }
    return h;
  }

  function disputeState(c) {
    const r = state.results.dispute[c.key];
    if (r && r.status === 'ok') return 'done';
    if (r && (r.status === 'error' || r.status === 'unknown')) return 'err';
    return 'todo';
  }
  function shownClaims() {
    const f = $('claimFilter').value;
    const q = Y.fold($('claimSearch').value.trim());
    const ex = existingSet();
    return resolved().filter((c) => {
      if (q && !Y.fold([c.videoTitle, c.song, c.claimant, c.videoId].join(' ')).includes(q)) return false;
      if (f === 'allowed') return isAllowlisted(c, ex);
      if (f === 'notallowed') return !isAllowlisted(c, ex);
      if (f === 'selected') return !!state.selected[c.key];
      if (f === 'todo' || f === 'err' || f === 'done') return disputeState(c) === f;
      if (f === 'review') return c.source === 'fuzzy' || (!c.dk && c.match.level);
      if (f === 'foreign') return !c.dk;
      if (f === 'ok') return c.source === 'auto' || c.source === 'manual';
      return true;
    });
  }

  function renderClaims() {
    const ex = existingSet();
    const list = shownClaims();
    $('delShownBtn').disabled = running || !list.length;
    const nSel = selectedKeys().size;
    $('selCount').textContent = nSel ? 'Đã chọn ' + nSel + ' claim' : 'Chưa chọn claim nào (để trống = xử lý theo mặc định)';
    $('selShownBtn').disabled = !list.length;
    const never = !(state.catalog.refreshedAt || state.catalog.readAt);
    $('allowHint').hidden = !never || !state.items.length;
    const ex0 = existingSet();
    if (!never && state.items.length && !(state.catalog.existing || []).length) {
      $('allowHint').hidden = false;
      $('allowHint').textContent = 'Đã đọc DistroKid nhưng không thấy URL nào đã allowlist. Hãy mở đúng trang allowlist (có danh sách URL bên trên ô “YouTube URL”) rồi bấm “↻ Làm mới trạng thái”.';
    } else if (never) {
      $('allowHint').textContent = 'Chưa biết bài nào đã allowlist. Mở trang allowlist của DistroKid rồi bấm “↻ Làm mới trạng thái”.';
    } else if (state.items.length && ![...state.items].some((c) => (state.catalog.existing || []).some((e) => e.videoId === c.videoId))) {
      $('allowHint').hidden = false;
      $('allowHint').textContent = 'DistroKid có ' + state.catalog.existing.length + ' URL đã allowlist nhưng không URL nào thuộc video trong danh sách claim này (so theo ID video).';
    }
    $('selNoneClaimBtn').disabled = !nSel;
    if (!state.items.length) { $('claimList').innerHTML = '<div class="empty">Chưa có claim. Quét ở bước 1 hoặc dán JSON.</div>'; return; }
    $('claimCount').textContent = list.length === state.items.length ? state.items.length + ' claim' : list.length + '/' + state.items.length + ' claim';
    if (!list.length) { $('claimList').innerHTML = '<div class="empty">Không có claim nào trong bộ lọc này.</div>'; return; }
    const groups = new Map();
    for (const c of list) { if (!groups.has(c.videoId)) groups.set(c.videoId, []); groups.get(c.videoId).push(c); }
    // Bài đã allowlist xuống cuối: trong từng video, và video đã xong hết xuống cuối danh sách (giữ nguyên thứ tự cũ trong mỗi nhóm).
    const isDone = (c) => isAllowlisted(c, ex);
    const ordered = [...groups.values()].map((cs) => [...cs.filter((c) => !isDone(c)), ...cs.filter(isDone)]);
    const rank = (cs) => (cs.every(isDone) ? 1 : 0);
    ordered.sort((a, b) => rank(a) - rank(b));
    $('claimList').innerHTML = ordered.map((cs) => {
      const v = cs[0];
      const pickable = cs.filter((c) => !isAllowlisted(c, ex));
      const allSel = pickable.length > 0 && pickable.every((c) => state.selected[c.key]);
      const nDone = cs.filter((c) => isAllowlisted(c, ex)).length;
      return '<div class="vgroup"><div class="vh"><input type="checkbox" class="pick" data-pickvideo="' + esc(v.videoId) + '"' + (allSel ? ' checked' : '') + (pickable.length ? '' : ' disabled') + ' title="Chọn / bỏ chọn các claim chưa allowlist của video này">' +
        '<a class="vt" href="' + esc(v.url) + '" target="_blank" title="' + esc(v.videoTitle) + '">' + esc(v.videoTitle || v.videoId) + '</a>' +
        (nDone ? badge('✓ ' + nDone + '/' + cs.length + ' đã allowlist', nDone === cs.length ? 'b-ok' : 'b-info') : '') +
        '<span class="muted">' + cs.length + ' claim</span><button class="linkbtn del" data-delvideo="' + esc(v.videoId) + '" title="Xoá các claim đang hiện của video này">✕</button></div>' +
        cs.map(claimHtml).join('') + '</div>';
    }).join('');
  }

  function claimHtml(c) {
    const ex = existingSet();
    {
      const [bt, bc] = matchBadge(c);
      const allowRes = c.dk ? state.results.allow[pairKey(c.videoId, c.dk)] : null;
      const disRes = state.results.dispute[c.key];
      const res = [];
      const allowed = isAllowlisted(c, ex);
      const readOnce = !!(state.catalog.refreshedAt || state.catalog.readAt);
      if (allowed) res.push(badge('✓ Đã allowlist trên DistroKid', 'b-ok'));
      else if (readOnce && !(state.results.allow[c.dk ? pairKey(c.videoId, c.dk) : ''])) res.push(badge('Chưa allowlist', 'b-warn'));
      else if (!readOnce) res.push(badge('Chưa kiểm tra allowlist', ''));
      else if (allowRes) res.push(statusBadge('Allowlist: ', allowRes));
      if (disRes) res.push(statusBadge('Giải trình: ', disRes.status === 'ok' ? Object.assign({}, disRes, { status: 'sent' }) : disRes));
      if (!c.canDispute) res.push(badge(c.status || 'Không có nút giải trình', 'b-warn'));
      const accept = c.source === 'fuzzy' ? ' <button class="linkbtn" data-accept="' + esc(c.key) + '" data-song="' + esc(Y.songId(c.dk)) + '">Đúng bài này</button>' : '';
      const errOf = (r, pre) => r && (r.status === 'error' || r.status === 'unknown') ? '<div class="err" title="' + esc(r.msg) + '">' + esc(pre + r.msg) + '</div>' : '';
      const errMsg = errOf(disRes, '') + (allowed ? '' : errOf(allowRes, 'Allowlist: '));
      const sent = disRes && disRes.status === 'ok';
      return '<div class="claim' + (allowed ? ' is-done' : '') + (sent ? ' is-sent' : '') + '">' +
        '<div class="ct"><input type="checkbox" class="pick" data-pick="' + esc(c.key) + '"' + (state.selected[c.key] && !allowed ? ' checked' : '') + (allowed ? ' disabled title="Đã allowlist — không cần chọn"' : ' title="Chọn claim này để xử lý"') + '>' +
        '<div class="cs">🎵 <strong>' + esc(c.song || '(không rõ tên)') + '</strong>' + (c.claimant ? ' — ' + esc(c.claimant) : '') + accept + '</div>' +
        (state.catalog.songs.length ? badge(bt, bc) : '') + (allowed ? '' : '<button class="btn small addone" data-add="' + esc(c.key) + '"' + (running ? ' disabled' : '') + ' title="Thêm riêng claim này vào allowlist DistroKid">Add</button>') + '<button class="linkbtn del" data-del="' + esc(c.key) + '" title="Xoá claim này khỏi danh sách">✕</button></div>' +
        '<div class="cm">' + esc([c.type, c.impact].filter(Boolean).join(' · ')) + '</div>' +
        '<div class="cm curl">URL cần allowlist: <a href="' + esc(Y.videoUrl(c.videoId)) + '" target="_blank">' + esc(Y.videoUrl(c.videoId)) + '</a></div>' +
        (state.catalog.songs.length ? '<select data-key="' + esc(c.key) + '">' + songOptions(c.dk) + '</select>' : '') +
        (res.length ? '<div class="res">' + res.join('') + '</div>' : '') + errMsg +
        '</div>';
    }
  }

  function vars(c) {
    return {
      signature: state.settings.signature, song: c ? (c.dk ? c.dk.title : c.song) : 'Vol 1. Tên bài', claimant: c ? c.claimant : 'HHH3',
      isrc: c && c.dk ? c.dk.isrc : 'QTAF00000000', videoUrl: c ? c.url : 'https://www.youtube.com/watch?v=xxxxxxxxxxx',
      videoTitle: c ? c.videoTitle : 'Tên video', videoId: c ? c.videoId : '',
    };
  }
  function renderPreview() {
    const first = resolved().find((c) => c.dk) || null;
    $('preview').textContent = Y.fillTemplate(state.settings.template, vars(first));
  }

  // Claim đã chạy thử OK, còn giải trình được và chưa gửi → gợi ý gửi thật.
  function dryOkClaims() {
    return resolved().filter((c) => { const r = state.results.dispute[c.key]; return r && r.status === 'dry' && c.canDispute; });
  }
  function renderDisputeInfo() {
    const n = dryOkClaims().length;
    $('sendDryBtn').hidden = !n;
    $('sendDryBtn').textContent = 'Gửi thật ' + n + ' mục chạy thử OK…';
    const r = Object.values(state.results.dispute);
    if (!r.length) { setInfo('disputeInfo', ''); return; }
    const cnt = {}; for (const x of r) cnt[x.status] = (cnt[x.status] || 0) + 1;
    const byKey = new Map(state.items.map((c) => [Y.claimKey(c), c]));
    const recent = Object.entries(state.results.dispute).sort((x, y) => String(y[1].at || '').localeCompare(String(x[1].at || ''))).slice(0, 15)
      .map(([k, r]) => {
        const c = byKey.get(k);
        return '<div class="cm"><strong>' + esc(c ? c.song : k.split('|')[1]) + '</strong> ' + statusBadge('', r) + '<br>' + esc(r.msg || '') + '</div>';
      }).join('');
    setInfo('disputeInfo', Object.entries(cnt).map(([k, n]) => badge((STATUS[k] || [k])[0] + ': ' + n, (STATUS[k] || [])[1])).join(' ') + '<div class="recent">' + recent + '</div>');
  }

  function renderSettings() {
    $('tpl').value = state.settings.template;
    $('signature').value = state.settings.signature;
    $('fullName').value = state.settings.fullName;
    $('reasons').value = state.settings.reasons;
  }

  function renderAll() {
    renderSummary(); renderScanInfo(); renderCatalogInfo(); renderClaims(); renderPreview(); renderDisputeInfo(); syncAllowBtn();
  }

  // ---------------- điều khiển tab ----------------
  const SITES = {
    studio: { patterns: ['https://studio.youtube.com/*'], home: () => 'https://studio.youtube.com/', files: ['lib/core.js', 'lib/selectors.js', 'lib/dom.js', 'content/studio.js'] },
    distrokid: { patterns: ['https://distrokid.com/*', 'https://*.distrokid.com/*'], home: () => state.settings.distrokidUrl || SEL.distrokid.defaultUrl, files: ['lib/core.js', 'lib/selectors.js', 'lib/dom.js', 'content/distrokid.js'] },
  };

  function needTabs() { if (!HAS_TABS) throw new Error('Chỉ chạy được khi mở trong extension (side panel).'); }

  // Cửa sổ làm việc riêng: chạy ở đó để bạn dùng tab khác thoải mái (không giật tab về).
  const WORK_WINDOW = false; // luôn chạy ở tab đang mở của trình duyệt này (đã bỏ tuỳ chọn "cửa sổ mới riêng", bất kể giá trị cũ đã lưu)
  let workWindowId = null;
  async function liveWorkWindow() {
    if (workWindowId == null && chrome.storage.session) {
      try { workWindowId = (await chrome.storage.session.get('workWindowId')).workWindowId ?? null; } catch (e) { /* bỏ qua */ }
    }
    if (workWindowId != null) { try { await chrome.windows.get(workWindowId); return workWindowId; } catch (e) { workWindowId = null; } }
    return null;
  }
  async function getTab(site, { activate = true, here = false } = {}) {
    needTabs();
    if (WORK_WINDOW && !here) { // mặc định: chạy ở tab đang mở của trình duyệt này (không còn tuỳ chọn cửa sổ riêng)
      const patterns = SITES[site].patterns;
      let wid = await liveWorkWindow();
      if (wid == null) {
        const url = site === 'studio' && state.scanMeta.channelId ? 'https://studio.youtube.com/channel/' + state.scanMeta.channelId + '/videos/upload' : SITES[site].home();
        log('Mở cửa sổ làm việc riêng (đừng thu nhỏ cửa sổ đó; bạn dùng tab khác thoải mái).');
        const w = await chrome.windows.create({ url, focused: false, width: 1280, height: 900, type: 'normal' });
        workWindowId = w.id;
        if (chrome.storage.session) chrome.storage.session.set({ workWindowId }).catch(() => {});
        await waitLoad(w.tabs[0].id, { timeout: SEL.timing.pageLoad });
        return chrome.tabs.get(w.tabs[0].id);
      }
      const tabs = await chrome.tabs.query({ windowId: wid, url: patterns });
      let tab = tabs[0];
      if (!tab) {
        tab = await chrome.tabs.create({ windowId: wid, url: SITES[site].home(), active: true });
        await waitLoad(tab.id, { timeout: SEL.timing.pageLoad });
      } else if (!tab.active) await chrome.tabs.update(tab.id, { active: true }); // chỉ đổi tab trong cửa sổ riêng
      return chrome.tabs.get(tab.id);
    }
    const win = await chrome.windows.getCurrent().catch(() => null);
    const tabs = await chrome.tabs.query({ url: SITES[site].patterns });
    let tab = tabs.find((t) => t.active && (!win || t.windowId === win.id)) ||
      tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (!tab) {
      const url = SITES[site].home();
      log('Mở tab mới: ' + url);
      tab = await chrome.tabs.create({ url, active: true });
      await waitLoad(tab.id, { timeout: SEL.timing.pageLoad });
    } else if (activate && !tab.active) {
      await chrome.tabs.update(tab.id, { active: true });
    }
    return chrome.tabs.get(tab.id);
  }

  // Chờ tab tải xong. Nếu fresh=true thì chờ có lượt "loading" mới rồi mới tính "complete".
  function waitLoad(tabId, { timeout = 40000, fresh = false } = {}) {
    return new Promise((resolve) => {
      let seenLoading = !fresh, done = false;
      const finish = (v) => { if (done) return; done = true; clearTimeout(t); chrome.tabs.onUpdated.removeListener(fn); resolve(v); };
      const fn = (id, info) => {
        if (id !== tabId) return;
        if (info.status === 'loading') seenLoading = true;
        if (info.status === 'complete' && seenLoading) finish(true);
      };
      const t = setTimeout(() => finish(false), timeout);
      chrome.tabs.onUpdated.addListener(fn);
      if (!fresh) chrome.tabs.get(tabId).then((tb) => { if (tb.status === 'complete') finish(true); }).catch(() => finish(false));
    });
  }

  async function navigate(tabId, url) {
    const p = waitLoad(tabId, { timeout: SEL.timing.pageLoad, fresh: true });
    await chrome.tabs.update(tabId, { url });
    const ok = await p;
    if (!ok) log('⚠ Tải trang lâu: ' + url);
    await sleep(800);
  }

  function withTimeout(p, ms, what) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Quá thời gian: ' + (what || ''))), ms))]);
  }

  async function inject(tabId) {
    const tab = await chrome.tabs.get(tabId);
    const site = /studio\.youtube\.com/.test(tab.url || '') ? 'studio' : (/distrokid\.com/.test(tab.url || '') ? 'distrokid' : null);
    if (!site) throw new Error('Tab không phải YouTube Studio / DistroKid: ' + tab.url);
    await chrome.scripting.executeScript({ target: { tabId }, files: SITES[site].files });
  }

  async function send(tabId, msg, timeout) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = await withTimeout(chrome.tabs.sendMessage(tabId, msg), timeout || 60000, msg.type);
        if (!r) throw new Error('Trang không phản hồi');
        if (!r.ok) throw new Error(r.error);
        return r.data;
      } catch (e) {
        const m = String(e && e.message || e);
        if (attempt < 3 && /Receiving end|Could not establish|message (port|channel) closed|context invalidated|Trang không phản hồi/i.test(m)) {
          await sleep(700);
          try { await inject(tabId); } catch (ie) { log('   (nạp content script lỗi: ' + (ie && ie.message || ie) + ')'); if (attempt === 2) throw ie; }
          continue;
        }
        throw e;
      }
    }
  }
  const waitReady = (tabId) => send(tabId, { type: 'ping' }, 10000);

  // Mở khoá confirm("Are you sure? This can't be undone.") một lần, trong 8 giây, ở MAIN world của trang.
  async function armConfirm(tabId) {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [SEL.distrokid.confirmText.source],
      func: (reSrc) => {
        const re = new RegExp(reSrc, 'i');
        window.__ytchArm = Date.now();
        if (!window.__ytchPatched) {
          const orig = window.confirm;
          window.confirm = function (msg) {
            if (window.__ytchArm && Date.now() - window.__ytchArm < 8000 && re.test(String(msg))) {
              window.__ytchArm = 0;
              return true;
            }
            return orig.apply(this, arguments);
          };
          window.__ytchPatched = true;
        }
      },
    });
  }

  // ---------------- khung chạy ----------------
  const ACTION_BTNS = ['listSongsBtn', 'findUnresolvedBtn', 'checkAllowBtn', 'clearScanBtn', 'scanAllBtn', 'scanHereBtn', 'readCatalogBtn', 'allowBtn', 'disputeBtn', 'sendDryBtn', 'loadJsonBtn', 'catalogPasteBtn', 'clearBtn', 'probeBtn'];
  function progress(i, n, text) {
    $('runProg').max = Math.max(n, 1); $('runProg').value = i;
    if (text) $('runText').textContent = (n ? '(' + i + '/' + n + ') ' : '') + text;
  }
  // Bấm "thật" qua chrome.debugger khi trang không nhận cú bấm giả lập. Chỉ gắn khi content script xin,
  // gỡ ngay khi việc đang chạy kết thúc (dải "đang gỡ lỗi" của Chrome biến mất theo).
  const dbgTabs = new Set();
  if (HAS_TABS && chrome.debugger) chrome.debugger.onDetach.addListener((src) => dbgTabs.delete(src.tabId));
  async function dbgOp(tabId, m) {
    if (!chrome.debugger) throw new Error('trình duyệt này không hỗ trợ chrome.debugger (Firefox) hoặc thiếu quyền — tải lại tiện ích');
    const t = { tabId };
    if (m.op === 'attach') {
      if (dbgTabs.has(tabId)) return { ok: true, fresh: false };
      await chrome.debugger.attach(t, '1.3');
      dbgTabs.add(tabId);
      log('   (bấm thật: gắn chrome.debugger vào tab — Chrome hiện dải "đang gỡ lỗi", tự tắt khi xong)');
      return { ok: true, fresh: true };
    }
    if (m.op === 'click') {
      const x = Number(m.x), y = Number(m.y);
      const ev = (type, extra) => chrome.debugger.sendCommand(t, 'Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'none', clickCount: 0, pointerType: 'mouse' }, extra || {}));
      await ev('mouseMoved');
      await ev('mousePressed', { button: 'left', buttons: 1, clickCount: 1 });
      await ev('mouseReleased', { button: 'left', buttons: 0, clickCount: 1 });
      return { ok: true };
    }
    if (m.op === 'detach') { await dbgDetachAll(); return { ok: true }; }
    throw new Error('op lạ: ' + m.op);
  }
  async function dbgDetachAll() {
    for (const tabId of [...dbgTabs]) { try { await chrome.debugger.detach({ tabId }); } catch (e) { /* đã gỡ */ } dbgTabs.delete(tabId); }
  }

  async function run(label, fn) {
    if (running) return;
    running = true; stopFlag = false;
    $('runbar').hidden = false; progress(0, 1, label + '…');
    ACTION_BTNS.forEach((id) => { $(id).disabled = true; });
    log('▶ ' + label + (HAS_CHROME && chrome.runtime.getManifest ? ' (tiện ích v' + chrome.runtime.getManifest().version + ')' : ''));
    try { await fn(); log('■ Xong: ' + label); } catch (e) { log('✗ ' + label + ': ' + (e && e.message || e)); alert(label + ' lỗi:\n' + (e && e.message || e)); }
    finally {
      if (HAS_TABS && chrome.debugger) await dbgDetachAll();
      running = false; $('runbar').hidden = true;
      ACTION_BTNS.forEach((id) => { $(id).disabled = false; });
      renderAll();
    }
  }

  // ---------------- BƯỚC 1: quét ----------------
  const claimsUrl = (id) => SEL.studio.claimsPageUrl.replace('{id}', id);

  function mergeItems(newItems, videoIds, replaceAll) {
    const norm = Y.parseScanJson({ items: newItems });
    if (replaceAll) state.items = norm;
    else {
      const ids = new Set(videoIds || norm.map((c) => c.videoId));
      state.items = Y.dedupeClaims(state.items.filter((c) => !ids.has(c.videoId)).concat(norm));
    }
  }

  // Mở trang Nội dung (trang 1) của kênh trên tab Studio.
  async function openContentList() {
    let tab = await getTab('studio');
    const re = /studio\.youtube\.com\/channel\/(UC[\w-]+)/;
    let m = (tab.url || '').match(re) || (state.scanMeta.channelId ? [0, state.scanMeta.channelId] : null);
    if (!m) {
      await navigate(tab.id, 'https://studio.youtube.com/');
      for (let i = 0; i < 30 && !m; i++) { await sleep(500); tab = await chrome.tabs.get(tab.id); m = (tab.url || '').match(re); }
    }
    if (!m) throw new Error('Không thấy kênh — hãy đăng nhập YouTube Studio rồi thử lại.');
    await navigate(tab.id, 'https://studio.youtube.com/channel/' + m[1] + '/videos/upload');
    await waitReady(tab.id);
    return { tab, channelId: m[1] };
  }

  async function scanAll() {
    await run('Quét cả kênh', async () => {
      const { tab, channelId } = await openContentList();
      log('Quét trang Nội dung: mỗi video có thông báo → mở "Xem chi tiết" → đọc claim…');
      const r = await send(tab.id, { type: 'scanList' }, 3600000);
      log('Đã xem ' + r.scanned + ' video (' + r.pages + ' trang): ' + r.videos.length + ' video đọc được claim, ' + r.errors.length + ' lỗi.');
      for (const v of r.videos) log('• ' + (v.videoTitle || v.videoId) + ': ' + r.claims.filter((c) => c.videoId === v.videoId).map((c) => c.song + (c.claimant ? ' – ' + c.claimant : '')).join('; '));
      const items = r.claims.slice();
      const done = r.videos.map((v) => v.videoId);
      const errors = [];
      // Video mở hộp claim lỗi → thử trang claim riêng của video.
      for (let i = 0; i < r.errors.length; i++) {
        if (stopFlag) break;
        const v = r.errors[i];
        progress(i, r.errors.length, 'Thử lại: ' + (v.videoTitle || v.videoId));
        try {
          await navigate(tab.id, claimsUrl(v.videoId));
          await waitReady(tab.id);
          const rr = await send(tab.id, { type: 'readClaims', videoId: v.videoId, videoTitle: v.videoTitle }, 60000);
          items.push(...rr.claims); done.push(v.videoId);
          log('• (trang riêng) ' + (v.videoTitle || v.videoId) + ': ' + rr.claims.map((c) => c.song).join('; '));
        } catch (e) {
          errors.push(v);
          log('✗ ' + (v.videoTitle || v.videoId) + ': ' + v.error);
        }
      }
      if (r.scanned && !r.videos.length && !r.errors.length) log('⚠ Không thấy video nào có thông báo bản quyền ở cột "Thông báo". Nếu sai, bấm "Kiểm tra selector Studio" và gửi nhật ký.');
      const complete = !stopFlag && !errors.length;
      mergeItems(items, done, complete);
      state.scanMeta = { scannedAt: new Date().toISOString(), channelId, errors };
      await save('items', 'scanMeta');
    });
  }

  async function scanHere() {
    await run('Đọc hộp claim đang mở', async () => {
      const tab = await getTab('studio', { here: true });
      await waitReady(tab.id);
      const r = await send(tab.id, { type: 'readClaims', timeout: 2500, optional: true }, 30000);
      if (!r.claims.length) throw new Error('Chưa có hộp claim nào đang mở trên tab Studio.\nNút này chỉ để đọc 1 video lẻ: rê chuột vào ô “Thông báo” của video → bấm “Xem chi tiết” → khi hộp claim hiện ra thì bấm lại nút này.\n(Quét cả kênh thì không cần nút này.)');
      if (!r.videoId) throw new Error('Không xác định được video của hộp claim đang mở. Mở hộp claim từ trang Nội dung (rê chuột vào ô Thông báo → Xem chi tiết) rồi thử lại.');
      mergeItems(r.claims, [r.videoId], false);
      state.scanMeta = Object.assign({}, state.scanMeta, { scannedAt: new Date().toISOString() });
      log('Đọc ' + r.claims.length + ' claim của "' + (r.videoTitle || r.videoId) + '"');
      await save('items', 'scanMeta');
    });
  }

  // Lấy tên các bài trong hộp claim đang mở mà nút "Chọn cách giải quyết" còn sáng (chưa giải trình / chưa bị mờ)
  let songNames = [];
  async function listSongs() {
    await run('Lấy DS bài hát', async () => {
      const tab = await getTab('studio', { here: true });
      await waitReady(tab.id);
      const r = await send(tab.id, { type: 'readClaims', timeout: 2500, optional: true }, 30000);
      if (!r.claims.length) throw new Error('Chưa có hộp claim nào đang mở trên tab Studio.\nRê chuột vào ô “Thông báo” của video → bấm “Xem chi tiết” → khi hộp claim hiện ra thì bấm lại nút này.');
      const lit = r.claims.filter((c) => c.actionLit && c.song);
      songNames = lit.map((c) => c.song);
      const url = r.videoId ? Y.videoUrl(r.videoId) : '';
      const lines = url ? [url, ...songNames] : songNames; // dòng đầu tiên: URL của video
      $('songsList').value = lines.join('\n');
      $('songsInfo').textContent = songNames.length + ' bài còn nút “Chọn cách giải quyết” sáng / ' + r.claims.length + ' claim trong hộp' + (r.videoTitle ? ' · ' + r.videoTitle : '');
      log('Lấy ' + songNames.length + '/' + r.claims.length + ' bài còn sáng của "' + (r.videoTitle || r.videoId || '') + '"');
    });
  }

  // Quét cả kênh → liệt kê mọi bài còn claim chưa giải quyết (nút "Chọn cách giải quyết" còn sáng, chưa có trạng thái).
  async function findUnresolved() {
    await run('Tìm bài còn claim chưa giải quyết', async () => {
      const { tab, channelId } = await openContentList();
      log('Quét cả kênh để tìm claim chưa giải quyết…');
      // Dừng ngay ở video đầu tiên còn claim chưa xử lý và để nguyên hộp claim đang mở trên Studio.
      const r = await send(tab.id, { type: 'scanList', stopAtUnresolved: true }, 3600000);
      log('Đã xem ' + r.scanned + ' video (' + r.pages + ' trang): ' + r.videos.length + ' video có claim, ' + r.errors.length + ' lỗi.');
      const open = r.claims.filter((c) => c.song && c.actionLit && !c.status);
      if (r.stoppedAt) {
        const t = r.stoppedAt.videoTitle || r.stoppedAt.videoId;
        const mine = open.filter((c) => c.videoId === r.stoppedAt.videoId);
        $('songsList').value = [Y.videoUrl(r.stoppedAt.videoId), ...mine.map((c) => c.song)].join('\n');
        songNames = mine.map((c) => c.song);
        $('songsInfo').textContent = '⏸ Dừng tại video “' + t + '”: ' + mine.length + ' bài chưa xử lý claim. Hộp claim đang mở trên Studio.';
        log('⏸ Dừng tại "' + t + '" — chưa xử lý: ' + mine.map((c) => c.song).join('; ') + ' (hộp claim để mở trên Studio)');
        return; // không ghi đè dữ liệu quét: mới quét dở
      }
      if (!open.length) {
        const msg = (stopFlag ? '⏹ Đã dừng theo yêu cầu' : '✔ Đã quét xong') + ': xem ' + r.scanned + ' video (' + r.pages + ' trang), ' + r.videos.length + ' video có claim — KHÔNG có bài nào còn claim chưa giải quyết.' + (r.errors.length ? ' (' + r.errors.length + ' video không đọc được, xem nhật ký)' : '');
        $('songsList').value = '';
        songNames = [];
        $('songsInfo').textContent = msg;
        log(msg);
        for (const e of r.errors) log('✗ ' + (e.videoTitle || e.videoId) + ': ' + e.error);
        return;
      }
      const byVideo = new Map();
      for (const c of open) {
        if (!byVideo.has(c.videoId)) byVideo.set(c.videoId, { title: c.videoTitle, songs: [] });
        const v = byVideo.get(c.videoId);
        if (!v.songs.includes(c.song)) v.songs.push(c.song);
      }
      const blocks = [...byVideo.entries()].map(([id, v]) => [Y.videoUrl(id), ...v.songs].join('\n'));
      $('songsList').value = blocks.join('\n\n');
      songNames = open.map((c) => c.song);
      const uniq = new Set(open.map((c) => Y.norm ? Y.norm(c.song) : c.song)).size;
      $('songsInfo').textContent = open.length + ' claim chưa giải quyết · ' + uniq + ' bài khác nhau · ' + byVideo.size + ' video (đã xem ' + r.claims.length + ' claim / ' + r.videos.length + ' video có claim)' +
        (r.errors.length ? ' · ' + r.errors.length + ' video không đọc được (xem nhật ký)' : '');
      for (const [id, v] of byVideo) log('• ' + (v.title || id) + ': ' + v.songs.join('; '));
      for (const e of r.errors) log('✗ ' + (e.videoTitle || e.videoId) + ': ' + e.error);
      if ((r.unmatched || []).length) {
        log('ℹ ' + r.unmatched.length + ' video có chữ ở cột Thông báo nhưng không nhận ra là claim (bỏ qua):');
        for (const u of r.unmatched.slice(0, 30)) log('   – ' + (u.videoTitle || u.videoId) + ' → "' + u.text + '"');
      }
      if (!stopFlag && !r.errors.length) { mergeItems(r.claims, r.videos.map((v) => v.videoId), true); state.scanMeta = { scannedAt: new Date().toISOString(), channelId, errors: [] }; await save('items', 'scanMeta'); }
    });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    }
  }
  function exportJson() { return Y.exportScan(state.items, { channelId: state.scanMeta.channelId || '' }); }

  // ---------------- BƯỚC 2: DistroKid ----------------
  // Ưu tiên tab DistroKid bạn đang mở sẵn (trang allowlist trước); chưa có thì mở theo cài đặt "Chạy ở".
  const ALLOW_URL = 'https://distrokid.com/youtubeAllowlist/?ref=globalmenu';
  async function distrokidTab({ reload = false, quiet = false } = {}) {
    const open = HAS_TABS ? (await chrome.tabs.query({ url: SITES.distrokid.patterns }))
      .sort((a, b) => (/youtube/i.test(b.url || '') - /youtube/i.test(a.url || '')) || ((b.lastAccessed || 0) - (a.lastAccessed || 0))) : [];
    if (open.length) {
      const tab = open[0];
      if (!quiet) log('Dùng tab DistroKid đang mở: ' + tab.url);
      if (reload) await navigate(tab.id, tab.url);
      return chrome.tabs.get(tab.id);
    }
    log('Chưa có tab DistroKid nào đang mở → mở trang allowlist.');
    return getTab('distrokid');
  }

  // Nút "Mở màn hình giải trình": chuyển tab DistroKid (đang mở sẵn hoặc mở mới) tới trang allowlist.
  async function openAllowPage() {
    const open = HAS_TABS ? (await chrome.tabs.query({ url: SITES.distrokid.patterns }))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0)) : [];
    if (open.length) {
      await chrome.tabs.update(open[0].id, { url: ALLOW_URL, active: true });
      if (open[0].windowId != null) chrome.windows.update(open[0].windowId, { focused: true }).catch(() => {});
    } else {
      await chrome.tabs.create({ url: ALLOW_URL });
    }
  }

  async function readCatalog() {
    await run('Đọc danh sách bài DistroKid', async () => {
      const tab = await distrokidTab();
      await waitReady(tab.id);
      const r = await send(tab.id, { type: 'readCatalog' }, 30000);
      if (!r.songs.length) throw new Error('Không thấy menu "Select the song associated with this video". Hãy mở đúng trang YouTube allowlist của DistroKid (có ô YouTube URL).');
      state.catalog = { songs: r.songs, existing: r.existing, url: r.url, readAt: new Date().toISOString() };
      if (r.hasForm) state.settings.distrokidUrl = r.url;
      log('Đọc ' + r.songs.length + ' bài, ' + r.existing.length + ' URL đã allowlist từ ' + r.url);
      await save('catalog', 'settings');
    });
  }

  // Làm mới: tải lại trang allowlist DistroKid rồi đọc lại các URL đã allowlist (không đụng danh sách bài).
  async function refreshAllow() {
    await run('Làm mới trạng thái allowlist', async () => {
      const tab = await distrokidTab({ reload: true });
      const url = tab.url;
      log('Trang đã tải, đang đọc danh sách…');
      await waitReady(tab.id);
      let r = null;
      for (let i = 0; i < 6; i++) {
        r = await send(tab.id, { type: 'readExisting' }, 15000);
        if (r.existing.length) break;
        await sleep(1500);
      }
      if (r.debug) log('Đọc trang ' + r.debug.url + ': ' + r.debug.isrcCount + ' dòng ISRC, ' + r.debug.ytLinks + ' link YouTube, ' + r.debug.frames + ' iframe, ' + r.debug.bodyLen + ' ký tự' + (r.debug.sample ? '\n   mẫu: ' + r.debug.sample : ''));
      state.catalog.existing = r.existing;
      state.catalog.refreshedAt = new Date().toISOString();
      if (/distrokid\.com/.test(url)) state.catalog.url = url;
      // Kết quả allowlist cũ không còn trên trang → bỏ để trạng thái phản ánh đúng DistroKid.
      for (const k of Object.keys(state.results.allow)) if (state.results.allow[k].status === 'ok') delete state.results.allow[k];
      await save('catalog', 'results');
      const ex = existingSet();
      const res = resolved();
      const done = res.filter((c) => isAllowlisted(c, ex)).length;
      log('Làm mới: DistroKid có ' + r.existing.length + ' URL đã allowlist · ' + done + '/' + res.length + ' claim đã có, ' + (res.length - done) + ' chưa.');
      if (!r.existing.length) log('⚠ Không thấy mục nào trên trang — nếu bạn chắc đã có, hãy mở đúng trang allowlist rồi thử lại.');
    });
    renderAll();
  }

  // Đọc ô "Dán danh sách bài thủ công": dòng 1 = URL video YouTube, từ dòng 2 = mỗi dòng một tên bài.
  function parseAllowText(text) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return { error: 'Ô dán đang trống.\nDòng 1: URL video YouTube. Từ dòng 2: mỗi dòng một tên bài hát.' };
    const videoId = Y.videoIdFromUrl(lines[0]);
    if (!videoId) return { error: 'Dòng đầu tiên phải là URL video YouTube (vd: https://www.youtube.com/watch?v=...).' };
    const seen = new Set(), items = [];
    for (const l of lines.slice(1)) {
      const song = l.replace(/^[-•*]\s*/, '').replace(/\s*\(\s*isrc\s*:[^)]*\)\s*$/i, '').trim();
      if (!song || seen.has(Y.fold(song))) continue;
      seen.add(Y.fold(song));
      items.push({ videoId, url: Y.videoUrl(videoId), videoTitle: '', song, claimant: '', isrc: ((l.match(/isrc\s*:\s*([A-Z0-9-]+)/i) || [])[1] || '').toUpperCase(), type: '', impact: '', status: '', canDispute: true, raw: '' });
    }
    if (!items.length) return { error: 'Chưa có tên bài hát nào. Từ dòng 2 trở đi, mỗi dòng một tên bài.' };
    return { videoId, items };
  }

  // Danh sách kết quả Kiểm tra, mỗi bài một ô tick (chỉ tick được bài đã ghép được và chưa add whitelist) + ô "Chọn tất cả".
  function syncCheckAll() {
    const boxes = [...$('allowCheck').querySelectorAll('input[data-key]:not(:disabled)')], all = $('allowCheckAll');
    if (!all) return;
    const n = boxes.filter((b) => b.checked).length;
    all.disabled = !boxes.length; all.checked = !!boxes.length && n === boxes.length; all.indeterminate = n > 0 && n < boxes.length;
    $('allowCheckCount').textContent = boxes.length ? 'Đã chọn ' + n + '/' + boxes.length + ' bài' : '';
  }
  // Nút "Thêm vào whitelist" chỉ bấm được sau khi đã Kiểm tra (và ô dán chưa bị sửa lại).
  function syncAllowBtn() { const b = $('allowBtn'); if (b) b.disabled = !checkState; }
  function renderCheckList() {
    const box = $('allowCheck');
    syncAllowBtn();
    if (!checkState) { box.replaceChildren(); return; }
    const head = '<label class="ritem" style="grid-template-columns:auto 1fr auto"><input type="checkbox" id="allowCheckAll"><span class="t1">Chọn tất cả</span><span id="allowCheckCount" class="muted"></span></label>';
    box.innerHTML = head + checkState.rows.map((x) => '<label class="ritem' + (x.selectable ? '' : ' disabled') + '" style="grid-template-columns:auto 1fr auto"><input type="checkbox"' + (x.selectable ? ' data-key="' + esc(x.key) + '"' : ' disabled') + '><span class="t1">' + esc(x.title) + '</span>' + badge(x.st[0], x.st[1]) + '</label>').join('');
    $('allowCheckAll').addEventListener('change', (e) => { box.querySelectorAll('input[data-key]').forEach((b) => { b.checked = e.target.checked; }); syncCheckAll(); });
    box.querySelectorAll('input[data-key]').forEach((b) => b.addEventListener('change', syncCheckAll));
    syncCheckAll();
  }
  const tickedKeys = () => new Set([...$('allowCheck').querySelectorAll('input[data-key]:checked')].map((el) => el.dataset.key));
  let checkState = null; // kết quả lần Kiểm tra gần nhất: { videoId, rows }; null = chưa kiểm tra (hoặc ô dán đã đổi)
  // Nút "Kiểm tra": đọc lại DistroKid rồi cho biết từng bài trong ô dán đã được add whitelist với URL video chưa.
  async function checkAllow() {
    const parsed = parseAllowText($('catalogPaste').value);
    if (parsed.error) { $('catalogPaste').focus(); return alert(parsed.error); }
    checkState = null; $('allowCheckInfo').textContent = ''; $('allowCheck').replaceChildren();
    await run('Kiểm tra allowlist', async () => {
      const tab = await distrokidTab({ reload: true });
      await waitReady(tab.id);
      let r = null;
      for (let i = 0; i < 4; i++) { // trang vừa tải lại: chờ danh sách URL đã allowlist hiện ra
        r = await send(tab.id, { type: 'readCatalog' }, 30000);
        if (r.songs.length && r.existing.length) break;
        await sleep(1500);
      }
      if (!r.songs.length) throw new Error('Không thấy menu "Select the song associated with this video". Hãy mở đúng trang YouTube allowlist của DistroKid (có ô YouTube URL).');
      state.catalog = { songs: r.songs, existing: r.existing, url: r.url, readAt: new Date().toISOString(), refreshedAt: new Date().toISOString() };
      if (r.hasForm) state.settings.distrokidUrl = r.url;
      for (const k of Object.keys(state.results.allow)) if (state.results.allow[k].status === 'ok') delete state.results.allow[k]; // chỉ tin trạng thái thật trên DistroKid
      await save('catalog', 'settings', 'results');
      const ex = existingSet();
      const rows = Y.resolveClaims(parsed.items, state.catalog.songs, {}).map((c) => {
        const title = c.dk ? c.dk.title : c.song, isrc = c.dk && c.dk.isrc ? ' (' + c.dk.isrc + ')' : '';
        if (!c.dk) return { title: c.song, st: c.match.level === 'ambiguous' ? ['Trùng tên nhiều bài – không xác định được', 'b-err'] : ['Không có trên DistroKid', 'b-err'], ok: false, unk: true, selectable: false };
        const done = isAllowlisted(c, ex), near = c.source === 'fuzzy' ? ' (gần đúng)' : '';
        return { title: title + isrc, key: parsed.videoId + '|' + Y.songId(c.dk), selectable: !done, st: done ? ['✓ Đã add whitelist' + near, 'b-ok'] : ['Chưa add whitelist' + near, 'b-warn'], ok: done };
      });
      const nOk = rows.filter((x) => x.ok).length, nUnk = rows.filter((x) => x.unk).length;
      $('allowCheckInfo').innerHTML = '<b>' + nOk + '</b>/' + rows.length + ' bài đã add whitelist · ' + (rows.length - nOk - nUnk) + ' chưa' + (nUnk ? ' · ' + nUnk + ' không xác định' : '');
      checkState = { videoId: parsed.videoId, rows }; renderCheckList();
      log('Kiểm tra: ' + nOk + '/' + rows.length + ' bài đã add whitelist cho video ' + parsed.videoId);
    });
  }

  async function reviewAllow() {
    const parsed = parseAllowText($('catalogPaste').value);
    if (parsed.error) { $('catalogPaste').focus(); return alert(parsed.error); }
    await readCatalog(); // luôn đọc lại danh sách bài + URL đã allowlist trên DistroKid cho chính xác
    if (!state.catalog.songs.length) return;
    const res = Y.resolveClaims(parsed.items, state.catalog.songs, {});
    const ex = existingSet();
    const useSel = false, sel = new Set();
    let pairs = Y.allowlistPairs(res, ex);
    if (checkState) { // đã Kiểm tra: chỉ thêm những bài được tick
      const ticked = tickedKeys();
      if (!ticked.size) return alert('Chưa tick bài nào. Tick các bài cần thêm (hoặc "Chọn tất cả") rồi bấm lại.');
      pairs = pairs.filter((p) => ticked.has(p.key));
    }
    for (const p of pairs) if (!p.already && p.claims.some((c) => isAllowlisted(c, ex))) p.already = true;
    const rows = pairs.map((p) => {
      const prev = state.results.allow[p.key];
      const doneOk = p.already || (prev && prev.status === 'ok');
      const b = [];
      if (p.already) b.push(['Đã có trong allowlist', 'b-ok']);
      else if (prev) b.push([(STATUS[prev.status] || [prev.status])[0] + ' lần trước', (STATUS[prev.status] || [])[1]]);
      if (!p.sure) b.push(['Gần đúng – kiểm tra', 'b-warn']);
      if (p.sources.has('manual')) b.push(['Chọn tay', 'b-info']);
      return {
        id: p.key, data: p, disabled: doneOk, checked: !doneOk && p.sure && !(prev && prev.status === 'unknown'),
        t1: p.videoTitle || p.videoId, t2: '→ ' + p.song.title + (p.song.isrc ? ' (' + p.song.isrc + ')' : ''),
        t3: 'Claim: ' + p.claims.map((c) => c.song + (c.claimant ? ' – ' + c.claimant : '')).join('; '), badges: b,
      };
    });
    const foreign = res.filter((c) => !checkState && !c.dk && (!useSel || sel.has(c.key))).map((c) => ({
      id: c.key, disabled: true, checked: false, t1: c.videoTitle || c.videoId, t2: '🎵 ' + c.song + (c.claimant ? ' – ' + c.claimant : ''),
      badges: [[c.match.level === 'ambiguous' ? 'Trùng tên với nhiều bài – không tự chọn' : 'Bài lạ – không allowlist', 'b-err']],
    }));
    const dry = state.settings.dryRun;
    openReview({
      title: 'Xem lại allowlist DistroKid',
      note: (useSel ? 'Chỉ hiện các claim bạn đã chọn (' + sel.size + '). ' : '') + (dry ? 'CHẠY THỬ: chỉ điền URL + chọn bài để kiểm tra, không bấm DONE.'
        : 'Mỗi mục sẽ được điền và bấm DONE. DistroKid không cho hoàn tác, YouTube mất tới 1 tuần để allowlist.'),
      groups: [{ name: 'Video → bài của bạn', rows }, { name: 'Không allowlist', rows: foreign }],
      okLabel: (n) => dry ? 'Chạy thử ' + n + ' mục' : 'Xác nhận điền ' + n + ' mục',
      onOk: (sel) => runAllow(sel.map((r) => r.data)),
    });
  }

  async function verifyAllow(tabId, p) {
    await sleep(1500);
    const tb = await chrome.tabs.get(tabId);
    if (tb.status === 'loading') await waitLoad(tabId, { timeout: SEL.timing.pageLoad });
    for (let i = 0; i < 8; i++) {
      try {
        const r = await send(tabId, { type: 'readExisting' }, 10000);
        const hit = r.existing.find((e) => e.videoId === p.videoId && (!p.song.isrc || !e.isrc || e.isrc === p.song.isrc));
        if (hit) {
          if (!state.catalog.existing.some((e) => e.videoId === hit.videoId && e.isrc === hit.isrc)) state.catalog.existing.push(hit);
          return true;
        }
      } catch (e) { /* trang đang tải lại */ }
      await sleep(1500);
    }
    return false;
  }

  async function runAllow(pairs) {
    const dry = state.settings.dryRun;
    await run((dry ? 'Chạy thử' : 'Điền') + ' allowlist ' + pairs.length + ' mục', async () => {
      for (let i = 0; i < pairs.length; i++) {
        if (stopFlag) { log('Đã dừng.'); break; }
        const p = pairs[i];
        progress(i, pairs.length, (p.videoTitle || p.videoId) + ' → ' + p.song.title);
        let result;
        try {
          const tab = await distrokidTab({ quiet: i > 0 });
          await waitReady(tab.id);
          if (!dry) await armConfirm(tab.id);
          const r = await send(tab.id, { type: 'fillOne', url: p.url, song: p.song, dryRun: dry, keepFilled: dry && i === pairs.length - 1 }, 60000);
          result = { status: r.status, msg: r.msg };
          if (r.studioStatus) result.studioStatus = r.studioStatus;
          if (r.status === 'clicked') {
            const ok = await verifyAllow(tab.id, p);
            result = ok ? { status: 'ok', msg: 'Đã thêm vào allowlist' } : { status: 'unknown', msg: 'Đã bấm DONE nhưng chưa thấy URL trên trang — kiểm tra tay, đừng chạy lại mục này' };
          }
        } catch (e) {
          result = { status: 'error', msg: String(e.message || e) };
        }
        result.at = new Date().toISOString();
        state.results.allow[p.key] = result;
        log((STATUS[result.status] || [result.status])[0] + ' allowlist ' + p.url + ' → ' + p.song.title + ': ' + result.msg);
        await save('results', 'catalog');
        renderClaims();
        progress(i + 1, pairs.length);
        if (i < pairs.length - 1) await sleep(SEL.timing.betweenItems);
      }
    });
    if (checkState) { // cập nhật trạng thái trong danh sách Kiểm tra cho các bài vừa thêm xong
      for (const x of checkState.rows) { const r = x.key && state.results.allow[x.key]; if (r && r.status === 'ok') { x.st = ['✓ Đã add whitelist', 'b-ok']; x.ok = true; x.selectable = false; } }
      renderCheckList();
    }
  }

  // ---------------- BƯỚC 3: giải trình ----------------
  async function reviewDispute(opt) {
    opt = opt || {};
    if (opt.real && !state.items.length) return alert('Chưa có claim. Làm bước 1 trước.');
    const st = state.settings;
    if (!st.signature.trim() && /\{signature\}|<\s*chữ\s*ký\s*>/i.test(st.template)) {
      $('tplBox').open = true; $('signature').focus();
      return alert('Hãy nhập chữ ký trước (mục “Nội dung giải trình & chữ ký”).');
    }
    // Danh sách giải trình = các bài trong hộp claim ĐANG MỞ trên Studio mà nút "Chọn cách giải quyết" còn sáng (không dùng dữ liệu quét cũ).
    let liveId = '';
    if (!opt.real) {
      await run('Đọc hộp claim đang mở', async () => {
        const tab = await getTab('studio', { here: true });
        await waitReady(tab.id);
        const r = await send(tab.id, { type: 'readClaims', timeout: 2500, optional: true }, 30000);
        if (!r.claims.length) throw new Error('Chưa có hộp claim nào đang mở trên tab Studio.\nRê chuột vào ô “Thông báo” của video → bấm “Xem chi tiết” → khi hộp claim hiện ra thì bấm lại nút này.');
        if (!r.videoId) throw new Error('Không xác định được video của hộp claim đang mở. Mở hộp claim từ trang Nội dung rồi thử lại.');
        mergeItems(r.claims.map((c) => Object.assign({}, c, { canDispute: !!c.actionLit })), [r.videoId], false);
        liveId = r.videoId;
        await save('items');
        log('Hộp claim đang mở: ' + r.claims.filter((c) => c.actionLit).length + '/' + r.claims.length + ' bài còn nút giải trình sáng (' + (r.videoTitle || r.videoId) + ')');
      });
      if (!liveId) return;
    }
    // Bước 3 độc lập với bước 2: không có danh sách bài thì mọi claim còn nút giải trình đều tick sẵn;
    // có danh sách bài thì tick sẵn claim khớp bài của bạn, bài lạ / gần đúng vẫn tick tay được.
    const hasCatalog = state.catalog.songs.length > 0;
    const res = resolved().filter((c) => !liveId || c.videoId === liveId);
    const ex = existingSet();
    const ok = [], no = [];
    const sel = selectedKeys();
    const useSel = false; // danh sách chọn chỉ dùng cho bước allowlist
    for (const c of res) {
      const prev = state.results.dispute[c.key];
      const sent = prev && (prev.status === 'ok' || prev.status === 'unknown');
      // Hộp đang mở là nguồn đúng: nút còn sáng = Studio chưa nhận, dù lần trước log báo "chưa rõ"/"xong".
      // Bài "chưa rõ" tick sẵn để gửi lại; bài từng báo "xong" mà còn sáng thì hiện lại nhưng để bạn tự tick.
      const eligible = c.canDispute && (!sent || !!liveId);
      const recheck = !!liveId && sent && prev.status === 'ok';
      const allowed = isAllowlisted(c, ex);
      const b = hasCatalog ? [matchBadge(c)] : [];
      if (c.dk && allowed) b.push(['Đã allowlist', 'b-ok']);
      if (prev) b.push([(STATUS[prev.status] || [prev.status])[0] + ' lần trước', (STATUS[prev.status] || [])[1]]);
      if (liveId && sent) b.push(['nút vẫn sáng → chưa gửi được', 'b-warn']);
      if (!c.canDispute) b.push([c.status || 'Không có nút giải trình', 'b-warn']);
      const row = {
        id: c.key, data: c, disabled: !eligible,
        checked: eligible && !recheck && (opt.onlyDry ? !!(prev && prev.status === 'dry') : useSel ? sel.has(c.key) : (!hasCatalog || c.source === 'auto' || c.source === 'manual')),
        t1: c.videoTitle || c.videoId, t2: '🎵 ' + c.song + (c.claimant ? ' – ' + c.claimant : '') + (c.dk ? '  →  ' + c.dk.title : ''), badges: b,
      };
      if (eligible) ok.push(row); else if (!liveId) no.push(row); // hộp đang mở: chỉ hiện bài còn nút sáng
    }
    const dry = opt.real ? false : st.dryRun;
    openReview({
      real: !dry,
      title: opt.real ? 'Gửi thật các mục đã chạy thử OK' : 'Xem lại giải trình',
      note: (useSel ? 'Chỉ tick sẵn các claim bạn đã chọn (' + sel.size + '). ' : '') + (dry ? 'CHẠY THỬ: điền hết các bước, dừng trước nút Gửi, không gửi gì.'
        : 'Giải trình sẽ được GỬI THẬT tới bên claim. Gửi xong không huỷ được.'),
      groups: [{ name: hasCatalog ? 'Có thể giải trình (bài lạ không tick sẵn)' : 'Có thể giải trình', rows: ok }].concat(no.length ? [{ name: 'Không gửi được (đã gửi / không có nút giải trình)', rows: no }] : []),
      okLabel: (n) => dry ? 'Chạy thử ' + n + ' claim' : 'Xác nhận gửi ' + n + ' giải trình',
      onOk: (sel) => runDispute(sel.map((r) => r.data), { dry }),
    });
  }

  // Đưa cửa sổ/tab Studio lên trước: Studio (Polymer) cần được vẽ thì hộp thoại / menu mới mở được.
  // Cửa sổ làm việc nằm khuất sau cửa sổ khác thì cú bấm "Take action" không hiện gì.
  async function frontTab(tab) {
    if (!HAS_TABS || !tab) return;
    try { await chrome.windows.update(tab.windowId, { focused: true }); await chrome.tabs.update(tab.id, { active: true }); } catch (e) { /* bỏ qua */ }
    await sleep(400);
  }

  async function runDispute(claims, opt) {
    const st = state.settings;
    const dry = opt && typeof opt.dry === 'boolean' ? opt.dry : st.dryRun;
    const reasons = st.reasons.split('\n').map((s) => s.trim()).filter(Boolean);
    let reuse = false;
    await run((dry ? 'Chạy thử' : 'Gửi') + ' giải trình ' + claims.length + ' claim', async () => {
      for (let i = 0; i < claims.length; i++) {
        if (stopFlag) { log('Đã dừng.'); break; }
        const c = claims[i];
        progress(i, claims.length, (c.videoTitle || c.videoId) + ' · ' + c.song);
        let result;
        try {
          const msg = {
            type: 'disputeClaim', videoId: c.videoId, viaList: true,
            claim: { song: c.song, claimant: c.claimant, idx: c.idx },
            text: Y.fillTemplate(st.template, vars(c)),
            fullName: st.fullName || st.signature,
            reasonKeywords: reasons,
            dryRun: dry,
            stepMode: !!st.stepMode,
          };
          // Claim trước gửi xong / bỏ qua (hộp đã đóng) → dùng luôn trang đang mở, khỏi tải lại.
          let r = null, tab = null;
          if (reuse) {
            tab = await getTab('studio');
            if (/\/channel\/UC[\w-]+\/videos/.test(tab.url || '')) {
              await frontTab(tab);
              r = await send(tab.id, msg, st.stepMode ? 3600000 : 300000);
              if (r.status === 'error' && r.stage === 'open') r = null;
            }
          }
          if (!r) {
            ({ tab } = await openContentList());
            await frontTab(tab);
            r = await send(tab.id, msg, st.stepMode ? 3600000 : 300000);
          }
          if (r.status === 'error' && r.stage === 'open') {
            log('   Không mở được hộp claim từ trang Nội dung (' + r.msg + ') → thử trang claim riêng');
            await navigate(tab.id, claimsUrl(c.videoId));
            await waitReady(tab.id);
            await frontTab(tab);
            r = await send(tab.id, Object.assign({}, msg, { viaList: false }), st.stepMode ? 3600000 : 180000);
          }
          (r.log || []).forEach((l) => log('   ' + l));
          result = { status: r.status, msg: r.msg };
          if (r.studioStatus) result.studioStatus = r.studioStatus;
        } catch (e) {
          result = { status: 'error', msg: String(e.message || e) };
        }
        result.at = new Date().toISOString();
        state.results.dispute[c.key] = result;
        if (result.status === 'ok') {
          // Đổi trạng thái claim trong danh sách: đã gửi → không còn giải trình được.
          const it = state.items.find((x) => Y.claimKey(x) === c.key);
          if (it) { it.status = result.studioStatus || 'Đã gửi giải trình'; it.canDispute = false; await save('items'); }
        }
        reuse = result.status === 'ok' || result.status === 'skip';
        log((STATUS[result.status] || [result.status])[0] + ' giải trình "' + c.song + '" (' + (c.videoTitle || c.videoId) + '): ' + result.msg);
        await save('results');
        renderClaims(); renderDisputeInfo();
        progress(i + 1, claims.length);
        if (i < claims.length - 1) await sleep(SEL.timing.betweenItems);
      }
    });
  }

  async function removeClaims(keys) {
    const before = state.items.length;
    state.items = state.items.filter((c) => !keys.has(Y.claimKey(c)));
    await save('items');
    log('Xoá ' + (before - state.items.length) + ' claim khỏi danh sách.');
    renderAll();
  }

  // ---------------- hộp xem lại ----------------
  let reviewCfg = null;
  function openReview(cfg) {
    reviewCfg = cfg;
    $('reviewTitle').textContent = cfg.title;
    $('reviewNote').textContent = cfg.note;
    const all = [];
    let h = '';
    // Chỉ có 1 video trong danh sách → ghi tên video 1 lần ở trên cùng, không lặp ở từng mục.
    const vids = new Set(cfg.groups.flatMap((g) => g.rows.map((r) => r.t1)));
    const single = vids.size === 1 ? [...vids][0] : '';
    $('reviewVideo').hidden = !single;
    $('reviewVideo').textContent = single ? '🎬 ' + single : '';
    for (const g of cfg.groups) {
      if (!g.rows.length) continue;
      h += '<div class="rgroup">' + esc(g.name) + ' (' + g.rows.length + ')</div>';
      for (const r of g.rows) {
        const i = all.push(r) - 1;
        h += '<label class="ritem' + (r.disabled ? ' disabled' : '') + '">' +
          '<input type="checkbox" data-i="' + i + '"' + (r.checked && !r.disabled ? ' checked' : '') + (r.disabled ? ' disabled' : '') + '>' +
          '<div>' + (single ? '' : '<div class="t1">' + esc(r.t1) + '</div>') + '<div class="t2">' + esc(r.t2 || '') + '</div>' + (r.t3 ? '<div class="cm muted">' + esc(r.t3) + '</div>' : '') + '</div>' +
          '<div class="t3">' + (r.badges || []).map(([t, c]) => badge(t, c)).join('') + '</div></label>';
      }
    }
    reviewCfg.all = all;
    $('reviewList').innerHTML = h || '<div class="empty">Không có mục nào.</div>';
    $('reviewSearch').value = '';
    $('review').hidden = false;
    updateReviewCount();
  }
  function selectedReview() {
    return [...$('reviewList').querySelectorAll('input[type=checkbox]:checked')].map((x) => reviewCfg.all[Number(x.dataset.i)]);
  }
  function updateReviewCount() {
    const n = selectedReview().length;
    $('reviewCount').textContent = 'Đã chọn ' + n;
    $('reviewOk').textContent = reviewCfg.okLabel(n);
    $('reviewOk').disabled = n === 0;
    $('reviewOk').classList.toggle('danger', reviewCfg.real != null ? !!reviewCfg.real : !state.settings.dryRun);
  }
  function closeReview() { $('review').hidden = true; reviewCfg = null; }

  // ---------------- gắn sự kiện ----------------
  // Chế độ từng bước: trang Studio xin phép đi tiếp → hiện thanh Next trong panel.
  let pendingStep = null;
  function showStep(text, respond) {
    if (pendingStep) pendingStep({ go: false });
    pendingStep = respond;
    $('stepText').textContent = text;
    $('stepbar').hidden = false;
    log('⏸ ' + text);
  }
  function releaseStep(go) {
    const r = pendingStep; pendingStep = null;
    $('stepbar').hidden = true;
    if (r) r({ go });
  }

  function bind() {
    $('dryRun').addEventListener('change', async (e) => {
      if (e.target.checked && !confirm('Bật CHẠY THẬT? Lần chạy tới sẽ BẤM DONE / GỬI THẬT (vẫn có bước xem lại trước khi chạy).')) { e.target.checked = false; return; }
      state.settings.dryRun = !e.target.checked; await save('settings'); renderSummary();
      log(state.settings.dryRun ? 'Bật chạy thử.' : 'Tắt chạy thử — chế độ CHẠY THẬT.');
    });
    $('stepNext').addEventListener('click', () => releaseStep(true));
    $('stepStop').addEventListener('click', () => { stopFlag = true; releaseStep(false); log('Đã dừng ở chế độ từng bước.'); });
    $('stepMode').checked = !!state.settings.stepMode;
    $('stepMode').addEventListener('change', async (e) => { state.settings.stepMode = e.target.checked; await save('settings'); });
    $('stopBtn').addEventListener('click', async () => {
      releaseStep(false);
      stopFlag = true; log('Đang dừng sau mục hiện tại…');
      if (HAS_TABS) for (const t of await chrome.tabs.query({ url: SITES.studio.patterns })) chrome.tabs.sendMessage(t.id, { type: 'stop' }).catch(() => {});
    });
    if (HAS_TABS) chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'ytchProgress' && running) $('runText').textContent = m.text; });

    $('scanAllBtn').addEventListener('click', scanAll);
    $('scanHereBtn').addEventListener('click', scanHere);
    $('listSongsBtn').addEventListener('click', listSongs);
    $('findUnresolvedBtn').addEventListener('click', findUnresolved);
    $('copySongsBtn').addEventListener('click', async () => {
      if (!songNames.length) return alert('Chưa có danh sách bài hát. Bấm “Lấy DS bài hát” trước.');
      const btn = $('copySongsBtn'); // mờ đi một lát rồi sáng lại để biết đã bấm
      btn.style.opacity = '0.35'; btn.style.pointerEvents = 'none';
      setTimeout(() => { btn.style.opacity = ''; btn.style.pointerEvents = ''; }, 700);
      log((await copyText($('songsList').value)) ? 'Đã copy ' + songNames.length + ' bài hát (kèm URL video).' : 'Không copy được.');
    });
    $('copyJsonBtn').addEventListener('click', async () => {
      if (!state.items.length) return alert('Chưa có dữ liệu để copy.');
      log((await copyText(exportJson())) ? 'Đã copy JSON (' + state.items.length + ' claim).' : 'Không copy được.');
    });
    $('downloadJsonBtn').addEventListener('click', () => {
      if (!state.items.length) return alert('Chưa có dữ liệu để tải.');
      const url = URL.createObjectURL(new Blob([exportJson()], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'yt-claims-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    });
    $('togglePasteBtn').addEventListener('click', () => { $('pasteBox').hidden = !$('pasteBox').hidden; });
    $('loadJsonBtn').addEventListener('click', async () => {
      try {
        const items = Y.parseScanJson($('pasteJson').value);
        if (!items.length) throw new Error('Không có claim nào hợp lệ (cần videoId hoặc url).');
        if ($('pasteMerge').checked) mergeItems(items, null, false); else state.items = items;
        state.scanMeta = { scannedAt: new Date().toISOString(), source: 'paste' };
        await save('items', 'scanMeta');
        log('Nạp ' + items.length + ' claim từ JSON.');
        $('pasteBox').hidden = true; $('pasteJson').value = '';
        renderAll();
      } catch (e) { alert('JSON không hợp lệ: ' + e.message); }
    });

    $('readCatalogBtn').addEventListener('click', readCatalog);
    $('refreshAllowBtn').addEventListener('click', refreshAllow);
    $('catalogPasteBtn').addEventListener('click', async () => {
      try {
        const raw = $('catalogPaste').value.trim();
        if (!raw) { $('catalogPaste').focus(); throw new Error('Ô dán đang trống.\n\nCách dễ nhất: mở trang YouTube allowlist của DistroKid (có ô “YouTube URL” và menu chọn bài) rồi bấm “Đọc danh sách bài”.\n\nHoặc dán vào ô này mỗi dòng một bài, ví dụ:\nVol 1. Khởi Hành Lúc Ban Mai (isrc: QTAF22629495)'); }
        // Dán nhầm kết quả quét (JSON claim) vào đây → đề nghị nạp vào danh sách claim (bước 1).
        if (/^[[{]/.test(raw)) {
          let claims = [];
          try { const j = JSON.parse(raw); if (!(j && Array.isArray(j.songs))) claims = Y.parseScanJson(raw); } catch (e) { /* để parseCatalogText báo lỗi JSON */ }
          if (claims.length) {
            if (!confirm('Đây là danh sách CLAIM (kết quả quét, ' + claims.length + ' claim), không phải danh sách bài DistroKid.\n\nNạp vào danh sách claim (gộp với claim đang có)?')) return;
            mergeItems(claims, null, false);
            state.scanMeta = Object.assign({}, state.scanMeta, { scannedAt: new Date().toISOString(), source: 'paste' });
            await save('items', 'scanMeta');
            log('Nạp ' + claims.length + ' claim từ JSON (dán ở ô danh sách bài).');
            $('catalogPaste').value = '';
            renderAll();
            return;
          }
        }
        const songs = Y.parseCatalogText(raw);
        if (!songs.length) throw new Error('Không thấy tên bài nào trong nội dung đã dán (dòng “Select the song…” bị bỏ qua). Mỗi dòng một bài, ví dụ:\nVol 1. Khởi Hành Lúc Ban Mai (isrc: QTAF22629495)');
        state.catalog = Object.assign({}, state.catalog, { songs, readAt: new Date().toISOString() });
        await save('catalog');
        log('Nạp ' + songs.length + ' bài từ danh sách dán.');
        renderAll();
      } catch (e) { alert(e.message); }
    });
    $('claimFilter').addEventListener('change', renderClaims);
    $('claimSearch').addEventListener('input', renderClaims);
    $('reviewSearch').addEventListener('input', () => {
      const q = Y.fold($('reviewSearch').value.trim());
      $('reviewList').querySelectorAll('.ritem').forEach((el) => { el.hidden = !!q && !Y.fold(el.textContent).includes(q); });
    });
    if (HAS_TABS) chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
      if (m && m.type === 'ytchSleep') { setTimeout(() => sendResponse(true), Math.min(Number(m.ms) || 0, 15000)); return true; }
      if (m && m.type === 'ytchStep') { showStep(m.text, sendResponse); return true; }
      if (m && m.type === 'ytchDbg' && sender.tab) { dbgOp(sender.tab.id, m).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e && e.message || e) })); return true; }
      return false;
    });
    $('claimList').addEventListener('change', async (e) => {
      const key = e.target.dataset && e.target.dataset.key;
      if (!key) return;
      state.overrides[key] = e.target.value;
      await save('overrides'); renderAll();
    });
    $('claimList').addEventListener('change', async (e) => {
      const t = e.target;
      if (!t.dataset || !t.classList.contains('pick')) return;
      if (t.dataset.pick) { if (t.checked) state.selected[t.dataset.pick] = true; else delete state.selected[t.dataset.pick]; }
      else if (t.dataset.pickvideo) {
        const ex = existingSet();
        for (const c of shownClaims().filter((x) => x.videoId === t.dataset.pickvideo && !isAllowlisted(x, ex))) { if (t.checked) state.selected[c.key] = true; else delete state.selected[c.key]; }
      }
      await save('selected'); renderClaims();
    });
    $('selShownBtn').addEventListener('click', async () => {
      { const ex = existingSet(); for (const c of shownClaims()) if (!isAllowlisted(c, ex)) state.selected[c.key] = true; }
      await save('selected'); renderClaims();
    });
    $('selNoneClaimBtn').addEventListener('click', async () => { state.selected = {}; await save('selected'); renderClaims(); });
    $('claimList').addEventListener('click', async (e) => {
      const addKey = e.target.dataset && e.target.dataset.add;
      if (addKey) {
        if (running) return;
        const c = resolved().find((x) => x.key === addKey);
        if (!c) return;
        if (!state.catalog.songs.length) {
          await readCatalog(); // tự đọc danh sách bài nếu chưa có
          if (!state.catalog.songs.length) return;
        }
        const c2 = resolved().find((x) => x.key === addKey);
        if (!c2.dk) return alert('Claim này chưa ghép được với bài nào. Chọn bài ở menu dưới claim trước.');
        const p = Y.allowlistPairs([c2], existingSet())[0];
        const dry = state.settings.dryRun;
        const what = (c.videoTitle || c.videoId) + '\n→ ' + p.song.title + (p.song.isrc ? ' (' + p.song.isrc + ')' : '') + '\n' + p.url;
        if (!p.sure && !confirm('Ghép “gần đúng”, chưa chắc đúng bài:\n' + what + '\n\nVẫn tiếp tục?')) return;
        if (!dry && !confirm('THÊM THẬT vào allowlist DistroKid (không hoàn tác được):\n' + what)) return;
        await runAllow([p]);
        return;
      }
      const del = e.target.dataset && e.target.dataset.del;
      if (del) { await removeClaims(new Set([del])); return; }
      const dv = e.target.dataset && e.target.dataset.delvideo;
      if (dv) {
        const keys = shownClaims().filter((c) => c.videoId === dv).map((c) => c.key);
        if (confirm('Xoá ' + keys.length + ' claim của video này khỏi danh sách?')) await removeClaims(new Set(keys));
        return;
      }
      const key = e.target.dataset && e.target.dataset.accept;
      if (!key) return;
      state.overrides[key] = e.target.dataset.song;
      await save('overrides'); renderAll();
    });
    $('allowBtn').addEventListener('click', reviewAllow);
    $('checkAllowBtn').addEventListener('click', checkAllow);
    $('openAllowBtn').addEventListener('click', () => openAllowPage().catch((e) => alert(String(e.message || e))));
    $('catalogPaste').addEventListener('input', () => { if (checkState) { checkState = null; renderCheckList(); $('allowCheckInfo').textContent = ''; } }); // ô dán đổi → kết quả kiểm tra cũ không còn đúng
    $('delShownBtn').addEventListener('click', async () => {
      const list = shownClaims();
      if (!list.length) return;
      if (!confirm('Xoá ' + list.length + ' claim đang hiện khỏi danh sách?')) return;
      await removeClaims(new Set(list.map((c) => c.key)));
    });
    $('clearScanBtn').addEventListener('click', async () => {
      if (!state.items.length) return;
      if (!confirm('Xoá ' + state.items.length + ' claim đã quét?\n(Giữ danh sách bài DistroKid, ghép tay và kết quả đã gửi để không gửi trùng.)')) return;
      state.items = []; state.scanMeta = {};
      await save('items', 'scanMeta'); log('Đã xoá kết quả quét.'); renderAll();
    });

    let saveT = null;
    const onSetting = () => {
      state.settings.template = $('tpl').value;
      state.settings.signature = $('signature').value;
      state.settings.fullName = $('fullName').value;
      state.settings.reasons = $('reasons').value;
      renderPreview();
      clearTimeout(saveT);
      saveT = setTimeout(async () => { await save('settings'); $('savedHint').textContent = 'Đã lưu'; setTimeout(() => { $('savedHint').textContent = ''; }, 1200); }, 400);
    };
    ['tpl', 'signature', 'fullName', 'reasons'].forEach((id) => $(id).addEventListener('input', onSetting));
    $('resetTplBtn').addEventListener('click', () => {
      if (!confirm('Đặt lại nội dung về mẫu mặc định?')) return;
      $('tpl').value = Y.DEFAULT_TEMPLATE; $('reasons').value = DEFAULT_REASONS.join('\n'); onSetting();
    });
    $('disputeBtn').addEventListener('click', () => reviewDispute());
    $('sendDryBtn').addEventListener('click', () => reviewDispute({ real: true, onlyDry: true }));

    const visibleInputs = () => [...$('reviewList').querySelectorAll('.ritem:not([hidden]) input')];
    $('selAllBtn').addEventListener('click', () => { visibleInputs().forEach((x) => { if (!x.disabled) x.checked = true; }); updateReviewCount(); });
    $('selNoneBtn').addEventListener('click', () => { visibleInputs().forEach((x) => { x.checked = false; }); updateReviewCount(); });
    $('reviewList').addEventListener('change', updateReviewCount);
    $('reviewCancel').addEventListener('click', closeReview);
    $('reviewOk').addEventListener('click', () => {
      const sel = selectedReview();
      const cfg = reviewCfg;
      if (!sel.length || !cfg) return;
      if (cfg.confirm && !confirm(cfg.confirm(sel.length))) return;
      closeReview();
      cfg.onOk(sel);
    });

    $('copyLogBtn').addEventListener('click', async () => {
      if (!logLines.length) return alert('Nhật ký đang trống: chưa có thao tác nào được ghi. Hãy bấm “↻ Làm mới trạng thái” rồi chép lại.');
      alert((await copyText(logLines.join('\n'))) ? 'Đã chép ' + logLines.length + ' dòng nhật ký.' : 'Không chép được — hãy bôi đen nội dung trong khung nhật ký rồi copy tay.');
    });
    $('probeBtn').addEventListener('click', () => run('Kiểm tra selector Studio', async () => {
      const tab = await getTab('studio', { activate: false, here: true });
      await waitReady(tab.id);
      const r = await send(tab.id, { type: 'probe' }, 20000);
      log(JSON.stringify(r, null, 1));
    }));
    $('clearBtn').addEventListener('click', async () => {
      if (!confirm('Xoá dữ liệu quét, danh sách bài, ghép tay và kết quả? (Giữ lại nội dung giải trình, chữ ký.)')) return;
      state.items = []; state.scanMeta = {}; state.catalog = { songs: [], existing: [], url: '', readAt: '' }; state.overrides = {}; state.selected = {}; state.results = { allow: {}, dispute: {} };
      await save(); log('Đã xoá dữ liệu.'); renderAll();
    });
  }

  // 3 tab: Lấy DS Claim / Thêm vào whitelist / Giải trình. Nhớ tab cuối cùng đang dùng (settings.activeTab).
  function bindTabs() {
    const ids = ['step1', 'step2', 'step3'];
    const show = (id) => {
      if (!ids.includes(id)) id = 'step1';
      for (const s of ids) $(s).hidden = s !== id;
      document.querySelectorAll('.tab').forEach((t) => { const on = t.dataset.tab === id; t.classList.toggle('active', on); t.setAttribute('aria-selected', String(on)); });
      return id;
    };
    // "Nâng cao": hiện thông tin chi tiết ở tab Thêm vào whitelist (nhớ lựa chọn).
    const adv = $('advanced');
    adv.checked = !!state.settings.advanced;
    $('advBox').hidden = !adv.checked;
    adv.addEventListener('change', async () => { state.settings.advanced = adv.checked; $('advBox').hidden = !adv.checked; await save('settings'); });
    show(state.settings.activeTab);
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', async () => {
      state.settings.activeTab = show(t.dataset.tab);
      await save('settings');
    }));
  }

  async function init() {
    const s = await storageGet();
    for (const k of KEYS) if (s[k] != null) state[k] = k === 'settings' ? Object.assign({}, DEFAULT_SETTINGS, s[k]) : s[k];
    // chữ ký đang để trống (cài đặt cũ) thì dùng mặc định
    for (const f of ['signature', 'fullName']) if (!String(state.settings[f] || '').trim()) state.settings[f] = DEFAULT_SETTINGS[f];
    // Một lần: đổi mặc định sang CHẠY THẬT (cài đặt cũ đang lưu chế độ chạy thử).
    if (!state.settings.realDefault) { state.settings.realDefault = true; state.settings.dryRun = false; save('settings'); }
    state.results = Object.assign({ allow: {}, dispute: {} }, state.results);
    state.catalog = Object.assign({ songs: [], existing: [], url: '', readAt: '' }, state.catalog);
    await restoreLog();
    bind(); bindTabs(); renderSettings(); renderAll();
    if (!HAS_TABS) log('Đang mở ngoài extension: chỉ xem giao diện, nạp JSON, ghép bài, soạn nội dung.');
    if (HAS_CHROME && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== 'local' || running) return;
        let changed = false;
        for (const k of KEYS) if (ch[k] && k !== 'settings') { state[k] = ch[k].newValue; changed = true; }
        if (changed) renderAll();
      });
    }
  }

  // Cho test truy cập
  window.__ytchPanel = { state, resolved, existingSet, openReview, selectedReview };
  init();
})();
