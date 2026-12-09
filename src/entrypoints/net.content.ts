import { defineContentScript } from 'wxt/utils/define-content-script';
import { installNetworkTracker } from '../collector/networkTracker';
import { listenForPageHooks } from '../collector/pageHooks';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    installNetworkTracker();
    // Native dialogs and permission prompts are not in the DOM. The hooks that report them are switched on
    // by the content script only while a recording runs; until then the page keeps its own functions.
    listenForPageHooks();
  },
});
