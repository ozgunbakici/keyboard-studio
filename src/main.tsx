import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './App';
import {initApp} from './state/actions';
import {getState, setState} from './state/store';
import './index.css';

document.documentElement.dataset.theme = 'dark';
void initApp();
// After a deploy the old chunk files are gone; reload once to pick up the new build (at most every 30 s).
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('chunk-reload') ?? 0);
  if (Date.now() - last < 30_000) return;
  sessionStorage.setItem('chunk-reload', String(Date.now()));
  event.preventDefault();
  location.reload();
});
// Test hook: lets E2E tests fake a connected board (opt-in with ?e2e).
if (new URLSearchParams(location.search).has('e2e')) Object.assign(window, {__studio: {getState, setState}});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
