# YT Claim Helper

Extension Chrome giúp xử lý nhanh các claim Content ID mà video **của chính bạn** bị dính vì nhạc bạn phát hành qua DistroKid.
Có 3 bước, mỗi bước một nút bấm, làm trong side panel:

1. **Quét** YouTube Studio → danh sách video đang có claim (tên bài, bên claim, loại, tác động). Xuất JSON (Copy / Tải file).
2. **Allowlist** trên DistroKid → ghép mỗi video với bài của bạn, điền “YouTube URL” + chọn bài rồi bấm DONE.
3. **Giải trình** trên YouTube Studio → “Chọn cách giải quyết” → Giải trình, điền nội dung soạn sẵn + chữ ký, gửi hàng loạt.

## Cài đặt

1. Mở `chrome://extensions`, bật **Chế độ dành cho nhà phát triển** (góc phải trên).
2. Bấm **Tải tiện ích đã giải nén** (Load unpacked) → chọn thư mục `extensions/yt-claim-helper`.
3. Ghim extension lên thanh công cụ. Bấm icon để mở side panel.

Sửa code xong thì bấm nút ↻ trên thẻ extension ở `chrome://extensions` và tải lại tab Studio / DistroKid.

## Cách dùng

Bạn tự đăng nhập YouTube Studio và DistroKid trong Chrome. Extension không đăng nhập hộ.

**Chạy thử** đang bật sẵn (công tắc vàng ở đầu panel): khi đó extension điền mọi thứ nhưng **không bấm DONE / Gửi**.
Hãy chạy thử một lượt, nhìn kết quả, rồi mới tắt (công tắc chuyển đỏ “CHẠY THẬT”).

### Chạy ở đâu: cửa sổ mới hay trình duyệt này
Ô chọn **“Chạy ở”** đầu panel:
- **Cửa sổ mới riêng** (mặc định): extension mở YouTube Studio và DistroKid trong **một cửa sổ Chrome riêng** và làm
  việc ở đó, không giật tab bạn đang xem. Bạn dùng tab khác bình thường.
- **Trình duyệt này (tab đang mở)**: dùng tab Studio / DistroKid trong cửa sổ bạn đang mở (chưa có thì mở tab mới);
  extension chuyển sang tab đó khi chạy. Hợp khi bạn muốn nhìn từng bước.

Extension không mở được một trình duyệt/hồ sơ Chrome khác: muốn chạy ở hồ sơ khác thì cài extension ở hồ sơ đó và
đăng nhập YouTube/DistroKid ở đó.

Khi chạy ở cửa sổ mới:
- Đừng thu nhỏ (minimize) cửa sổ đó. Tốt nhất để nó lộ ra một phần (góc màn hình hoặc màn hình phụ): Chrome có thể
  ngừng vẽ trang bị che kín, khi đó hộp thoại của Studio có thể không hiện.
- Side panel phải còn mở (panel đếm giờ hộ trang chạy nền để Chrome không làm chậm).
- Nút “Đọc hộp claim đang mở” luôn đọc tab Studio bạn đang xem, không dùng cửa sổ riêng.

### Bước 1 — Quét
- **Quét cả kênh**: extension tự mở trang Nội dung (tab **Video**, trang 1), với mỗi video có chữ ở cột **Thông báo**
  (“Có thể bị hạn chế”, “Bản quyền”…) thì rê chuột vào đó → bấm **Xem chi tiết** → đọc hộp “Tổng quan về thông báo
  xác nhận quyền sở hữu” → đóng hộp, rồi lật sang trang sau đến hết. Video nào mở hộp lỗi thì thử thêm trang
  `studio.youtube.com/video/<id>/copyright`. Mẹo: đặt “Số hàng mỗi trang” lớn để ít phải lật trang.
- **Đọc hộp claim đang mở** (chỉ cho 1 video lẻ): tự mở hộp claim của một video (rê chuột vào ô Thông báo → Xem chi tiết) rồi bấm nút này
  để đọc đúng hộp đang mở. Dùng khi quét cả kênh bỏ sót video.
- **Copy JSON / Tải file**: xuất kết quả. **Dán JSON…**: nạp lại file đã xuất (hoặc gộp thêm).
- **Danh sách dài (100+ claim)**: claim được gom theo video; ô **Tìm** lọc theo tên video / bài / bên claim; bộ lọc
  **Chưa giải trình / Giải trình lỗi / Đã giải trình**; lý do lỗi hiện ngay dưới claim. Hộp xem lại trước khi chạy cũng có ô lọc,
  “Chọn hết / Bỏ hết” chỉ áp dụng cho các dòng đang hiện. Nút ✕ cạnh tên video xoá các claim của video đó.
