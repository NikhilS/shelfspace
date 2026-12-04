import React, {Suspense, lazy, useEffect} from 'react';
import {attachDiagnosticsSink} from '../lib/diagnosticsSink';
import {useDebug} from '../stores/debugStore';
import {DiagnosticsPillPopover} from './DiagnosticsPillPopover';
import {createPerformanceTrackBridge} from './performanceTrackBridge';
import {installBookishWindowToolkit} from './windowToolkit';

const LazyReactQueryDevtools = lazy(() =>
  import('@tanstack/react-query-devtools').then(m => ({
    default: m.ReactQueryDevtools,
  })),
);

/**
 * Lazy-loaded Diagnostics Runtime. Zero bytes of this chunk or `@tanstack/react-query-devtools`
 * ship in the main entry bundle. Mounting attaches the DevTools Performance track bridge and
 * `window.__bookish`; unmounting detaches all observers cleanly.
 */
export function DiagnosticsRuntime() {
  const isReactQueryDevtoolsEnabled = useDebug(
    state => state.isReactQueryDevtoolsEnabled,
  );

  useEffect(() => {
    const perfBridge = createPerformanceTrackBridge();
    const detachSink = attachDiagnosticsSink(event => {
      perfBridge.handleEvent(event);
    });
    const disposeToolkit = installBookishWindowToolkit();

    return () => {
      detachSink();
      perfBridge.dispose();
      disposeToolkit();
    };
  }, []);

  return (
    <>
      <DiagnosticsPillPopover />
      {isReactQueryDevtoolsEnabled && (
        <Suspense fallback={null}>
          <LazyReactQueryDevtools
            initialIsOpen={false}
            buttonPosition="bottom-left"
          />
        </Suspense>
      )}
    </>
  );
}
