import { defineBackground } from 'wxt/utils/define-background';

export default defineBackground(() => {
  if (typeof chrome !== 'undefined' && chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {
        // Ignore if unsupported in test environment
      });
  }
});