- **Xoá bớt**: nút **✕** trên từng claim để xoá claim đó; chọn bộ lọc (vd “Bài lạ”) rồi **Xoá mục đang hiện** để xoá cả nhóm;
  **Xoá kết quả quét** để xoá hết claim rồi quét lại. Các nút xoá này giữ danh sách bài DistroKid, ghép tay và kết quả
  đã gửi (để quét lại không gửi trùng). **Xoá tất cả** (trong “Nhật ký & công cụ”) xoá luôn những thứ đó.

### Bước 2 — Allowlist DistroKid
1. Mở trang YouTube allowlist của DistroKid (trang có ô “YouTube URL” và menu “Select the song associated with this video”).
   Lần đầu extension mở `https://distrokid.com/youtube/`. Nếu trang allowlist của bạn ở chỗ khác, tự vào trang đó.
   Từ lần sau extension nhớ địa chỉ.
2. Bấm **Đọc danh sách bài**: lấy toàn bộ bài trong menu (tên + ISRC) và các URL đã allowlist sẵn trên trang.
3. Xem khung **Ghép claim ↔ bài**. Mỗi claim có nhãn:
   - **Khớp / Khớp ISRC**: tên bài trong claim trùng bài của bạn (bỏ qua “Vol N.”, hoa thường, dấu câu, cả khi thiếu dấu).
   - **Gần đúng – kiểm tra**: chỉ giống một phần. Bấm “Đúng bài này” nếu đúng, hoặc chọn bài khác.
   - **Trùng tên – chọn bài**: có nhiều bài cùng tên ở các Vol. Chọn tay.
   - **Bài lạ**: không có trong danh sách của bạn, ví dụ claim “Overdrive – HHH3”. Mặc định **không** allowlist,
     **không** giải trình. Nếu thật ra đó là bài của bạn dưới tên khác, chọn bài trong menu (nhãn đổi thành “Chọn tay”).
4. Bấm **Điền allowlist…** → hiện danh sách (video → bài). Tick sẵn các mục khớp chắc. Mục đã có trên DistroKid bị khoá.
   Bấm **Xác nhận** một lần. Hộp “Are you sure? This can't be undone.” của DistroKid sẽ được tự chấp nhận cho từng mục
   trong lượt này. Sau mỗi DONE, extension đọc lại trang để thấy URL đã vào danh sách thì mới ghi “✓ xong”.

### Bước 3 — Giải trình
1. Mở **Nội dung giải trình & chữ ký**: sửa nội dung, nhập **Chữ ký** (dòng cuối thư) và **Họ tên đầy đủ**
   (ô chữ ký pháp lý trong form của YouTube; để trống thì dùng Chữ ký). Mọi thứ được lưu cho lần sau.
   Biến dùng được: `{signature}` `{song}` `{isrc}` `{videoUrl}` `{videoTitle}` `{claimant}`.
2. **Lý do chọn trong form**: các từ khoá dùng để chọn lý do giải trình, theo thứ tự ưu tiên
   (mặc định “Nội dung gốc / Original content”, rồi “Giấy phép / License”).
3. Bấm **Giải trình…** → danh sách claim để tick chọn. Bước 3 **không cần bước 2**: làm ngay sau khi quét.
   - Chưa đọc danh sách bài DistroKid: tick sẵn mọi claim còn nút “Chọn cách giải quyết”. Bỏ tick claim không phải bài của bạn.
   - Đã đọc danh sách bài: tick sẵn claim khớp bài của bạn; bài lạ / gần đúng không tick sẵn nhưng vẫn tick tay được.
   - Claim đã gửi trước đó, hoặc không còn nút giải trình, bị khoá.
4. Bấm **Xác nhận**. Với mỗi claim, extension tải lại trang Nội dung, lật tới video đó, mở hộp claim
   (Thông báo → Xem chi tiết), bấm “Chọn cách giải quyết” → thẻ **“Phản đối”** → Tiếp tục,
   chọn lý do, đánh dấu các ô xác nhận, điền nội dung + chữ ký, rồi bấm Gửi (hoặc dừng trước nút Gửi nếu đang chạy thử).
   Tiến độ và kết quả từng claim (xong / chạy thử OK / lỗi / bỏ qua / chưa rõ) hiện ngay trong danh sách.
   Bấm **Dừng** để dừng sau mục đang làm.
