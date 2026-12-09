import { defineContentScript } from 'wxt/utils/define-content-script';
import { installNetworkTracker } from '../collector/networkTracker';
import { listenForPageHooks } from '../collector/pageHooks';
import { isBotGuardedHost } from '../shared/flowProviders';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    // Google and YouTube compare fetch/XHR/alert with the originals; a wrapper there means a captcha. Touch nothing.
    if (isBotGuardedHost(location.hostname)) return;
    installNetworkTracker();
    // Native dialogs and permission prompts are not in the DOM. The hooks that report them are switched on
    // by the content script only while a recording runs; until then the page keeps its own functions.
    listenForPageHooks();
  },
});
