import React from 'react';
import ReactDOM from 'react-dom/client';
import { ErrorBoundary, ToastProvider } from './components/ui/index.js';
import App from './App.jsx';
import 'leaflet/dist/leaflet.css';
import './styles/evride-tokens.css';
import './styles/primitives.css';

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
