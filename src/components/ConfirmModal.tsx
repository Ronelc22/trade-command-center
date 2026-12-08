import {AlertTriangle, X} from 'lucide-react';
import React, {useEffect} from 'react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmCls =
    tone === 'danger'
      ? 'bg-[#DC2626] hover:bg-[#B91C1C] dark:bg-[#F87171] dark:text-[#090B12] dark:hover:bg-[#FCA5A5] text-white'
      : tone === 'warning'
        ? 'bg-[#D97706] hover:bg-[#B45309] dark:bg-[#FBBF24] dark:text-[#090B12] dark:hover:bg-[#FCD34D] text-white'
        : 'tcc-btn-gradient text-white';

  const iconCls =
    tone === 'danger'
      ? 'text-[#DC2626] dark:text-[#F87171] bg-[#DC2626]/10 dark:bg-[#F87171]/15 border-[#DC2626]/20 dark:border-[#F87171]/25'
      : tone === 'warning'
        ? 'text-[#D97706] dark:text-[#FBBF24] bg-[#D97706]/10 dark:bg-[#FBBF24]/15 border-[#D97706]/20 dark:border-[#FBBF24]/25'
        : 'text-[#4F46E5] dark:text-[#A5B4FC] bg-[#4F46E5]/12 dark:bg-[#4F46E5]/20 border-[#4F46E5]/25';

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <div className="tcc-panel w-full max-w-md overflow-hidden rounded-2xl shadow-2xl tcc-panel-enter">
        <div className="flex items-start justify-between gap-3 p-5">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${iconCls}`}
            >
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                {title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label={cancelLabel}
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100 dark:text-[#9CA3AF] dark:hover:bg-[#202A40]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/70 px-5 py-3.5 dark:border-white/[0.07] dark:bg-[#101421]/70">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="tcc-btn-secondary rounded-lg px-3.5 py-1.5 text-xs disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${confirmCls}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