5. **Gửi thật** sau khi chạy thử ổn: bấm **“Gửi thật N mục chạy thử OK…”** (hiện ra khi có claim chạy thử OK).
   Hộp xem lại tick sẵn đúng các claim đó; bấm xác nhận → panel hỏi lại lần cuối → extension đi lại các bước,
   bấm **Gửi** (nếu Studio hỏi lại “Bạn có chắc…” thì bấm Gửi trong hộp đó đúng 1 lần). Công tắc Chạy thử không bị đổi.
   Gửi xong, extension đọc lại trạng thái claim trên Studio (ví dụ “Đang giải trình”), đổi nhãn claim thành
   **“Giải trình: ✓ đã gửi”** và khoá claim đó để không gửi trùng. Không thấy xác nhận thì báo “? chưa rõ” — kiểm tra tay.

   Nếu YouTube không nhận cú bấm giả lập (bấm “Tiếp tục” mà hộp không đổi), extension bấm “thật” qua
   `chrome.debugger` (quyền **debugger** trong manifest). Lúc đó Chrome hiện dải *“YT Claim Helper đã bắt đầu gỡ lỗi
   trình duyệt này”* — bình thường, đừng bấm Huỷ trong lúc chạy; dải tự tắt khi chạy xong. Nếu vẫn không đi tiếp,
   claim báo lỗi ngay (không bấm lặp), nhật ký có dòng “Chẩn đoán — …” mô tả cấu trúc nút: bấm **Chép nhật ký** gửi lại.

Nội dung mặc định:
```
Hello DistroKid team,

I am the original creator, copyright owner, and the artist of this track. I distributed this exact song through DistroKid.
I have already added this specific video URL to the YouTube Allowlist via my DistroKid dashboard.
Please release this claim immediately so I can restore monetization on my own Channel.
Thank you
{signature}
```

## Định dạng JSON

```json
{
  "tool": "yt-claim-helper", "version": 1, "scannedAt": "2026-12-02T10:00:00.000Z",
  "items": [
    {
      "videoId": "EfiYAyMxb64", "url": "https://www.youtube.com/watch?v=EfiYAyMxb64",
      "videoTitle": "Vol 1: Nhạc Relax Thanh Tịnh - Sáo Trúc & Piano Thư Giãn Dễ Ngủ",
      "song": "Overdrive", "claimant": "HHH3", "isrc": "",
      "type": "Bản quyền · Âm thanh", "impact": "Không ảnh hưởng đến video.",
      "status": "", "canDispute": true
    }
  ]
}
```
Khi dán vào, extension nhận cả mảng phẳng `[...]` hoặc dạng `{ "videos": [{ "videoId", "title", "claims": [...] }] }`.
Chỉ cần `videoId` (hoặc `url`) và `song`.

## Khi YouTube Studio / DistroKid đổi giao diện

Mọi bộ chọn và chữ nhận diện nút nằm ở **`lib/selectors.js`** (có cả tiếng Việt và tiếng Anh). Extension luôn chờ
phần tử xuất hiện rồi mới bấm. Nếu báo “Hết giờ chờ…”:
1. Mở trang Studio đó, trong panel vào **Nhật ký & công cụ → Kiểm tra selector Studio**: nhật ký hiện số phần tử
   tìm được, các nút và lựa chọn trong hộp thoại đang mở.
2. Sửa regex / selector tương ứng trong `lib/selectors.js`, bấm ↻ ở `chrome://extensions`, tải lại tab.

Nhật ký ghi từng bước giải trình (bấm nút nào, chọn lý do nào), dùng để biết nó kẹt ở đâu.

## Kiểm tra (không cần đăng nhập)

```bash
node --test extensions/yt-claim-helper/test/core.test.js
```
Test logic: đọc menu DistroKid (dòng copy từ ảnh chụp), ghép bài (có dấu / không dấu / “Vol 1.Tách…” dính chữ /
trùng tên / gần đúng / ISRC), soạn nội dung, xuất–nhập JSON.

```bash
PLAYWRIGHT=/đường/dẫn/tới/node_modules/playwright node extensions/yt-claim-helper/test/e2e.cjs
```
Nạp extension thật vào Chromium, chặn mọi request tới `studio.youtube.com` / `distrokid.com` và trả về **trang giả lập**
trong `test/fixtures/`. Chạy trọn 3 bước, cả chạy thử lẫn chạy thật **trên trang giả**: quét 2 trang danh sách, đọc claim,
đọc menu bài, allowlist (confirm tự chấp nhận, kiểm tra URL đã vào danh sách), giải trình (dừng trước Gửi khi chạy thử,
gửi đủ nội dung + chữ ký + lý do khi chạy thật), không gửi trùng khi chạy lại.

