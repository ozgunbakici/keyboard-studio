import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './App';
import {initApp} from './state/actions';
import {getState, setState} from './state/store';
import './index.css';

document.documentElement.dataset.theme = 'dark';
void initApp();
// Test hook: lets E2E tests fake a connected board (opt-in with ?e2e).
if (new URLSearchParams(location.search).has('e2e')) Object.assign(window, {__studio: {getState, setState}});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
