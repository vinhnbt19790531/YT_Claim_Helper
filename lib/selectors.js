// ============================================================================
//  TẤT CẢ BỘ CHỌN (SELECTOR) VÀ CHỮ NHẬN DIỆN NÚT Ở MỘT CHỖ.
//  YouTube Studio / DistroKid đổi giao diện → chỉ cần sửa file này.
//  - css:   danh sách CSS selector, thử lần lượt (có xuyên shadow DOM).
//  - text:  biểu thức chính quy so với chữ hiển thị (tiếng Việt + tiếng Anh).
// ============================================================================
(function (root) {
  'use strict';
  const SEL = {
    studio: {
      // Trang chi tiết claim của một video. {id} = video id.
      claimsPageUrl: 'https://studio.youtube.com/video/{id}/copyright',

      // --- Trang Nội dung (danh sách video) ---
      videoRow: ['ytcp-video-row', '#row-container.ytcp-video-row', 'tr[video-id]'],
      videoTitleLink: ['a#video-title', '#video-title a', 'a[href*="/video/"]'],
      // Cột "Thông báo" (trước đây là "Hạn chế"). Trang thật ghi "Có thể bị hạn chế", "Bản quyền"...
      restrictionsCell: ['.tablecell-restrictions', '#restrictions-text', '.restrictions-list', '[class*="restriction"]'],
      // Studio tiếng Anh có thể ghi "Sharing and …", "Tagged products"… thay vì chữ "Copyright" → nhận cả các chữ đó.
      copyrightRestrictionText: /bản quyền|copyright|xác nhận quyền sở hữu|hạn chế|restrict|claim|sharing|ad earnings|earning|limitation|revenue|monetiz|tagged|notice|thông báo|chia sẻ|doanh thu|kiếm tiền|gắn thẻ|ineligible|không đủ điều kiện/i,
      // Rê chuột vào ô thông báo → tooltip có nút này → mở hộp "Tổng quan về thông báo xác nhận quyền sở hữu".
      detailsText: /^(xem chi tiết|see details|view details)$/i,
      closeButton: ['#close-button', 'ytcp-icon-button[aria-label="Đóng"]', 'ytcp-icon-button[aria-label="Close"]', '[aria-label="Đóng"]', '[aria-label="Close"]', '[aria-label*="Đóng"]', '[aria-label*="Close"]'],
      firstPageButton: ['#navigate-first', 'ytcp-icon-button[aria-label*="Trang đầu"]', 'ytcp-icon-button[aria-label*="First page"]'],
      nextPageButton: ['#navigate-after', 'ytcp-icon-button[aria-label*="Trang tiếp"]', 'ytcp-icon-button[aria-label*="Next page"]'],

      // --- Bảng claim (trang /copyright hoặc hộp "Tổng quan về thông báo xác nhận quyền sở hữu") ---
      // Hàng claim được tìm bằng cách lấy nút "Chọn cách giải quyết"/"Xem chi tiết" rồi đi ngược lên hàng.
      claimRow: ['ytcr-video-content-list-row', 'ytcr-claim-row', '.claim-row', '[role="row"]', 'tr'],
      claimRowAnchorText: /chọn cách giải quyết|chọn hành động|select action|take action|xem chi tiết|see details|view details/i,
      selectActionText: /chọn cách giải quyết|chọn hành động|select action|take action/i,
      // Dòng tiêu đề bảng / tiêu đề hộp thoại — bỏ qua khi đọc hàng.
      claimHeaderText: /^(thông báo xác nhận quyền sở hữu|loại|tác động|hành động|claims?|copyright claims?|type|impact|actions?|content|nội dung|video:.*|điều đã xảy ra|what happened)$/i,
      claimTypeText: /bản quyền|copyright|âm thanh|audio|hình ảnh|visual|giai điệu|melody/i,
      impactText: /ảnh hưởng|kiếm tiền|chặn|bị chặn|doanh thu|monetiz|block|impact|không thể xem|viewable|revenue|ads/i,
      pendingText: /đang giải trình|đã phản đối|đang phản đối|đã kháng nghị|đang chờ|đang kháng nghị|đã giải trình|đã gửi|dispute(d)? pending|appeal(ed)? pending|disputed|under review|đang xem xét|đã nhả|released/i,

      // Menu sau khi bấm "Chọn cách giải quyết" → mục giải trình/kháng nghị.
      menuItem: ['tp-yt-paper-item', 'ytcp-text-menu tp-yt-paper-item', '[role="menuitem"]', '[role="option"]', 'ytcp-ve', 'button'],
      // Studio thật: hộp "Chọn một thao tác" có các thẻ Xóa bài hát / Thay thế bài hát / Cắt bỏ đoạn / Phản đối.
      disputeMenuText: /^(phản đối|giải trình|kháng nghị|dispute|appeal)\b/i,
      // Chữ của các thẻ khác — dùng để không bấm nhầm ra ngoài thẻ "Phản đối".
      otherActionsText: /thay thế bài hát|xóa bài hát|xoá bài hát|cắt bỏ đoạn|tắt tiếng|replace song|remove song|erase song|trim out|mute/i,

      // --- Hộp thoại giải trình nhiều bước ---
      dialog: ['tp-yt-paper-dialog[opened]', 'ytcp-dialog[opened] tp-yt-paper-dialog', 'tp-yt-paper-dialog', '[role="dialog"]', 'ytcp-dialog', 'dialog[open]'],
      radio: ['tp-yt-paper-radio-button', '[role="radio"]', 'input[type="radio"]'],
      checkbox: ['ytcp-checkbox-lit', 'tp-yt-paper-checkbox', '[role="checkbox"]', 'input[type="checkbox"]'],
      textArea: ['textarea', '#textbox[contenteditable="true"]', '[contenteditable="true"]'],
      textInput: ['input[type="text"]', 'input:not([type])', 'tp-yt-iron-input input'],
      button: ['ytcp-button', 'button', 'tp-yt-paper-button', '[role="button"]'],
      // Ô chữ ký trong form (khác nội dung giải trình).
      signatureLabelText: /chữ ký|signature|tên đầy đủ|họ và tên|full (legal )?name|your name/i,
      nextText: /^(tiếp|tiếp tục|tiếp theo|continue|next|đồng ý và tiếp tục|i understand|tôi hiểu)\b/i,
      submitText: /^(gửi|submit)\b|gửi giải trình|gửi kháng nghị|submit dispute|submit appeal/i,
      doneText: /^(xong|đóng|done|close)\b/i,
      // hộp hỏi lại sau khi bấm Gửi (nếu có) và nút đồng ý trong đó
      confirmAgainText: /bạn có chắc|xác nhận gửi|có muốn gửi|are you sure|confirm (your )?(dispute|submission)/i,
      confirmSendText: /^(gửi|xác nhận|đồng ý|submit|confirm|yes)\b/i,
      successText: /đã gửi|đã được gửi|submitted|dispute (has been )?submitted|giải trình của bạn đã|cảm ơn/i,
    },

    distrokid: {
      defaultUrl: 'https://distrokid.com/youtube/',
      urlInput: ['input[placeholder*="YouTube URL" i]', 'input[name*="url" i]', 'input[type="url"]'],
      songSelect: ['select'], // select nào có option "Select the song associated with this video"
      songSelectPlaceholder: /select the song associated/i,
      doneButtonText: /^done$/i,
      cancelButtonText: /^cancel$/i,
      addNewText: /^[^a-z0-9]*add new/i, // nút "Add New" mở form YouTube URL
      addButtonText: /^(\+\s*)?(add|add (a|another) (video|url)|allowlist (a|another) video|whitelist (a|another) video)\b/i,
      button: ['button', 'input[type="submit"]', 'input[type="button"]', 'a.btn', 'a.button', '[role="button"]', 'a'],
      confirmText: /can't be undone|cannot be undone|không thể hoàn tác/i,
      isrcInText: /ISRC:\s*([A-Z0-9-]{10,15})/i,
    },

    // Thời gian chờ (ms)
    timing: {
      waitElement: 15000,
      afterClick: 700,
      pageLoad: 40000,
      betweenItems: 1500,
    },
  };
  root.YTCH = Object.assign(root.YTCH || {}, { SEL });
  if (typeof module !== 'undefined' && module.exports) module.exports = { SEL };
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
