import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../../i18n';
import '../../styles.css';
import { VoiceTestPage } from './VoiceTestPage';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <VoiceTestPage />
    </I18nProvider>
  </StrictMode>,
);
