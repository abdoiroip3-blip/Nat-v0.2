import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Purge legacy unmanaged shell cache so installed PWAs never stay pinned to an older UI version
if (typeof caches !== 'undefined') {
  void caches.delete('nawa-offline-shell-v1').catch(() => {});
}

// Keep installed PWA windows automatically synced with the newest Service Worker build
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  let hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    if (!refreshing) {
      refreshing = true;
      window.location.reload();
    }
  });

  const checkSwUpdate = () => {
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (reg) void reg.update().catch(() => {});
      })
      .catch(() => {});
  };

  window.addEventListener('load', checkSwUpdate);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkSwUpdate();
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
