import { createRoot } from 'react-dom/client';
import '@fontsource/orbitron/latin-600.css';
import '@fontsource/orbitron/latin-700.css';
import '@fontsource/rajdhani/latin-400.css';
import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-700.css';
import './styles.css';
import App from './App';
import { installNativeBridge } from './lib/native';

// Inside the Expo/APK shell this swaps browser speech for the phone's engines.
installNativeBridge();

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);

// PWA: cache the shell so Honey opens instantly (and offline).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* SW is a nice-to-have; the app works without it */
    });
  });
}
