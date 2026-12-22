// Logic thuần (không đụng DOM): chuẩn hoá tên bài, đọc catalog DistroKid,
// ghép claim ↔ bài, soạn nội dung giải trình, đọc/ghi JSON quét.
// Dùng chung cho content script, side panel và test Node.
(function (root) {
  'use strict';

  const DEFAULT_TEMPLATE = [
    'Hello DistroKid team,',
    '',
    'I am the original creator, copyright owner, and the artist of this track. I distributed this exact song through DistroKid.',
    'I have already added this specific video URL to the YouTube Allowlist via my DistroKid dashboard.',
    'Please release this claim immediately so I can restore monetization on my own Channel.',
    'Thank you',
    '{signature}',
  ].join('\n');

  // Chuẩn hoá Unicode + chữ thường + gọn khoảng trắng.
  function norm(s) {
    return String(s == null ? '' : s).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // Bỏ dấu tiếng Việt (để so khi một bên gõ thiếu dấu).
  function fold(s) {
    return norm(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').normalize('NFC');
  }

  // "Vol 1. Tiếng Mưa…" / "Vol.3 - …" / "Vol 1:…" → bỏ tiền tố Vol.
  function stripVol(s) {
    return String(s || '').replace(/^\s*vol\.?\s*\d+\s*[.:\-–—|]?\s*/i, '');
  }

  // Khoá so sánh tên bài: bỏ "(isrc: …)", bỏ dấu câu, gọn khoảng trắng.
  function titleKey(s, { keepVol = false, folded = false } = {}) {
    let t = String(s || '').replace(/\(\s*isrc\s*:[^)]*\)/ig, '');
    if (!keepVol) t = stripVol(t);
    t = folded ? fold(t) : norm(t);
    return t.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  }

  // Một dòng trong menu DistroKid: "Vol 1. Khởi Hành Lúc Ban Mai (isrc: QTAF22629495)".
  function parseCatalogOption(text, value) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t || /^select the song/i.test(t)) return null;
    const m = t.match(/^(.*?)\s*\(\s*isrc\s*:\s*([A-Z0-9-]+)\s*\)\s*$/i);
    if (!m) return { title: t, isrc: '', value: value == null ? '' : String(value) };
    return { title: m[1].trim(), isrc: m[2].toUpperCase(), value: value == null ? '' : String(value) };
  }

  // Dán danh sách bài: JSON [{title,isrc}] hoặc mỗi dòng một bài như trong menu DistroKid.
  function parseCatalogText(text) {
    const s = String(text || '').trim();
    if (!s) return [];
    if (s[0] === '[' || s[0] === '{') {
      const j = JSON.parse(s);
      const arr = Array.isArray(j) ? j : (j.songs || []);
      return arr.map((x) => ({ title: String(x.title || '').trim(), isrc: String(x.isrc || '').toUpperCase(), value: String(x.value || '') }))
        .filter((x) => x.title);
    }
    return s.split(/\r?\n/).map((l) => parseCatalogOption(l)).filter(Boolean);
  }

  function tokens(k) { return new Set(k.split(' ').filter((w) => w.length > 1)); }
  function jaccard(a, b) {
    const A = tokens(a), B = tokens(b);
    if (!A.size || !B.size) return 0;
    let n = 0; for (const w of A) if (B.has(w)) n++;
    return n / (A.size + B.size - n);
  }

  // Ghép một claim với bài trong catalog.
  // level: 'isrc' | 'exact' | 'fold' (khớp chắc, tự chọn) | 'fuzzy' | 'ambiguous' (cần người xem) | null (bài lạ)
  function matchSong(claim, songs) {
    songs = songs || [];
    const res = (level, song, candidates) => ({ level, song: song || null, candidates: candidates || (song ? [song] : []) });
    const isrc = String(claim.isrc || '').toUpperCase() ||
      ((String(claim.raw || '').match(/\b([A-Z]{2}[A-Z0-9]{3}\d{7})\b/) || [])[1] || '');
    if (isrc) {
      const s = songs.find((x) => x.isrc && x.isrc === isrc);
      if (s) return res('isrc', s);
    }
    const title = claim.song || '';
    if (!titleKey(title)) return res(null);

    // 1) Khớp nguyên văn kể cả "Vol N." nếu claim có ghi Vol.
    const fullK = titleKey(title, { keepVol: true });
    const full = songs.filter((s) => titleKey(s.title, { keepVol: true }) === fullK);
    if (full.length === 1) return res('exact', full[0]);

    // 2) Bỏ Vol rồi so.
    const k = titleKey(title);
    const same = songs.filter((s) => titleKey(s.title) === k);
    if (same.length === 1) return res('exact', same[0]);
    if (same.length > 1) return res('ambiguous', null, same);

    // 3) So không dấu.
    const fk = titleKey(title, { folded: true });
    const sameF = songs.filter((s) => titleKey(s.title, { folded: true }) === fk);
    if (sameF.length === 1) return res('fold', sameF[0]);
    if (sameF.length > 1) return res('ambiguous', null, sameF);

    // 4) Gần đúng: chứa nhau hoặc trùng nhiều từ → chỉ gợi ý.
    const scored = songs.map((s) => {
      const sk = titleKey(s.title, { folded: true });
      let score = jaccard(fk, sk);
      if (fk.length >= 6 && sk.length >= 6 && (fk.includes(sk) || sk.includes(fk))) score = Math.max(score, 0.8);
      return { s, score };
    }).filter((x) => x.score >= 0.6).sort((a, b) => b.score - a.score);
    if (scored.length) return res('fuzzy', scored[0].s, scored.slice(0, 5).map((x) => x.s));
    return res(null);
  }

  const AUTO_LEVELS = new Set(['isrc', 'exact', 'fold']);

  function claimKey(c) {
    return [c.videoId, fold(c.song), fold(c.claimant)].join('|');
  }

  function videoIdFromUrl(u) {
    const s = String(u || '').trim();
    let m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/) || s.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) ||
      s.match(/\/(?:video|shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    return '';
  }

  function videoUrl(id) { return 'https://www.youtube.com/watch?v=' + id; }

  // Thay biến trong mẫu. Hỗ trợ cả "<chữ ký>" viết tay.
  function fillTemplate(tpl, v) {
    v = v || {};
    const map = {
      signature: v.signature || '', song: v.song || '', claimant: v.claimant || '', isrc: v.isrc || '',
      videoUrl: v.videoUrl || '', videoTitle: v.videoTitle || '', videoId: v.videoId || '',
    };
    return String(tpl == null ? DEFAULT_TEMPLATE : tpl)
      .replace(/<\s*chữ\s*ký\s*>/gi, map.signature)
      .replace(/\{(\w+)\}/g, (all, name) => (name in map ? map[name] : all));
  }

  // Đọc JSON quét (định dạng extension xuất ra, mảng phẳng, hoặc dạng lồng videos[].claims[]).
  function parseScanJson(text) {
    const j = typeof text === 'string' ? JSON.parse(text) : text;
    let arr = Array.isArray(j) ? j : (j.items || j.claims || null);
    if (!arr && Array.isArray(j.videos)) {
      arr = [];
      for (const v of j.videos) for (const c of (v.claims || [])) arr.push(Object.assign({}, c, { videoId: v.videoId, url: v.url, videoTitle: v.title || v.videoTitle }));
    }
    if (!Array.isArray(arr)) throw new Error('JSON không có mảng "items"');
    const out = [];
    for (const x of arr) {
      const videoId = x.videoId || videoIdFromUrl(x.url || x.videoUrl || '');
      if (!videoId) continue;
      out.push({
        videoId,
        url: videoUrl(videoId),
        videoTitle: String(x.videoTitle || x.title || '').trim(),
        song: String(x.song || x.claimTitle || '').trim(),
        claimant: String(x.claimant || x.artist || '').trim(),
        isrc: String(x.isrc || '').toUpperCase(),
        type: String(x.type || '').trim(),
        impact: String(x.impact || '').trim(),
        status: String(x.status || '').trim(),
        canDispute: x.canDispute !== false,
        raw: String(x.raw || ''),
      });
    }
    return dedupeClaims(out);
  }

  function dedupeClaims(items) {
    const seen = new Set();
    return items.filter((c) => { const k = claimKey(c); if (seen.has(k)) return false; seen.add(k); return true; });
  }

  function exportScan(items, meta) {
    return JSON.stringify(Object.assign({ tool: 'yt-claim-helper', version: 1, scannedAt: new Date().toISOString() }, meta || {}, {
      items: items.map((c) => ({
        videoId: c.videoId, url: videoUrl(c.videoId), videoTitle: c.videoTitle, song: c.song, claimant: c.claimant,
        isrc: c.isrc || '', type: c.type, impact: c.impact, status: c.status || '', canDispute: c.canDispute !== false,
      })),
    }), null, 2);
  }

  // Gắn bài DistroKid cho từng claim.
  // overrides[claimKey] = isrc (người dùng chọn tay) hoặc '' (người dùng bỏ ghép).
  // Kết quả thêm: key, match, dk (bài DistroKid hoặc null), source.
  // source: 'auto' | 'manual' | 'fuzzy' (gợi ý, cần xem) | 'none' (bài lạ / chưa ghép)
  function resolveClaims(items, songs, overrides) {
    overrides = overrides || {};
    songs = songs || [];
    return items.map((c) => {
      const key = claimKey(c);
      const match = matchSong(c, songs);
      let dk = null, source = 'none';
      if (Object.prototype.hasOwnProperty.call(overrides, key)) {
        const ov = overrides[key];
        dk = ov ? songs.find((s) => s.isrc === ov || (!s.isrc && s.title === ov)) || null : null;
        source = dk ? 'manual' : 'none';
      } else if (match.level && AUTO_LEVELS.has(match.level)) {
        dk = match.song; source = 'auto';
      } else if (match.level === 'fuzzy') {
        dk = match.song; source = 'fuzzy';
      }
      // dk = bài DistroKid được gắn (claim.song vẫn là tên bài YouTube ghi trong claim)
      return Object.assign({}, c, { key, match, dk, source });
    });
  }

  function songId(s) { return s ? (s.isrc || s.title) : ''; }

  // Danh sách cặp (video, bài) cần allowlist — mỗi cặp một lần.
  function allowlistPairs(resolved, existing) {
    existing = existing || new Set();
    const map = new Map();
    for (const c of resolved) {
      if (!c.dk) continue;
      const k = c.videoId + '|' + songId(c.dk);
      if (!map.has(k)) map.set(k, { key: k, videoId: c.videoId, url: videoUrl(c.videoId), videoTitle: c.videoTitle, song: c.dk, claims: [], sources: new Set() });
      const p = map.get(k); p.claims.push(c); p.sources.add(c.source);
    }
    return [...map.values()].map((p) => Object.assign(p, {
      already: existing.has(p.key),
      sure: !p.sources.has('fuzzy'),
    }));
  }

  const api = {
    DEFAULT_TEMPLATE, norm, fold, stripVol, titleKey, parseCatalogOption, parseCatalogText, matchSong, AUTO_LEVELS,
    claimKey, videoIdFromUrl, videoUrl, fillTemplate, parseScanJson, dedupeClaims, exportScan, resolveClaims, songId, allowlistPairs,
  };
  root.YTCH = Object.assign(root.YTCH || {}, api);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
