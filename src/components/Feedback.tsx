import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  tone: ToastTone;
  text: string;
}

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
}

interface FeedbackCtx {
  toast: {
    success: (text: string) => void;
    error: (text: string) => void;
    info: (text: string) => void;
  };
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const Ctx = createContext<FeedbackCtx | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const nextId = useRef(1);

  const pushToast = useCallback((tone: ToastTone, text: string) => {
    const id = nextId.current++;
    setToasts((cur) => [...cur.slice(-2), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((cur) => cur.filter((x) => x.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((cur) => cur.filter((x) => x.id !== id));
  }, []);

  const confirm = useCallback((opts: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      resolver.current?.(false);
      resolver.current = resolve;
      setDialog(opts);
    });
  }, []);

  const settle = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setDialog(null);
  }, []);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') settle(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, settle]);

  const value: FeedbackCtx = {
    toast: {
      success: (text) => pushToast('success', text),
      error: (text) => pushToast('error', text),
      info: (text) => pushToast('info', text),
    },
    confirm,
  };

  return (
    <Ctx.Provider value={value}>
      {children}

      {/* Floating Toasts */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-50 mx-auto flex max-w-md flex-col items-center gap-2 px-4 md:bottom-8"
      >
        {toasts.map((item) => (
          <div
            key={item.id}
            className="glass-bar animate-fade-up pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-sm"
          >
            {item.tone === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />}
            {item.tone === 'error' && <AlertTriangle className="h-4 w-4 shrink-0 text-neon-orange" />}
            {item.tone === 'info' && <Info className="h-4 w-4 shrink-0 text-neon-cyan" />}
            <span className="flex-1 text-zinc-100">{item.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(item.id)}
              aria-label={t('common.close')}
              className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {/* Confirmation Modal */}
      {dialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => settle(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="glass-bar animate-fade-up w-full max-w-sm rounded-3xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-lg font-bold text-white">{dialog.title}</h2>
            {dialog.body && <p className="mt-2 text-sm leading-relaxed text-zinc-400">{dialog.body}</p>}
            <div className="mt-5 flex gap-2.5">
              <button type="button" className="btn-ghost flex-1 py-2.5 text-sm" onClick={() => settle(false)}>
                {dialog.cancelLabel ?? t('common.cancel')}
              </button>
              <button
                type="button"
                className={
                  dialog.tone === 'danger'
                    ? 'btn flex-1 bg-gradient-to-r from-rose-600 to-orange-500 py-2.5 text-sm text-white shadow-[0_8px_24px_-8px_rgba(244,63,94,0.7)] hover:brightness-110'
                    : 'btn-primary flex-1 py-2.5 text-sm'
                }
                onClick={() => settle(true)}
              >
                {dialog.confirmLabel ?? t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}

export function useFeedback(): FeedbackCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useFeedback must be used inside FeedbackProvider');
  return ctx;
}
