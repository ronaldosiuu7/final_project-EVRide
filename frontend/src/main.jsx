import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './integrations/authBridge.jsx';
import { ErrorBoundary, ToastProvider } from './components/ui/index.js';
import App from './App.jsx';
import 'leaflet/dist/leaflet.css';
import './styles/admin.css';
import './styles/customer.css';
import './styles/maps.css';
import './styles/evride-tokens.css';
import './styles/primitives.css';
import './styles/customer-app.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </React.StrictMode>
);
