import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { initServerFromLocation } from './utils/serverEndpoint';
import './index.css';

initServerFromLocation();

if (window.location.protocol !== 'file:') {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
