import React from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary, ToastProvider } from './components/ui/index.js';
import App from './App.jsx';
import 'leaflet/dist/leaflet.css';
import './styles/evride-tokens.css';
import './styles/primitives.css';

// Clear the landing anchor before BrowserRouter reads it, only on a full reload.
if (window.location.pathname === '/' && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', pathname + search);
  const restoration = window.history.scrollRestoration;
  window.history.scrollRestoration = 'manual';
  window.addEventListener('pageshow', () => requestAnimationFrame(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    window.history.scrollRestoration = restoration;
  }), { once: true });
}

// BrowserRouter + the single lib/ AuthProvider live in App.jsx (composition
// root); do not mount a second router or auth provider here.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
