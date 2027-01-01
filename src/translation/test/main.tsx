import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n';
import '../../styles.css';
import { TestPage } from './TestPage';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <TestPage />
    </I18nProvider>
  </StrictMode>,
);
