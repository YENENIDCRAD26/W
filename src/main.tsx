import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installNativeFetchBridge } from './utils/apiBase';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AuthProvider } from './components/AuthProvider';

// Ensure /api/* fetch calls route to the live backend inside Capacitor Android APKs
installNativeFetchBridge();

// Global safety guards to prevent unhandled async rejections or runtime errors from killing/exiting the active view
window.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  console.warn('[Alaghalab UnhandledRejection]', event.reason);
});

window.addEventListener('error', (event) => {
  if (event.message && /ResizeObserver|Script error/i.test(event.message)) {
    event.preventDefault();
    return;
  }
  console.warn('[Alaghalab WindowError]', event.message);
});

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary scopeLabel="المتصفح">
    <AuthProvider>
      <App />
    </AuthProvider>
  </AppErrorBoundary>
);
