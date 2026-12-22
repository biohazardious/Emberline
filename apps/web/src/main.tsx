import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { queryClient } from './queryClient';
// In this order: a later file may refine an earlier one.
import './styles/base.css';
import './styles/controls.css';
import './styles/auth.css';
import './styles/workbench.css';
import './styles/panels.css';
import './styles/quota.css';
import './styles/drawer.css';
import './styles/terminal.css';
import './styles/usage.css';
import './styles/icons.css';
import './styles/updates.css';
import './styles/issues.css';
import './styles/project-settings.css';
import './styles/wizard.css';
import './styles/wizard-steps.css';
import './styles/recovery.css';
import './styles/ssh-keys.css';
import './ui.css';
import './error-filter.css';
import './responsive.css';
import './board-bulk.css';
import './git-page.css';
import { t } from './i18n';

// Apply the saved theme before the first paint, so sign-in and setup match the app.
try {
  const savedTheme = localStorage.getItem('emberline.theme');
  if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme;
} catch {
  // Storage unavailable: the default (dark) theme applies.
}

const fontLink = document.getElementById('emberline-google-fonts');
if (fontLink instanceof HTMLLinkElement) {
  if (fontLink.sheet) fontLink.media = 'all';
  else fontLink.addEventListener('load', () => (fontLink.media = 'all'), { once: true });
}

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary title={t('Emberline encountered an unexpected error')}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
