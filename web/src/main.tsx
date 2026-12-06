import { createRoot } from 'react-dom/client';

import './styles.css';
import App from './App';
import { installNativeBridge } from './lib/native';

// Inside the Expo/APK shell this swaps browser speech for the phone's engines.
installNativeBridge();

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);

// PWA: cache the shell so Honey opens instantly (and offline).
//
// An update must never need a hard reload: the new worker takes over on its own
// and the page reloads once. `updateViaCache: 'none'` keeps the browser from
// serving sw.js from its own HTTP cache, which is how deployments used to sit
// invisible for hours.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        let reloading = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (reloading) return;
          reloading = true;
          window.location.reload();
        });
        registration.addEventListener('updatefound', () => {
          registration.installing?.addEventListener('statechange', function onChange() {
            if (this.state === 'installed' && navigator.serviceWorker.controller) {
              registration.waiting?.postMessage('skip-waiting');
            }
          });
        });
        const check = () => void registration.update().catch(() => undefined);
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) check();
        });
        window.setInterval(check, 15 * 60_000);
      })
      .catch(() => {
        /* SW is a nice-to-have; the app works without it */
      });
  });
}
