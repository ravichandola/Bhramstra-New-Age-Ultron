import { defineContentScript } from 'wxt/utils/define-content-script';
import { installNetworkTracker } from '../collector/networkTracker';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    installNetworkTracker();
  },
});
