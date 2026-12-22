// Chạy thử extension trong Chromium với trang GIẢ LẬP DistroKid / YouTube Studio (không cần đăng nhập,
// không gửi gì ra ngoài: mọi request tới studio.youtube.com và distrokid.com bị chặn và trả về file trong fixtures/).
// Kiểm được: quét (2 trang danh sách), đọc claim, đọc menu bài, ghép bài, allowlist (chạy thử + chạy thật trên trang giả,
// confirm() tự được chấp nhận), giải trình (chạy thử dừng trước Gửi + gửi thật trên trang giả).
// KHÔNG kiểm được: giao diện thật của YouTube Studio / DistroKid (trang giả chỉ là phỏng đoán theo ảnh chụp).
//
// Chạy:  PLAYWRIGHT=/đường/dẫn/node_modules/playwright node extensions/yt-claim-helper/test/e2e.cjs
//        (hoặc cài playwright rồi `node test/e2e.cjs`)
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const EXT = path.resolve(__dirname, '..');
const FX = path.join(__dirname, 'fixtures');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(cond, msg) { console.log((cond ? '  ✔ ' : '  ✖ ') + msg); if (!cond) failed++; }

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: process.env.HEADED ? false : true,
    args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT],
  });
  const nativeDialogs = [];
  ctx.on('page', (p) => p.on('dialog', (d) => { nativeDialogs.push({ url: p.url(), msg: d.message() }); d.dismiss().catch(() => {}); }));
  await ctx.route('https://distrokid.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(FX, 'distrokid.html')) }));
  await ctx.route('https://studio.youtube.com/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(FX, 'studio.html')) }));

  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  console.log('Extension id:', extId);

  const studio = await ctx.newPage();
  await studio.goto('https://studio.youtube.com/');
  const dk = await ctx.newPage();
  await dk.goto('https://distrokid.com/youtube/');

  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 420, height: 900 }); // bề rộng giống side panel
  const panelDialogs = [];
  panel.removeAllListeners('dialog');
  panel.on('dialog', (d) => { panelDialogs.push(d.message()); d.accept(); });
  await panel.goto('chrome-extension://' + extId + '/sidepanel.html');
  const waitIdle = async (timeout = 120000) => {
    await sleep(300);
    try {
      await panel.waitForFunction(() => document.getElementById('runbar').hidden, null, { timeout });
    } catch (e) {
      console.log('--- nhật ký panel ---\n' + (await panel.evaluate(() => document.getElementById('log').textContent)).split('\n').slice(-40).join('\n'));
      throw e;
    }
    if (!(await panel.evaluate(() => getComputedStyle(document.getElementById('runbar')).display === 'none'))) check(false, 'thanh tiến độ phải ẩn khi chạy xong');
  };
  const S = () => panel.evaluate(() => JSON.parse(JSON.stringify(window.__ytchPanel.state)));

  // Luồng chính chạy trên chính các tab test mở sẵn; chế độ cửa sổ riêng kiểm ở [9].
  await panel.selectOption('#runWhere', 'tab');
  console.log('\n[1] Quét cả kênh');
  await panel.click('#scanAllBtn');
  await waitIdle();
  let st = await S();
  const songs = st.items.map((c) => c.song + '|' + c.claimant).sort();
  check(st.items.length === 4, 'đọc được 4 claim trên 3 video (có trang 2): ' + songs.join(', '));
  const od = st.items.find((c) => c.song === 'Overdrive');
  check(od && od.claimant === 'HHH3' && /Bản quyền/.test(od.type) && /Không ảnh hưởng/.test(od.impact), 'claim Overdrive – HHH3 đủ loại + tác động: ' + JSON.stringify(od && { type: od.type, impact: od.impact }));
  check(!st.items.some((c) => c.videoId === 'BBBBBBBBBBB'), 'bỏ qua video không có claim');

  console.log('\n[1b] Đọc hộp claim đang mở');
  await studio.bringToFront();
  let t0 = Date.now();
  await panel.click('#scanHereBtn');
  await waitIdle(20000);
  check(panelDialogs.some((m) => /Chưa có hộp claim/.test(m)) && Date.now() - t0 < 8000, 'chưa mở hộp → báo rõ, không chờ lâu (' + (Date.now() - t0) + 'ms)');
  await studio.goto('https://studio.youtube.com/channel/UCtest123/videos/upload');
  await studio.waitForSelector('ytcp-video-row');
  await studio.hover('ytcp-video-row[data-id="AAAAAAAAAAA"] .tablecell-restrictions');
  await studio.click('#see');
  await studio.waitForSelector('.overview .act');
  await panel.click('#scanHereBtn');
  await waitIdle(20000);
  st = await S();
  check(st.items.length === 4 && st.items.some((c) => c.videoId === 'AAAAAAAAAAA' && c.song === 'Overdrive'), 'mở hộp rồi bấm → đọc đúng video (nhận ra qua tiêu đề "Video: …")');

  console.log('\n[1c] Giải trình được ngay, chưa cần bước 2');
  await panel.click('#tplBox summary');
  await panel.fill('#signature', 'X');
  await panel.click('#disputeBtn');
  check(await panel.locator('#reviewList input:checked').count() === 4, 'chưa có danh sách bài → tick sẵn cả 4 claim');
  await panel.click('#reviewCancel');
  await panel.fill('#signature', '');
  await sleep(600);

  console.log('\n[1d] Dán nhầm JSON claim vào ô danh sách bài');
  const nItems = (await S()).items.length;
  await panel.evaluate(() => { document.querySelector('#catalogPaste').closest('details').open = true; });
  await panel.fill('#catalogPaste', JSON.stringify({ tool: 'yt-claim-helper', version: 1, items: [{ videoId: 'ZZZZZZZZZZZ', videoTitle: 'Video dán', song: 'Bài dán', claimant: 'X' }] }));
  const nd = panelDialogs.length;
  await panel.click('#catalogPasteBtn');
  await sleep(400);
  check(panelDialogs.slice(nd).some((m) => /danh sách CLAIM/.test(m)), 'nhận ra JSON claim, hỏi nạp vào danh sách claim');
  let s1d = await S();
  check(s1d.items.length === nItems + 1 && !s1d.catalog.songs.length, 'nạp thêm 1 claim, không đụng danh sách bài');
  await panel.click('[data-del^="ZZZZZZZZZZZ|"]');
  await panel.fill('#catalogPaste', '');
  await panel.click('#catalogPasteBtn');
  check(panelDialogs.slice(-1)[0].startsWith('Ô dán đang trống'), 'ô dán trống → hướng dẫn rõ');

  console.log('\n[2] Đọc danh sách bài DistroKid + ghép');
  await panel.click('#readCatalogBtn');
  await waitIdle();
  st = await S();
  check(st.catalog.songs.length === 8, 'đọc 8 bài từ menu');
  check(st.catalog.existing.length === 1 && st.catalog.existing[0].isrc === 'QTAF22629497', 'đọc 1 URL đã allowlist sẵn');
  const res = await panel.evaluate(() => window.__ytchPanel.resolved().map((c) => [c.song, c.source]));
  check(JSON.stringify(res.filter((x) => x[1] === 'auto').map((x) => x[0]).sort()) === JSON.stringify(['Dấu Chân Trên Lối Cỏ', 'Nắng Xiên Qua Khung Cửa', 'Tiếng Mưa Ngoài Hiên Cũ']), '3 claim khớp bài, Overdrive là bài lạ');
  const badge = await panel.locator('.claim', { hasText: 'Overdrive' }).locator('.badge').first().textContent();
  check(badge === 'Bài lạ', 'Overdrive hiện nhãn "Bài lạ"');

  console.log('\n[3] Allowlist — chạy thử');
  await panel.click('#allowBtn');
  const rows = await panel.locator('#reviewList .ritem').count();
  const checked = await panel.locator('#reviewList input:checked').count();
  check(rows === 4 && checked === 2, 'hộp xem lại: 3 cặp video→bài + 1 bài lạ, tick sẵn 2 (1 cặp đã allowlist) — thấy ' + rows + '/' + checked);
  check(await panel.locator('#reviewList .ritem.disabled', { hasText: 'Overdrive' }).count() === 1, 'Overdrive không chọn được');
  await panel.click('#reviewOk');
  await waitIdle();
  st = await S();
  check(Object.values(st.results.allow).filter((r) => r.status === 'dry').length === 2, 'chạy thử: 2 mục "dry"');
  check((await dk.evaluate(() => (window.__added || []).length)) === 0, 'chạy thử không bấm DONE');

  console.log('\n[4] Allowlist — chạy thật (trên trang giả)');
  await panel.click('#dryRun'); // bật chế độ thật (hộp confirm của panel tự accept)
  st = await S();
  check(st.settings.dryRun === false, 'đã tắt chạy thử');
  await panel.click('#allowBtn');
  await panel.click('#reviewOk');
  await waitIdle();
  st = await S();
  const added = await dk.evaluate(() => window.__added || []);
  check(added.length === 2, 'trang DistroKid nhận 2 URL: ' + JSON.stringify(added));
  check(Object.values(st.results.allow).filter((r) => r.status === 'ok').length === 2, 'kết quả 2 mục "ok" (đã thấy URL trên trang)');
  check(!nativeDialogs.some((d) => /undone/.test(d.msg)), 'confirm "can\'t be undone" được tự chấp nhận sau khi xác nhận 1 lần');

  console.log('\n[5] Giải trình — chạy thử');
  await panel.click('#dryRun'); // bật lại chạy thử
  await panel.click('#disputeBtn');
  check(panelDialogs.some((m) => /chữ ký/.test(m)), 'đòi nhập chữ ký trước');
  await panel.fill('#signature', 'Music Box Free');
  await panel.fill('#fullName', 'Nguyen Van A');
  await sleep(600);
  const prev = await panel.locator('#preview').textContent();
  check(prev.endsWith('Thank you\nMusic Box Free') && prev.startsWith('Hello DistroKid team,'), 'xem trước nội dung có chữ ký');
  await panel.click('#disputeBtn');
  const drows = await panel.locator('#reviewList input:checked').count();
  check(drows === 3, 'tick sẵn 3 claim khớp + đã allowlist (thấy ' + drows + ')');
  check(await panel.locator('#reviewList .ritem', { hasText: 'Overdrive' }).locator('input:not(:checked):not(:disabled)').count() === 1, 'Overdrive (bài lạ) không tick sẵn nhưng tick tay được');
  await panel.click('#reviewOk');
  await waitIdle(240000);
  st = await S();
  const dres = Object.values(st.results.dispute);
  check(dres.length === 3 && dres.every((r) => r.status === 'dry'), 'chạy thử 3 claim đều dừng trước Gửi: ' + dres.map((r) => r.status + ' ' + r.msg).join(' | '));
  check((await studio.evaluate(() => JSON.parse(localStorage.getItem('submitted') || '[]'))).length === 0, 'không có giải trình nào bị gửi');
  const plog = await panel.locator('#log').textContent();
  if (!dres.every((r) => r.status === 'dry')) console.log(plog.split('\n').filter((l) => /Bước|Chẩn đoán|không đổi|Bấm|bấm|Chọn/.test(l)).slice(0, 40).join('\n'));
  check(/bấm giữa nút: div\.ytSpecTouchFeedbackShapeFill/.test(plog), 'nút "Tiếp tục" chỉ nhận ở lớp phủ con → bấm trúng lớp phủ');
  check(/bấm thật: chrome\.debugger/.test(plog), 'bước chỉ nhận cú bấm thật → bấm qua chrome.debugger được');

  console.log('\n[6] Giải trình — gửi thật các mục chạy thử OK (trên trang giả)');
  check((await panel.locator('#sendDryBtn').textContent()).includes('3') && await panel.locator('#sendDryBtn').isVisible(), 'hiện nút "Gửi thật 3 mục chạy thử OK"');
  check(await S().then((x) => x.settings.dryRun), 'vẫn đang bật chạy thử (nút gửi thật không đổi công tắc)');
  await panel.click('#sendDryBtn');
  check(await panel.locator('#reviewList input:checked').count() === 3, 'hộp xem lại tick đúng 3 mục chạy thử OK');
  const nDlg = panelDialogs.length;
  await panel.click('#reviewOk');
  check(!panelDialogs.slice(nDlg).some((m) => /GỬI THẬT 3/.test(m)), 'không hỏi xác nhận lại trước khi gửi thật (đã bấm Xác nhận ở hộp xem lại)');
  await waitIdle(240000);
  st = await S();
  const sub = await studio.evaluate(() => JSON.parse(localStorage.getItem('submitted') || '[]'));
  check(sub.length === 3, 'trang Studio giả nhận 3 giải trình');
  check(sub.every((s) => s.text.includes('DistroKid') && s.text.endsWith('Music Box Free') && s.sig === 'Nguyen Van A' && /Nội dung gốc/.test(s.reason)), 'nội dung + chữ ký + lý do đúng');
  check(Object.values(st.results.dispute).filter((r) => r.status === 'ok').length === 3, 'kết quả 3 "ok"');
  check(Object.values(st.results.dispute).every((r) => r.studioStatus === 'Đang giải trình'), 'đọc lại trạng thái trên Studio sau khi gửi: ' + Object.values(st.results.dispute).map((r) => r.studioStatus).join(', '));
  check(st.items.filter((c) => c.status === 'Đang giải trình' && !c.canDispute).length === 3, 'danh sách đổi trạng thái 3 claim thành "Đang giải trình"');
  check(await panel.locator('#claimList .badge', { hasText: '✓ đã gửi' }).count() === 3, 'nhãn "Giải trình: ✓ đã gửi" trên 3 claim');
  check(await panel.locator('#sendDryBtn').isHidden(), 'nút gửi thật ẩn đi khi không còn mục chạy thử OK');
  const plog6 = await panel.locator('#log').textContent();
  check(/Hộp hỏi lại → bấm/.test(plog6), 'hộp hỏi lại "Bạn có chắc…" → bấm Gửi đúng 1 lần');

  console.log('\n[7] Chạy lại không gửi trùng');
  await panel.click('#disputeBtn');
  check(await panel.locator('#reviewList input:checked').count() === 0, 'claim đã gửi không được tick lại');
  await panel.click('#reviewCancel');

  console.log('\n[8] Xoá bớt / xoá kết quả quét');
  await panel.click('[data-del^="CCCCCCCCCCC|"]');
  st = await S();
  check(st.items.length === 3 && !st.items.some((c) => c.song === 'Tiếng Mưa Ngoài Hiên Cũ'), 'nút ✕ xoá 1 claim');
  await panel.selectOption('#claimFilter', 'foreign');
  await panel.click('#delShownBtn');
  st = await S();
  check(st.items.length === 2 && !st.items.some((c) => c.song === 'Overdrive'), 'lọc "Bài lạ" → "Xoá mục đang hiện" xoá Overdrive');
  await panel.selectOption('#claimFilter', 'all');
  await panel.click('#clearScanBtn');
  st = await S();
  check(st.items.length === 0 && st.catalog.songs.length === 8 && Object.keys(st.results.dispute).length === 3, '"Xoá kết quả quét" xoá claim, giữ danh sách bài + kết quả đã gửi');

  console.log('\n[9] Chạy trong cửa sổ riêng');
  await panel.selectOption('#runWhere', 'window');
  const pagesBefore = ctx.pages().length;
  await panel.click('#scanAllBtn');
  await waitIdle();
  st = await S();
  check(st.items.length === 4, 'quét trong cửa sổ riêng vẫn đọc đủ 4 claim');
  check(ctx.pages().length === pagesBefore + 1, 'mở đúng 1 tab mới (cửa sổ riêng), không dùng tab của người dùng');
  await panel.click('#scanAllBtn');
  await waitIdle();
  check(ctx.pages().length === pagesBefore + 1, 'lần sau dùng lại cửa sổ đó, không mở thêm');
  await panel.fill('#claimSearch', 'overdrive');
  check(await panel.locator('#claimList .claim').count() === 1, 'ô tìm lọc còn 1 claim');
  await panel.fill('#claimSearch', '');

  await panel.screenshot({ path: process.env.SHOT || path.join(require('os').tmpdir(), 'ytch-panel.png'), fullPage: true });
  console.log('\nHộp thoại gốc của trang:', JSON.stringify(nativeDialogs));
  console.log(failed ? '\n✖ ' + failed + ' kiểm tra lỗi' : '\n✔ Tất cả kiểm tra đạt');
  await ctx.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
