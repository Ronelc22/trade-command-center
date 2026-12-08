import {X} from 'lucide-react';
import React, {useEffect} from 'react';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  eyebrow,
  actions,
}) => (
  <header className="flex flex-col gap-3 border-b border-slate-200/80 pb-4 dark:border-white/[0.07] sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0">
      {eyebrow && (
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#4F46E5] dark:text-[#A5B4FC]">
          {eyebrow}
        </div>
      )}
      <h1 className="font-display text-xl font-semibold tracking-tight text-[#0F172A] dark:text-[#E5E7EB]">
        {title}
      </h1>
      {subtitle && (
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
          {subtitle}
        </p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
    )}
  </header>
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
}

interface SegmentedTabsProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  size?: 'sm' | 'md';
}

export function SegmentedTabs<T extends string>({
  value,
  onChange,
  options,
  size = 'sm',
}: SegmentedTabsProps<T>) {
  return (
    <div className="inline-flex items-center rounded-xl border border-slate-200/90 bg-slate-100/80 p-0.5 dark:border-white/[0.08] dark:bg-[#101421]">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 rounded-[10px] font-medium whitespace-nowrap shrink-0 transition-all ${
              size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
            } ${
              active
                ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-sm'
                : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:text-[#E5E7EB]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge !== undefined && (
              <span
                className={`ml-0.5 font-mono text-[10px] tabular-nums ${
                  active ? 'text-white/85' : 'text-[#64748B] dark:text-[#9CA3AF]'
                }`}
              >
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

interface SlideDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  children: React.ReactNode;
}

export const SlideDrawer: React.FC<SlideDrawerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-lg',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`tcc-drawer-enter flex h-full w-full ${widthClass} flex-col border-l border-slate-200/80 bg-white shadow-2xl dark:border-white/[0.08] dark:bg-[#101421]`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 px-6 py-4 dark:border-white/[0.07]">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#9CA3AF]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] dark:text-[#9CA3AF] dark:hover:bg-[#202A40] dark:hover:text-[#E5E7EB] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
};

interface StatusIndicatorProps {
  tone: 'positive' | 'negative' | 'warning' | 'accent' | 'neutral';
  label: string;
}

export const StatusIndicator: React.FC<StatusIndicatorProps> = ({tone, label}) => {
  const dotCls =
    tone === 'positive'
      ? 'bg-[#34D399]'
      : tone === 'negative'
        ? 'bg-[#F87171]'
        : tone === 'warning'
          ? 'bg-[#FBBF24]'
          : tone === 'accent'
            ? 'bg-[#A5B4FC]'
            : 'bg-[#9CA3AF]';

  const textCls =
    tone === 'positive'
      ? 'text-[#059669] dark:text-[#34D399]'
      : tone === 'negative'
        ? 'text-[#DC2626] dark:text-[#F87171]'
        : tone === 'warning'
          ? 'text-[#D97706] dark:text-[#FBBF24]'
          : tone === 'accent'
            ? 'text-[#4F46E5] dark:text-[#A5B4FC]'
            : 'text-[#64748B] dark:text-[#9CA3AF]';

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${textCls}`}>
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotCls}`} />
      <span>{label}</span>
    </span>
  );
};

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  right?: React.ReactNode;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  subtitle,
  icon,
  right,
}) => (
  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/75 pb-3 dark:border-white/[0.07]">
    <div className="flex items-center gap-2 min-w-0">
      {icon && <span className="text-[#4F46E5] dark:text-[#A5B4FC] shrink-0">{icon}</span>}
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#E5E7EB] truncate">
          {title}
        </h2>
        {subtitle && (
          <p className="text-[11px] text-[#64748B] dark:text-[#9CA3AF] truncate">{subtitle}</p>
        )}
      </div>
    </div>
    {right && <div className="flex items-center gap-2 shrink-0">{right}</div>}
  </div>
);

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
}) => (
  <div className="flex flex-col items-center justify-center py-10 px-4 text-center">
    {icon && (
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/80 bg-slate-50 text-[#4F46E5] dark:border-white/[0.08] dark:bg-[#202A40]/60 dark:text-[#A5B4FC]">
        {icon}
      </div>
    )}
    <p className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">{title}</p>
    {description && (
      <p className="mt-1 max-w-sm text-xs text-[#64748B] dark:text-[#9CA3AF]">{description}</p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
