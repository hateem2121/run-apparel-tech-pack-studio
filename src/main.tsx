import './ui/zodJitless';
import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { SkeletonShell } from './ui/components/Skeleton';

// The building-block gallery exists only in development; a production build drops it.
const UiKitPage = import.meta.env.DEV
  ? lazy(() => import('./ui/dev/UiKitPage').then((m) => ({ default: m.UiKitPage })))
  : null;
const showUiKit = UiKitPage !== null && new URLSearchParams(window.location.search).get('view') === 'ui-kit';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found.');
}

createRoot(rootEl).render(
  showUiKit && UiKitPage ? (
    <Suspense fallback={<SkeletonShell label="Opening the UI kit…" />}>
      <UiKitPage />
    </Suspense>
  ) : (
    <App />
  ),
);
