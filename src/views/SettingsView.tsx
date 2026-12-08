import {
  ArrowRightLeft,
  Check,
  Code2,
  Copy,
  Database,
  Download,
  Server,
  Shield,
  Smartphone,
  Trash2,
} from 'lucide-react';
import React, {useState} from 'react';
import {ConfirmModal} from '../components/ConfirmModal';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  SegmentedTabs,
  SlideDrawer,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {
  AuditLogItem,
  AuthorizedDevice,
  DataBackupMeta,
  ExecutionLease,
  Mt5Account,
} from '../types/trading';

interface SettingsViewProps {
  lang: Lang;
  accounts: Mt5Account[];
  leases: ExecutionLease[];
  devices: AuthorizedDevice[];
  auditLogs: AuditLogItem[];
  backups: DataBackupMeta[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

type SettingsTab = 'EXECUTION' | 'AGENTS' | 'SECURITY' | 'BACKUPS';

export const SettingsView: React.FC<SettingsViewProps> = ({
  lang,
  accounts,
  leases,
  devices,
  auditLogs,
  backups,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].settings;
  const tc = translations[lang].common;

  const [tab, setTab] = useState<SettingsTab>('EXECUTION');
  const [transferringId, setTransferringId] = useState<number | null>(null);
  const [previewFile, setPreviewFile] = useState<{name: string; content: string} | null>(null);
  const [urlCopied, setUrlCopied] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [error, setError] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<AuthorizedDevice | null>(null);
  const [deleteBackupTarget, setDeleteBackupTarget] = useState<DataBackupMeta | null>(null);
  const [modalBusy, setModalBusy] = useState(false);
  const backendUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleTransfer = async (accountId: number, targetEnv: 'PC' | 'VPS') => {
    setTransferringId(accountId);
    setError('');
    try {
      await apiFetch(`/api/execution/${accountId}/transfer`, {
        method: 'POST',
        body: JSON.stringify({targetEnv}),
      });
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transfer failed';
      setError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setTransferringId(null);
    }
  };

  const handleRevokeDevice = async (id: number) => {
    setModalBusy(true);
    try {
      await apiFetch(`/api/devices/${id}/revoke`, {method: 'POST'});
      setRevokeTarget(null);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    } finally {
      setModalBusy(false);
    }
  };

  const handleViewCompanion = async (fileKey: string) => {
    const content = await apiFetch<string>(`/api/companion/${fileKey}`);
    setPreviewFile({name: fileKey, content});
  };

  const handleDownloadCompanion = async (fileKey: string) => {
    const content = await apiFetch<string>(`/api/companion/${fileKey}`);
    const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileKey;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingBackup(true);
    try {
      await apiFetch('/api/backups/create', {
        method: 'POST',
        body: JSON.stringify({label: backupLabel}),
      });
      setBackupLabel('');
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDownloadBackup = async (id: number) => {
    const raw = await apiFetch<string>(`/api/backups/${id}/download`);
    const blob = new Blob([typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tcc-backup-${id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteBackup = async (id: number) => {
    setModalBusy(true);
    try {
      await apiFetch(`/api/backups/${id}`, {method: 'DELETE'});
      setDeleteBackupTarget(null);
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    } finally {
      setModalBusy(false);
    }
  };

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Infraestructura & Control' : 'Infrastructure & Control'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              {
                value: 'EXECUTION',
                label: lang === 'es' ? 'Ejecución' : 'Execution',
                icon: <Server className="h-3.5 w-3.5" />,
              },
              {
                value: 'AGENTS',
                label: lang === 'es' ? 'Agentes MT5' : 'MT5 Agents',
                icon: <Code2 className="h-3.5 w-3.5" />,
              },
              {
                value: 'SECURITY',
                label: lang === 'es' ? 'Seguridad' : 'Security',
                icon: <Shield className="h-3.5 w-3.5" />,
                badge: devices.filter((d) => !d.isRevoked).length,
              },
              {
                value: 'BACKUPS',
                label: 'Backups',
                icon: <Database className="h-3.5 w-3.5" />,
                badge: backups.length,
              },
            ]}
          />
        }
      />

      {error && (
        <div className="rounded-xl border border-[#F87171]/40 bg-[#F87171]/10 px-4 py-3 text-xs text-[#DC2626] dark:text-[#F87171]">
          {error}
        </div>
      )}

      {/* TAB 1: Execution Manager */}
      {tab === 'EXECUTION' && (
        <section className="tcc-panel rounded-2xl overflow-hidden">
          <div className="px-5 pt-4 pb-3">
            <SectionHeader
              icon={<Server className="h-4 w-4" />}
              title={t.execTitle}
              subtitle={t.execDesc}
            />
          </div>

          {accounts.length === 0 ? (
            <EmptyState icon={<Server className="h-5 w-5" />} title={t.noAccounts} />
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-y border-slate-200/80 bg-slate-50/70 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:bg-[#101421]/60 dark:text-[#9CA3AF]">
                      <th className="py-2.5 pl-5 pr-3">{t.colAccount}</th>
                      <th className="py-2.5 px-3">{t.colActiveExec}</th>
                      <th className="py-2.5 px-3">{t.colFencing}</th>
                      <th className="py-2.5 px-3">{t.colStatus}</th>
                      <th className="py-2.5 pl-3 pr-5 text-right">{t.colTransfer}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {accounts.map((acc) => {
                      const lease = leases.find((l) => l.accountId === acc.id);
                      const currentEnv = lease?.activeEnv ?? acc.executionEnv;
                      const targetEnv = currentEnv === 'PC' ? 'VPS' : 'PC';
                      return (
                        <tr
                          key={acc.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-[#202A40]/35 transition-colors"
                        >
                          <td className="py-3 pl-5 pr-3 font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                            {acc.customName}{' '}
                            <span className="text-[#64748B] dark:text-[#9CA3AF]">({acc.broker})</span>
                          </td>
                          <td className="py-3 px-3">
                            <StatusIndicator tone="accent" label={currentEnv} />
                          </td>
                          <td className="py-3 px-3 font-mono text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                            #{lease?.fencingToken ?? 1} · {lease?.executorId ?? t.pending}
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                            PC: {lease?.pcStatus ?? 'OFFLINE'} · VPS: {lease?.vpsStatus ?? 'OFFLINE'}
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right">
                            <button
                              type="button"
                              disabled={transferringId === acc.id}
                              onClick={() => handleTransfer(acc.id, targetEnv)}
                              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs disabled:opacity-50 whitespace-nowrap"
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                              {t.transferTo} {targetEnv}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06] md:hidden">
                {accounts.map((acc) => {
                  const lease = leases.find((l) => l.accountId === acc.id);
                  const currentEnv = lease?.activeEnv ?? acc.executionEnv;
                  const targetEnv = currentEnv === 'PC' ? 'VPS' : 'PC';
                  return (
                    <div key={acc.id} className="px-5 py-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                          {acc.customName}
                        </span>
                        <StatusIndicator tone="accent" label={currentEnv} />
                      </div>
                      <div className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        #{lease?.fencingToken ?? 1} · PC {lease?.pcStatus ?? 'OFFLINE'} / VPS{' '}
                        {lease?.vpsStatus ?? 'OFFLINE'}
                      </div>
                      <button
                        type="button"
                        disabled={transferringId === acc.id}
                        onClick={() => handleTransfer(acc.id, targetEnv)}
                        className="tcc-btn-secondary inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs disabled:opacity-50"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                        {t.transferTo} {targetEnv}
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* TAB 2: Companion Packages & Backend URL */}
      {tab === 'AGENTS' && (
        <section className="tcc-panel rounded-2xl p-5 space-y-4">
          <SectionHeader
            icon={<Code2 className="h-4 w-4" />}
            title={t.companionTitle}
            subtitle={t.eaUpdatedNote}
          />

          {/* Backend URL Endpoint Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 dark:border-white/[0.07] dark:bg-[#101421]/80">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-[0.11em] text-[#64748B] dark:text-[#9CA3AF]">
                {t.backendUrlLabel}
              </div>
              <code className="mt-1 block truncate font-mono text-xs text-[#4F46E5] dark:text-[#A5B4FC]">
                {backendUrl}
              </code>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(backendUrl);
                setUrlCopied(true);
                window.setTimeout(() => setUrlCopied(false), 2000);
              }}
              className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
            >
              {urlCopied ? (
                <Check className="h-3.5 w-3.5 text-[#059669] dark:text-[#34D399]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {urlCopied ? t.copiedUrl : t.copyUrl}
            </button>
          </div>

          {typeof window !== 'undefined' && window.location.hostname.includes('ais-dev-') && (
            <div className="rounded-xl border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-4 py-3 text-xs text-[#B45309] dark:text-[#FBBF24]">
              {t.aisDevProxyWarning}
            </div>
          )}

          {/* Hairline Companion Modules List */}
          <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
            {t.companions.map((f) => (
              <div
                key={f.key}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                      {f.label}
                    </span>
                    <code className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {f.key}
                    </code>
                  </div>
                  <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#9CA3AF]">{f.desc}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleViewCompanion(f.key)}
                    className="tcc-btn-secondary rounded-xl px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    {t.inspect}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCompanion(f.key)}
                    className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t.download}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 3: Authorized Devices & Audit Log */}
      {tab === 'SECURITY' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="tcc-panel rounded-2xl p-5 lg:col-span-5">
            <SectionHeader icon={<Smartphone className="h-4 w-4" />} title={t.devicesTitle} />
            <div className="mt-2 divide-y divide-slate-200/70 dark:divide-white/[0.06]">
              {devices.length === 0 ? (
                <EmptyState icon={<Smartphone className="h-5 w-5" />} title={t.noDevices} />
              ) : (
                devices.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-[#0F172A] dark:text-[#E5E7EB] truncate">
                        {d.deviceName}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                        {d.platform} · {t.lastSeen} {new Date(d.lastSeenAt).toLocaleString()}
                      </div>
                    </div>
                    {d.isRevoked ? (
                      <StatusIndicator tone="negative" label={t.revoked} />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setRevokeTarget(d)}
                        className="rounded-xl border border-[#F87171]/40 px-2.5 py-1 text-xs font-medium text-[#DC2626] hover:bg-[#F87171]/15 dark:text-[#F87171] transition-colors shrink-0"
                      >
                        {t.revoke}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="tcc-panel rounded-2xl p-5 lg:col-span-7">
            <SectionHeader
              icon={<Shield className="h-4 w-4" />}
              title={t.auditTitle}
              right={
                <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                  {auditLogs.length}
                </span>
              }
            />
            <div className="mt-2 max-h-[480px] divide-y divide-slate-200/70 overflow-y-auto pr-1 dark:divide-white/[0.06]">
              {auditLogs.length === 0 ? (
                <EmptyState icon={<Shield className="h-5 w-5" />} title={t.noAudit} />
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                        {log.action}
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#9CA3AF]">
                      {log.actorEmail} · {log.deviceLabel} · {log.resourceType} #{log.resourceId}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: PostgreSQL Backups */}
      {tab === 'BACKUPS' && (
        <section className="tcc-panel rounded-2xl p-5 space-y-4">
          <SectionHeader
            icon={<Database className="h-4 w-4" />}
            title={t.backupsTitle}
            subtitle={t.backupsDesc}
            right={
              <form onSubmit={handleCreateBackup} className="flex flex-wrap items-center gap-2">
                <input
                  value={backupLabel}
                  onChange={(e) => setBackupLabel(e.target.value)}
                  placeholder={t.backupLabelPh}
                  className="tcc-input !w-52"
                />
                <button
                  type="submit"
                  disabled={creatingBackup}
                  className="tcc-btn-gradient rounded-xl px-3.5 py-2 text-xs disabled:opacity-50 whitespace-nowrap"
                >
                  {t.createBackup}
                </button>
              </form>
            }
          />

          <div className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
            {backups.length === 0 ? (
              <EmptyState icon={<Database className="h-5 w-5" />} title={t.noBackups} />
            ) : (
              backups.map((b) => {
                let summaryObj: Record<string, number> = {};
                try {
                  summaryObj = JSON.parse(b.summaryJson) as Record<string, number>;
                } catch {
                  summaryObj = {};
                }
                return (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                        {b.label}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {new Date(b.createdAt).toLocaleString()} · {summaryObj.accounts ?? 0} accs ·{' '}
                        {summaryObj.trades ?? 0} trades · {summaryObj.strategies ?? 0} strategies
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadBackup(b.id)}
                        className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                        {t.downloadBackup}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteBackupTarget(b)}
                        aria-label="Delete backup"
                        className="rounded-lg p-1.5 text-[#64748B] hover:bg-red-50 hover:text-[#DC2626] dark:text-[#9CA3AF] dark:hover:bg-red-500/10 dark:hover:text-[#F87171] transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {/* Companion Source Inspector Drawer */}
      <SlideDrawer
        open={previewFile !== null}
        onClose={() => setPreviewFile(null)}
        title={previewFile?.name ?? ''}
        subtitle={
          lang === 'es' ? 'Vista previa del código fuente' : 'Companion source preview'
        }
        widthClass="max-w-3xl"
      >
        {previewFile && (
          <div className="space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => handleDownloadCompanion(previewFile.name)}
                className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                {t.download}
              </button>
            </div>
            <pre className="overflow-auto rounded-xl border border-slate-200/80 bg-slate-50 p-4 font-mono text-[11px] leading-relaxed text-[#0F172A] dark:border-white/[0.08] dark:bg-[#090B12] dark:text-[#E5E7EB]">
              {previewFile.content}
            </pre>
          </div>
        )}
      </SlideDrawer>

      <ConfirmModal
        open={revokeTarget !== null}
        title={tc.confirmRevokeTitle}
        description={
          revokeTarget
            ? `${revokeTarget.deviceName} (${revokeTarget.platform}) — ${tc.confirmRevokeDesc}`
            : tc.confirmRevokeDesc
        }
        confirmLabel={tc.confirmRevokeAction}
        cancelLabel={tc.confirmCancel}
        tone="warning"
        busy={modalBusy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={async () => {
          if (revokeTarget) await handleRevokeDevice(revokeTarget.id);
        }}
      />

      <ConfirmModal
        open={deleteBackupTarget !== null}
        title={tc.confirmDeleteBackupTitle}
        description={
          deleteBackupTarget
            ? `${deleteBackupTarget.label} — ${tc.confirmDeleteBackupDesc}`
            : tc.confirmDeleteBackupDesc
        }
        confirmLabel={tc.confirmDelete}
        cancelLabel={tc.confirmCancel}
        tone="danger"
        busy={modalBusy}
        onCancel={() => setDeleteBackupTarget(null)}
        onConfirm={async () => {
          if (deleteBackupTarget) await handleDeleteBackup(deleteBackupTarget.id);
        }}
      />
    </div>
  );
};
