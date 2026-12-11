export type DiagnosticCategory =
  | 'lifecycle'
  | 'asset'
  | 'exception'
  | 'rejection'
  | 'ipc';

export interface DiagnosticEvent {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  category: DiagnosticCategory;
  message: string;
}

export interface StartupDiagnosticsSnapshot {
  documentReadyState: string;
  domReadyAt: string | null;
  reactMounted: boolean;
  reactMountedAt: string | null;
  appInitialized: boolean;
  appInitializedAt: string | null;
  events: DiagnosticEvent[];
  hasAssetErrors: boolean;
  hasRuntimeErrors: boolean;
  hasCommandErrors: boolean;
}

const MAX_EVENTS = 50;

export function sanitizeDiagnosticText(input: unknown): string {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof Error
      ? `${input.name}: ${input.message}`
      : input && typeof input === 'object' && 'message' in input
      ? String((input as { message: unknown }).message)
      : String(input ?? 'Unknown error');

  return raw
    .replace(/password[:=]\s*\S+/gi, 'password=[REDACTED]')
    .replace(/passphrase[:=]\s*\S+/gi, 'passphrase=[REDACTED]')
    .replace(/key[:=]\s*[a-f0-9]{16,}/gi, 'key=[REDACTED]')
    .replace(/[a-f0-9]{64}/gi, '[REDACTED_HEX]')
    .replace(/bearer\s+\S+/gi, 'Bearer [REDACTED]');
}

class StartupDiagnosticsManager {
  private snapshot: StartupDiagnosticsSnapshot = {
    documentReadyState: typeof document !== 'undefined' ? document.readyState : 'unknown',
    domReadyAt:
      typeof document !== 'undefined' && document.readyState !== 'loading'
        ? new Date().toISOString()
        : null,
    reactMounted: false,
    reactMountedAt: null,
    appInitialized: false,
    appInitializedAt: null,
    events: [],
    hasAssetErrors: false,
    hasRuntimeErrors: false,
    hasCommandErrors: false,
  };

  private listeners = new Set<() => void>();
  private installed = false;

  public install(): void {
    if (this.installed || typeof window === 'undefined') {
      return;
    }
    this.installed = true;

    const readyState = typeof document !== 'undefined' ? document.readyState : 'unknown';
    this.record('info', 'lifecycle', `Document readiness state: ${readyState}`);

    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') {
        document.addEventListener(
          'DOMContentLoaded',
          () => {
            this.snapshot = {
              ...this.snapshot,
              documentReadyState: document.readyState,
              domReadyAt: new Date().toISOString(),
            };
            this.record('info', 'lifecycle', 'DOMContentLoaded fired (document ready)');
          },
          { once: true }
        );
      }

      window.addEventListener(
        'load',
        () => {
          this.snapshot = {
            ...this.snapshot,
            documentReadyState: document.readyState,
          };
          this.record('info', 'lifecycle', 'Window load event completed');
        },
        { once: true }
      );
    }

    // Capture phase listener catches failed <script>, <link>, and <img> resource loads
    window.addEventListener(
      'error',
      (event: Event) => {
        const target = event.target as HTMLElement | null;
        if (target && target !== (window as unknown as HTMLElement) && 'tagName' in target) {
          const tag = target.tagName.toLowerCase();
          if (tag === 'script' || tag === 'link' || tag === 'img') {
            const url =
              (target as HTMLScriptElement).src ||
              (target as HTMLLinkElement).href ||
              (target as HTMLImageElement).src ||
              'unknown';
            this.snapshot = { ...this.snapshot, hasAssetErrors: true };
            this.record('error', 'asset', `Failed to load <${tag}> asset: ${url}`);
            return;
          }
        }

        const errorEvent = event as ErrorEvent;
        const msg = sanitizeDiagnosticText(errorEvent.error || errorEvent.message || 'Uncaught JS error');
        const loc = errorEvent.filename ? ` (${errorEvent.filename}:${errorEvent.lineno})` : '';
        this.snapshot = { ...this.snapshot, hasRuntimeErrors: true };
        this.record('error', 'exception', `Uncaught JS exception: ${msg}${loc}`);
      },
      true
    );

    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      const reason = sanitizeDiagnosticText(event.reason);
      this.snapshot = { ...this.snapshot, hasRuntimeErrors: true };
      this.record('error', 'rejection', `Unhandled promise rejection: ${reason}`);
    });
  }

  public markReactMounted(): void {
    if (this.snapshot.reactMounted) return;
    this.snapshot = {
      ...this.snapshot,
      reactMounted: true,
      reactMountedAt: new Date().toISOString(),
      documentReadyState: typeof document !== 'undefined' ? document.readyState : this.snapshot.documentReadyState,
    };
    this.record('info', 'lifecycle', 'React root mounted successfully');
  }

  public markAppInitialized(): void {
    if (this.snapshot.appInitialized) return;
    this.snapshot = {
      ...this.snapshot,
      appInitialized: true,
      appInitializedAt: new Date().toISOString(),
    };
    this.record('info', 'lifecycle', 'Main App component initialized');
  }

  public recordCommandFailure(command: string, error: unknown): void {
    const safeMsg = sanitizeDiagnosticText(error);
    this.snapshot = { ...this.snapshot, hasCommandErrors: true };
    this.record('error', 'ipc', `Tauri command '${command}' failed: ${safeMsg}`);
  }

  public recordRuntimeError(context: string, error: unknown): void {
    const safeMsg = sanitizeDiagnosticText(error);
    this.snapshot = { ...this.snapshot, hasRuntimeErrors: true };
    this.record('error', 'exception', `${context}: ${safeMsg}`);
  }

  public record(level: 'info' | 'warn' | 'error', category: DiagnosticCategory, message: string): void {
    const cleanMessage = sanitizeDiagnosticText(message);
    const evt: DiagnosticEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      level,
      category,
      message: cleanMessage,
    };

    const nextEvents = [...this.snapshot.events, evt].slice(-MAX_EVENTS);
    this.snapshot = {
      ...this.snapshot,
      events: nextEvents,
    };

    const prefix = `[Aegis Startup][${category}]`;
    if (level === 'error') {
      console.error(prefix, cleanMessage);
    } else if (level === 'warn') {
      console.warn(prefix, cleanMessage);
    } else {
      console.info(prefix, cleanMessage);
    }

    this.emit();
  }

  public getSnapshot = (): StartupDiagnosticsSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}

export const startupDiagnostics = new StartupDiagnosticsManager();
