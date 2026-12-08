import {AlertCircle, CheckCircle2, X} from 'lucide-react';
import React, {useEffect} from 'react';

export interface ToastState {
  id: number;
  kind: 'success' | 'error';
  message: string;
}

interface ToastBannerProps {
  toast: ToastState | null;
  onDismiss: () => void;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({toast, onDismiss}) => {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, 3200);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  const isSuccess = toast.kind === 'success';

  return (
    <div className="fixed bottom-20 right-4 z-50 md:bottom-6 md:right-6 tcc-panel-enter">
      <div
        className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-xl ${
          isSuccess
            ? 'border-[#4F46E5]/35 bg-white/95 text-[#0F172A] dark:border-[#A5B4FC]/25 dark:bg-[#171D2D]/95 dark:text-[#E5E7EB]'
            : 'border-[#F87171]/40 bg-white/95 text-[#991B1B] dark:border-[#F87171]/35 dark:bg-[#171D2D]/95 dark:text-[#F87171]'
        }`}
      >
        {isSuccess ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4F46E5] dark:text-[#A5B4FC]" />
        ) : (
          <AlertCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
        )}
        <span>{toast.message}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close"
          className="ml-1 rounded-md p-0.5 opacity-60 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
