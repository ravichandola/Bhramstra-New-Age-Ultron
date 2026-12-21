import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '../../styles/global.css';

import React from 'react';
import { createRoot } from 'react-dom/client';
import { applyThemeToDocument } from '../../features/theme/useThemeStore';
import { getCachedThemeSync } from '../../services/storageService';
import { ApprovalPage } from './ApprovalPage';

applyThemeToDocument(getCachedThemeSync());

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <ApprovalPage id={window.location.hash.slice(1)} />
    </React.StrictMode>,
  );
}
