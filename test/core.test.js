// Chạy: node --test extensions/yt-claim-helper/test
const test = require('node:test');
const assert = require('node:assert');
const Y = require('../lib/core.js');

// Các dòng y như menu DistroKid trong ảnh chụp.
const MENU = `Select the song associated with this video
Vol 1. Khởi Hành Lúc Ban Mai (isrc: QTAF22629495)
Vol 1. Nắng Xiên Qua Khung Cửa (isrc: QTAF22629496)
Vol 1. Dấu Chân Trên Lối Cỏ (isrc: QTAF22629497)
Vol 1. Tiếng Mưa Ngoài Hiên Cũ (isrc: QTAF22629499)
Vol 1.Tách Trà Chiều Chủ Nhật (isrc: QTAF22629500)
Vol 7. Phố Nhạt Nắng (isrc: QTAF22629501)
Vol 3. Một Sớm Mai Đầy Nắng Ấm (isrc: QTAFA2639554)
Vol 3. Cà Phê Bên Khung Cửa Nhỏ (isrc: QTAFA2639556)`;

test('đọc menu DistroKid', () => {
  const songs = Y.parseCatalogText(MENU);
  assert.strictEqual(songs.length, 8);
  assert.deepStrictEqual(songs[0], { title: 'Vol 1. Khởi Hành Lúc Ban Mai', isrc: 'QTAF22629495', value: '' });
  assert.strictEqual(songs[4].title, 'Vol 1.Tách Trà Chiều Chủ Nhật');
});

test('ghép claim với bài', () => {
  const songs = Y.parseCatalogText(MENU);
  const m = (song, extra) => Y.matchSong(Object.assign({ song }, extra || {}), songs);
  assert.strictEqual(m('Tiếng Mưa Ngoài Hiên Cũ').level, 'exact');
  assert.strictEqual(m('Vol 1. Tiếng Mưa Ngoài Hiên Cũ').song.isrc, 'QTAF22629499');
  assert.strictEqual(m('Tach Tra Chieu Chu Nhat').level, 'fold');
  assert.strictEqual(m('Tách Trà Chiều Chủ Nhật').song.isrc, 'QTAF22629500'); // "Vol 1.Tách" không có dấu cách
  assert.strictEqual(m('Overdrive').level, null); // bài lạ (claim trong ảnh)
  assert.strictEqual(m('Khác hẳn', { isrc: 'QTAF22629501' }).level, 'isrc');
  assert.strictEqual(m('Cà Phê Bên Khung Cửa Nhỏ (Piano Version)').level, 'fuzzy');
});

test('trùng tên giữa các Vol → cần chọn', () => {
  const songs = Y.parseCatalogText('Vol 1. Mưa (isrc: AAAAA0000001)\nVol 2. Mưa (isrc: AAAAA0000002)');
  assert.strictEqual(Y.matchSong({ song: 'Mưa' }, songs).level, 'ambiguous');
  assert.strictEqual(Y.matchSong({ song: 'Vol 2. Mưa' }, songs).song.isrc, 'AAAAA0000002');
});

test('resolve + override + allowlist pairs', () => {
  const songs = Y.parseCatalogText(MENU);
  const items = Y.parseScanJson({ items: [
    { url: 'https://www.youtube.com/watch?v=EfiYAyMxb64', videoTitle: 'Vol 1 relax', song: 'Dấu Chân Trên Lối Cỏ', claimant: 'DistroKid' },
    { videoId: 'EfiYAyMxb64', videoTitle: 'Vol 1 relax', song: 'Nắng Xiên Qua Khung Cửa', claimant: 'DistroKid' },
    { videoId: 'AAAAAAAAAAA', videoTitle: 'Vol 1: Nhạc Relax Thanh Tịnh', song: 'Overdrive', claimant: 'HHH3', type: 'Bản quyền · Âm thanh' },
    { videoId: 'AAAAAAAAAAA', videoTitle: 'dup', song: 'Overdrive', claimant: 'HHH3' },
  ] });
  assert.strictEqual(items.length, 3, 'bỏ claim trùng');
  let res = Y.resolveClaims(items, songs, {});
  assert.deepStrictEqual(res.map((c) => c.source), ['auto', 'auto', 'none']);
  assert.strictEqual(res[0].song, 'Dấu Chân Trên Lối Cỏ', 'không đè tên bài trong claim');
  const ov = { [res[2].key]: 'QTAF22629501' };
  res = Y.resolveClaims(items, songs, ov);
  assert.strictEqual(res[2].source, 'manual');
  assert.strictEqual(res[2].dk.title, 'Vol 7. Phố Nhạt Nắng');
  const pairs = Y.allowlistPairs(res, new Set(['EfiYAyMxb64|QTAF22629497']));
  assert.strictEqual(pairs.length, 3);
  assert.strictEqual(pairs[0].already, true);
  assert.strictEqual(pairs[1].already, false);
});

test('soạn nội dung giải trình', () => {
  const t = Y.fillTemplate(Y.DEFAULT_TEMPLATE, { signature: 'Music Box Free' });
  assert.ok(t.startsWith('Hello DistroKid team,\n\nI am the original creator'));
  assert.ok(t.endsWith('Thank you\nMusic Box Free'));
  assert.strictEqual(Y.fillTemplate('Hi\n<chữ ký>', { signature: 'A' }), 'Hi\nA');
  assert.strictEqual(Y.fillTemplate('{song} {isrc} {unknown}', { song: 'S', isrc: 'I' }), 'S I {unknown}');
});

test('xuất rồi nhập lại JSON', () => {
  const items = Y.parseScanJson([{ videoId: 'EfiYAyMxb64', song: 'X', claimant: 'Y', type: 'T', impact: 'I' }]);
  const back = Y.parseScanJson(Y.exportScan(items));
  assert.strictEqual(back[0].url, 'https://www.youtube.com/watch?v=EfiYAyMxb64');
  assert.strictEqual(back[0].impact, 'I');
  const nested = Y.parseScanJson({ videos: [{ videoId: 'EfiYAyMxb64', title: 'V', claims: [{ song: 'A' }, { song: 'B' }] }] });
  assert.strictEqual(nested.length, 2);
  assert.strictEqual(nested[1].videoTitle, 'V');
});

test('video id từ URL', () => {
  assert.strictEqual(Y.videoIdFromUrl('https://www.youtube.com/watch?v=EfiYAyMxb64&t=3'), 'EfiYAyMxb64');
  assert.strictEqual(Y.videoIdFromUrl('https://youtu.be/EfiYAyMxb64'), 'EfiYAyMxb64');
  assert.strictEqual(Y.videoIdFromUrl('/video/EfiYAyMxb64/edit'), 'EfiYAyMxb64');
  assert.strictEqual(Y.videoIdFromUrl('https://studio.youtube.com/video/EfiYAyMxb64/copyright'), 'EfiYAyMxb64');
});

test('cột Thông báo: nhận cả "Ineligible …"', () => {
  const re = require('../lib/selectors.js').SEL.studio.copyrightRestrictionText;
  for (const t of ['Ineligible to earn', 'Ineligible to monetize', 'Không đủ điều kiện', 'Copyright']) assert.ok(re.test(t), t);
});
