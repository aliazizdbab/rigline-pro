import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { DesktopOAuthBridge } from './components/DesktopOAuthBridge';
import './index.css';

const params = new URLSearchParams(window.location.search);
const isDesktopOAuth = params.get('desktopOAuth') === '1' && Boolean(params.get('state'));

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      {isDesktopOAuth ? <DesktopOAuthBridge /> : <App />}
    </React.StrictMode>,
  );
}
