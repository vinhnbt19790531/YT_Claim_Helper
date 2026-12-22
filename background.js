// Chrome: bấm icon extension → mở side panel.
// Firefox: không có sidePanel; bấm icon → bật/tắt sidebar (sidebar_action trong manifest).
const sp = chrome.sidePanel;
if (sp && sp.setPanelBehavior) {
  const setup = () => { sp.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {}); };
  chrome.runtime.onInstalled.addListener(setup);
  chrome.runtime.onStartup.addListener(setup);
} else if (typeof browser !== 'undefined' && browser.sidebarAction && chrome.action) {
  chrome.action.onClicked.addListener(() => { browser.sidebarAction.toggle(); });
}
