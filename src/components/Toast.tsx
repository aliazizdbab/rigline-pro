import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const VARIANT_STYLES: Record<
  ToastVariant,
  {
    container: string;
    icon: React.ReactNode;
  }
> = {
  success: {
    container:
      'bg-emerald-50 border-emerald-300 text-emerald-950 dark:bg-emerald-950/95 dark:border-emerald-500/40 dark:text-emerald-100',
    icon: <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />,
  },
  error: {
    container:
      'bg-red-50 border-red-300 text-red-950 dark:bg-red-950/95 dark:border-red-500/40 dark:text-red-100',
    icon: <XCircle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />,
  },
  warning: {
    container:
      'bg-amber-50 border-amber-300 text-amber-950 dark:bg-amber-950/95 dark:border-amber-500/40 dark:text-amber-100',
    icon: <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />,
  },
  info: {
    container:
      'bg-sky-50 border-sky-300 text-sky-950 dark:bg-slate-900/95 dark:border-sky-500/40 dark:text-sky-100',
    icon: <Info className="h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400" />,
  },
};

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-20 end-4 z-[80] flex w-full max-w-sm flex-col gap-2.5 px-4 sm:bottom-5 sm:px-0"
    >
      {toasts.map((toast) => {
        const style = VARIANT_STYLES[toast.variant];
        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 shadow-xl backdrop-blur-md transition-all ${style.container}`}
          >
            <span className="mt-0.5">{style.icon}</span>
            <p className="flex-1 text-sm font-medium leading-snug">{toast.message}</p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Close notification"
              className="rounded-lg p-1 opacity-70 transition hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
