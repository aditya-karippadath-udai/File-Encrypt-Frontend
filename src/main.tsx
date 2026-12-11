import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { sanitizeDiagnosticText, startupDiagnostics } from './utils/startupDiagnostics';
import './index.css';

startupDiagnostics.install();

function renderFatalMountFallback(container: HTMLElement | null, err: unknown) {
  const safeMsg = sanitizeDiagnosticText(err);
  if (!container) return;
  container.textContent = '';

  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'min-height:100vh;width:100%;display:flex;align-items:center;justify-content:center;background:#05070A;color:#F8FAFC;font-family:system-ui,-apple-system,sans-serif;padding:24px;box-sizing:border-box;';

  const card = document.createElement('div');
  card.style.cssText =
    'max-width:480px;width:100%;background:#0D1117;border:1px solid #1E293B;border-radius:16px;padding:24px;';

  const title = document.createElement('h1');
  title.style.cssText = 'margin:0 0 8px 0;font-size:18px;font-weight:700;';
  title.textContent = 'Aegis Startup Error';

  const desc = document.createElement('p');
  desc.style.cssText = 'margin:0 0 12px 0;font-size:13px;color:#94A3B8;line-height:1.5;';
  desc.textContent = 'The application interface could not be initialized cleanly.';

  const details = document.createElement('pre');
  details.style.cssText =
    'margin:0;padding:12px;border-radius:10px;background:#05070A;border:1px solid #1E293B;color:#FCA5A5;font-size:11px;white-space:pre-wrap;word-break:break-word;';
  details.textContent = safeMsg;

  card.appendChild(title);
  card.appendChild(desc);
  card.appendChild(details);
  wrapper.appendChild(card);
  container.appendChild(wrapper);
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  startupDiagnostics.recordRuntimeError('Root mount', 'Missing #root container element in DOM.');
} else {
  try {
    createRoot(rootElement).render(
      <StrictMode>
        <ErrorBoundary fullScreen>
          <App />
        </ErrorBoundary>
      </StrictMode>
    );
    startupDiagnostics.markReactMounted();
  } catch (err) {
    startupDiagnostics.recordRuntimeError('React createRoot', err);
    renderFatalMountFallback(rootElement, err);
  }
}
