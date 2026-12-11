import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Shield,
  ArrowRight,
  Terminal,
} from 'lucide-react';
import { useEngineStore } from '../../stores/useEngineStore';
import { startupDiagnostics } from '../../utils/startupDiagnostics';
import { Button } from '../ui/Button';

export interface StartupGateProps {
  children: React.ReactNode;
}

const STARTUP_TIMEOUT_MS = 4000;

export const StartupGate: React.FC<StartupGateProps> = ({ children }) => {
  const { isTauri, connectionState, appInfo, health, error, checkHealth } = useEngineStore();
  const diagnostics = useSyncExternalStore(
    startupDiagnostics.subscribe,
    startupDiagnostics.getSnapshot,
    startupDiagnostics.getSnapshot
  );

  const [dismissedToApp, setDismissedToApp] = useState(false);
  const [hasPassedGate, setHasPassedGate] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    startupDiagnostics.markAppInitialized();
    void checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    if (
      dismissedToApp ||
      connectionState === 'connected' ||
      connectionState === 'browser'
    ) {
      setHasPassedGate(true);
    }
  }, [dismissedToApp, connectionState]);

  useEffect(() => {
    if (hasPassedGate || connectionState !== 'connecting') {
      setTimedOut(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setTimedOut(true);
      startupDiagnostics.record(
        'warn',
        'ipc',
        'Backend health check exceeded initial startup window; offering retry/continue.'
      );
    }, STARTUP_TIMEOUT_MS);

    return () => window.clearTimeout(timer);
  }, [connectionState, hasPassedGate]);

  const handleRetry = () => {
    setTimedOut(false);
    void checkHealth();
  };

  // Once backend health check succeeds (connected or browser mode) or user continues, render main workspace
  const isReady =
    hasPassedGate ||
    dismissedToApp ||
    connectionState === 'connected' ||
    connectionState === 'browser';

  if (isReady) {
    return <>{children}</>;
  }

  const recentErrors = diagnostics.events.filter((e) => e.level === 'error').slice(-5);
  const showFailureActions = connectionState === 'unavailable' || timedOut;

  return (
    <div className="h-screen w-screen flex items-center justify-center p-6 bg-[#05070A] text-[#F8FAFC] overflow-y-auto">
      <div className="max-w-lg w-full bg-[#0D1117] border border-[#1E293B] rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-[#2563EB]/15 border border-[#2563EB]/30 flex items-center justify-center text-[#60A5FA] shrink-0">
            {showFailureActions ? (
              <AlertTriangle className="w-6 h-6 text-amber-400" />
            ) : (
              <Shield className="w-6 h-6 text-[#60A5FA]" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-bold text-[#F8FAFC] tracking-tight">
              Aegis File Encryption Tool
            </h1>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              {showFailureActions
                ? 'Startup health check requires attention'
                : 'Verifying frontend environment and desktop encryption engine...'}
            </p>
          </div>
        </div>

        {/* Status Checklist */}
        <div className="space-y-2.5 text-xs">
          <div className="p-3 rounded-xl bg-[#05070A] border border-[#1E293B] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <div className="font-semibold text-[#E2E8F0]">Frontend Initialization</div>
                <div className="text-[11px] text-[#64748B]">
                  Document: {diagnostics.documentReadyState} • React mounted
                </div>
              </div>
            </div>
            <span className="font-mono text-[11px] text-emerald-400">READY</span>
          </div>

          <div className="p-3 rounded-xl bg-[#05070A] border border-[#1E293B] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {connectionState === 'unavailable' || timedOut ? (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 text-[#60A5FA] animate-spin shrink-0" />
              )}
              <div>
                <div className="font-semibold text-[#E2E8F0]">Backend Health Check</div>
                <div className="text-[11px] text-[#64748B]">
                  {isTauri
                    ? connectionState === 'unavailable'
                      ? 'Desktop IPC engine did not respond'
                      : timedOut
                      ? 'Waiting for Tauri Rust engine response...'
                      : 'Connecting to Tauri Rust core...'
                    : 'Preparing local runtime...'}
                </div>
              </div>
            </div>
            <span
              className={`font-mono text-[11px] uppercase ${
                connectionState === 'unavailable' || timedOut
                  ? 'text-amber-400'
                  : 'text-[#60A5FA]'
              }`}
            >
              {connectionState === 'unavailable'
                ? 'UNAVAILABLE'
                : timedOut
                ? 'TIMEOUT'
                : health?.status || 'CHECKING'}
            </span>
          </div>
        </div>

        {/* Sanitized Error / Diagnostic Box */}
        {(error || recentErrors.length > 0) && (
          <div className="bg-[#05070A] border border-[#1E293B] rounded-xl p-3.5 space-y-2 text-[11px] font-mono">
            <div className="flex items-center gap-1.5 text-[#94A3B8]">
              <Terminal className="w-3.5 h-3.5 text-amber-400" />
              <span>Startup Diagnostics</span>
            </div>
            {error && <div className="text-rose-400 break-words">{error}</div>}
            {recentErrors.map((evt) => (
              <div key={evt.id} className="text-amber-300/90 break-words">
                [{evt.category}] {evt.message}
              </div>
            ))}
          </div>
        )}

        {/* Action Buttons when delayed or failed */}
        {showFailureActions && (
          <div className="flex flex-col sm:flex-row items-center gap-3 pt-1">
            <Button
              variant="primary"
              className="w-full sm:w-auto flex-1"
              icon={<RefreshCw className="w-4 h-4" />}
              onClick={handleRetry}
            >
              Retry Health Check
            </Button>
            <Button
              variant="secondary"
              className="w-full sm:w-auto flex-1"
              icon={<ArrowRight className="w-4 h-4" />}
              onClick={() => setDismissedToApp(true)}
            >
              Continue to App{appInfo ? ` (v${appInfo.version})` : ''}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};
