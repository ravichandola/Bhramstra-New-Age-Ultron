import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '../../styles/global.css';

import React from 'react';
import { createRoot } from 'react-dom/client';
import { applyThemeToDocument } from '../../features/theme/useThemeStore';
import { getCachedThemeSync } from '../../services/storageService';
import { ApprovalPage } from './ApprovalPage';
import { ApprovedDestinations } from './ApprovedDestinations';
import { OAuthPage } from './OAuthPage';
import { SecretPage } from './SecretPage';

applyThemeToDocument(getCachedThemeSync());

function Page({ hash }: { hash: string }) {
  if (hash.startsWith('oauth:')) return <OAuthPage id={hash.slice('oauth:'.length)} />;
  if (hash.startsWith('secret:')) return <SecretPage id={hash.slice('secret:'.length)} />;
  return hash ? <ApprovalPage id={hash} /> : <ApprovedDestinations />;
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <Page hash={window.location.hash.slice(1)} />
    </React.StrictMode>,
  );
}
