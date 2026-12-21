import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/plus-jakarta-sans/800.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/600.css';
import '@fontsource/source-serif-4/700.css';
import '@fontsource/jetbrains-mono/400.css';
import './index.css';
import { App } from './app/App';
import { applyTheme, storedTheme } from './shared/theme';
import { createSupabaseServices } from './infrastructure/supabase';
import { HttpFunctionalRunner, readDevToken } from './infrastructure/functional/httpFunctionalRunner';
import { configuredWorkbenchExtensionId, createChromeWorkbenchConnection } from './infrastructure/workbench/chromeConnection';

// Before the first paint, so the page never flashes the wrong theme.
applyTheme(storedTheme());

// The only place that chooses the implementations behind the screens.
const services = createSupabaseServices();
const workbenchExtensionId = configuredWorkbenchExtensionId(import.meta.env.WXT_WORKBENCH_EXTENSION_ID, services.config.extensionUrl);
if (workbenchExtensionId) services.workbenchConnection = createChromeWorkbenchConnection(workbenchExtensionId);
// Only under `pnpm admin:dev`, which puts the runner's token in the page. A build drops this branch and the runner
// with it; web/dev-runner/buildGuard.ts fails a build where it did not.
if (import.meta.env.DEV) {
  const token = readDevToken();
  if (token) services.functional = new HttpFunctionalRunner(token);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App services={services} />
  </StrictMode>,
);
