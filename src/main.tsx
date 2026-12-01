import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/chrome/ErrorBoundary';
import { useWorkbenchStore } from './store/workbenchStore';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary onReset={() => useWorkbenchStore.getState().loadSandbox()}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
