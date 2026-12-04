import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { DEMO } from './lib/api';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/atkinson-hyperlegible/400-italic.css';
import './styles/app.css';
import { App } from './App';
import { ToastProvider, ConfirmProvider } from './components/ui';

// The demo is hosted inside a sandboxed frame, so it keeps its route in memory.
const Router = DEMO ? MemoryRouter : BrowserRouter;
const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: (n, e: any) => e?.status >= 500 && n < 2, refetchOnWindowFocus: true } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <Router>
        <ToastProvider><ConfirmProvider><App /></ConfirmProvider></ToastProvider>
      </Router>
    </QueryClientProvider>
  </StrictMode>,
);
