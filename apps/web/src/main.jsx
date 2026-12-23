import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource/fira-code/latin-500.css';
import './index.css';
import App from './App.jsx';
import { RouterProvider } from 'react-router-dom';
import router from './router';
import { loadConfig } from './config/loadConfig';
import { reportRefusedWrites } from './rbac/refusedWrites';
import { syncLogin } from './rbac/useAuth';

reportRefusedWrites();

const root = createRoot(document.getElementById('root'));

const portfolioEntry = /^\/portfolio(?:\/|$)/.test(window.location.pathname);
if (portfolioEntry) {
  root.render(<StrictMode><RouterProvider router={router} /></StrictMode>);
} else Promise.all([loadConfig(), syncLogin()])
  .then(() => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  })
  .catch((err) => {
    root.render(
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          textAlign: 'center',
          color: '#334155',
          background: '#f8fafc',
        }}
      >
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, marginBottom: 8 }}>
            Konfigurasi plant tak tersedia
          </div>
          <div style={{ fontSize: 14, color: '#64748b' }}>{String(err?.message || err)}</div>
        </div>
      </div>
    );
  });
