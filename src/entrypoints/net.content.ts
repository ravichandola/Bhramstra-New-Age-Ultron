import { defineContentScript } from 'wxt/utils/define-content-script';
import { installNetworkTracker } from '../collector/networkTracker';
import { installPageHooks } from '../collector/pageHooks';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    installNetworkTracker();
    // Native dialogs and permission prompts are not in the DOM; these hooks report them to the recorder.
    installPageHooks();
  },
});
