import { defineContentScript } from 'wxt/utils/define-content-script';
import {
  installVitalsCollectorInPage,
  VITALS_COLLECTOR_CHANNEL,
} from '../collector/vitalsCollector';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: false,
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    installVitalsCollectorInPage(VITALS_COLLECTOR_CHANNEL);
  },
});
