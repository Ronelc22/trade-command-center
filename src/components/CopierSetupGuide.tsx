import {CheckCircle2, ChevronDown, ChevronRight, Circle} from 'lucide-react';
import React, {useState} from 'react';
import {Lang, translations} from '../i18n/translations';
import {
  CopierGlobalState,
  CopierRoute,
  Mt5Account,
  NavSection,
  SymbolMapping,
} from '../types/trading';

interface CopierSetupGuideProps {
  lang: Lang;
  accounts: Mt5Account[];
  routes: CopierRoute[];
  symbolMappings: SymbolMapping[];
  copierGlobal: CopierGlobalState;
  onNavigate: (section: NavSection) => void;
  defaultOpen?: boolean;
}

export const CopierSetupGuide: React.FC<CopierSetupGuideProps> = ({
  lang,
  accounts,
  routes,
  symbolMappings,
  copierGlobal,
  onNavigate,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const t = translations[lang].setupGuide;

  const hasTwoAccounts = accounts.length >= 2;
  const hasConnected = accounts.some((a) => a.connectionStatus === 'CONNECTED');
  const hasMappings = symbolMappings.length > 0;
  const hasRoute = routes.length > 0;
  const copierRunning = !copierGlobal.isPaused && !copierGlobal.emergencyStopped && hasRoute;

  const statuses = [
    hasTwoAccounts,
    accounts.length > 0,
    hasConnected,
    hasMappings,
    accounts.length > 0,
    copierRunning,
  ];

  const targetSections: NavSection[] = [
    'accounts',
    'settings',
    'positions',
    'copier',
    'risk',
    'copier',
  ];

  const doneCount = statuses.filter(Boolean).length;
  const progressPct = Math.round((doneCount / 6) * 100);

  return (
    <div className="tcc-panel overflow-hidden rounded-2xl">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-50/70 dark:hover:bg-[#202A40]/40 transition-colors"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-slate-50 font-mono text-xs font-semibold text-[#4F46E5] dark:border-white/[0.08] dark:bg-[#202A40] dark:text-[#A5B4FC] tabular-nums">
            {doneCount}/6
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB] truncate">
              {t.title}
            </h2>
            <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#9CA3AF] truncate">
              {t.subtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-[#202A40] sm:block">
            <div
              style={{width: `${progressPct}%`}}
              className="h-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] transition-all duration-300"
            />
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-[#4F46E5] dark:text-[#A5B4FC] whitespace-nowrap">
            {open ? t.hide : t.show}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </span>
        </div>
      </button>

      {open && (
        <div className="divide-y divide-slate-200/75 border-t border-slate-200/75 dark:divide-white/[0.06] dark:border-white/[0.07]">
          {t.steps.map((step, idx) => {
            const done = statuses[idx];
            return (
              <button
                key={step.title}
                type="button"
                onClick={() => onNavigate(targetSections[idx])}
                className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left hover:bg-slate-50/80 dark:hover:bg-[#202A40]/45 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {done ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#34D399]" />
                  ) : (
                    <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[#64748B]/45 dark:text-[#9CA3AF]/40" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                      {step.title}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
                      {step.desc}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-mono text-[11px] font-medium ${
                      done
                        ? 'text-[#059669] dark:text-[#34D399]'
                        : 'text-[#64748B] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {done ? t.completed : t.pending}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-[#64748B]/60 dark:text-[#9CA3AF]/50" />
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