## Giới hạn — cần bạn tự thử khi đăng nhập

- **Chưa chạy trên trang thật.** Trang giả trong `test/fixtures/` được dựng theo ảnh chụp màn hình, không phải HTML thật
  của YouTube Studio / DistroKid. Lần đầu hãy để **Chạy thử** và kiểm tra từng bước:
  1. Bước 1 “Quét cả kênh”: có đọc đủ video và claim không? Extension giả lập rê chuột để hiện tooltip “Xem chi tiết”.
     Nếu nhật ký báo “Không mở được hộp claim”, tự mở hộp của một video rồi bấm “Đọc hộp claim đang mở”, và chạy
     “Kiểm tra selector Studio” khi hộp đang mở, gửi nhật ký để sửa `lib/selectors.js`.
  2. Bước 2 chạy thử: ô URL có được điền, menu có chọn đúng bài không? (Mục cuối được giữ nguyên trên trang để bạn nhìn.)
  3. Bước 3 chạy thử: hộp giải trình có đi đến bước cuối, nội dung và chữ ký có đúng chỗ không? (Hộp của claim cuối
     để mở cho bạn xem.)
- Form giải trình của YouTube có nhiều bước và hay thay đổi. Extension đi qua theo chữ trên nút (Tiếp tục / Gửi…),
  tự đánh dấu **mọi** ô xác nhận trong hộp thoại, chọn lý do theo từ khoá. Hãy đọc kỹ các ô xác nhận đó ở lần chạy thử.
- Giải trình và allowlist **không hoàn tác được**. Giải trình sai có thể khiến bên claim gửi yêu cầu gỡ video (gậy bản quyền).
  Chỉ giải trình claim của đúng bài bạn sở hữu. Allowlist trên DistroKid có thể mất tới 1 tuần mới có hiệu lực.
- Claim “Overdrive – HHH3” trong ảnh chụp không trùng tên bài nào trong danh sách DistroKid của bạn nên là **bài lạ**.
  Nếu đó không phải bài của bạn thì đừng giải trình bằng mẫu này.
- Chỉ quét tab **Video** của trang Nội dung (không quét Shorts / Phát trực tiếp).
- Side panel phải để mở trong lúc chạy hàng loạt (đóng panel là dừng). Tab Studio / DistroKid sẽ được chuyển lên trước
  và tự chuyển trang.
- Mỗi lần chỉ xử lý một mục, có nghỉ giữa các mục (`timing` trong `lib/selectors.js`).
- Dữ liệu (kết quả quét, danh sách bài, ghép tay, kết quả gửi, nội dung, chữ ký) chỉ lưu trong `chrome.storage.local`
  của máy bạn. **Xoá tất cả** trong “Nhật ký & công cụ” để làm lại từ đầu (giữ nội dung + chữ ký).

## Cấu trúc

```
manifest.json          MV3: side panel, content script cho studio.youtube.com và distrokid.com
background.js          bấm icon → mở side panel
sidepanel.html/css/js  giao diện 3 bước + điều khiển chạy hàng loạt (chuyển trang, gửi lệnh, ghi kết quả)
lib/core.js            logic thuần: chuẩn hoá tên, ghép bài, soạn nội dung, JSON
lib/selectors.js       TẤT CẢ selector + chữ nhận diện nút + thời gian chờ
lib/dom.js             chờ phần tử, tìm xuyên shadow DOM, điền ô, bấm nút
content/studio.js      quét danh sách video, đọc bảng claim, đi qua hộp giải trình
content/distrokid.js   đọc menu bài + URL đã allowlist, điền URL + chọn bài + bấm DONE
test/                  test logic (node --test) và test trên trang giả (Playwright)
```

## Firefox (≥ 128)

Cùng một mã nguồn chạy được trên Firefox: vào `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → chọn `manifest.json`.
Bấm icon để bật/tắt sidebar. Firefox sẽ cảnh báo các khoá của Chrome (`side_panel`, quyền `sidePanel`, `debugger`); có thể bỏ qua.

Khác biệt: Firefox không có `chrome.debugger`, nên bước “bấm thật” (cách thử cuối khi nút Studio không nhận cú bấm giả lập)
không dùng được — các cách bấm khác vẫn chạy. Nếu một nút Studio chỉ nhận chuột thật thì trên Firefox bước đó sẽ báo lỗi.
