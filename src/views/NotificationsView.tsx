import {Bell, CheckCheck, SlidersHorizontal} from 'lucide-react';
import React, {useState} from 'react';
import {
  EmptyState,
  PageHeader,
  SectionHeader,
  StatusIndicator,
} from '../components/ui/WorkspacePrimitives';
import {Lang, translations} from '../i18n/translations';
import {apiFetch} from '../lib/api';
import {NotificationItem, NotificationPreference} from '../types/trading';

interface NotificationsViewProps {
  lang: Lang;
  notifications: NotificationItem[];
  preferences: NotificationPreference[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, kind?: 'success' | 'error') => void;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  lang,
  notifications,
  preferences,
  onRefresh,
  onNotify,
}) => {
  const t = translations[lang].notifications;
  const tc = translations[lang].common;

  const [pushStatus, setPushStatus] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read', {method: 'POST', body: JSON.stringify({})});
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const handleTogglePref = async (
    pref: NotificationPreference,
    field: 'inAppEnabled' | 'pushEnabled' | 'emailEnabled',
  ) => {
    try {
      await apiFetch('/api/notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          id: pref.id,
          inAppEnabled: field === 'inAppEnabled' ? !pref.inAppEnabled : pref.inAppEnabled,
          pushEnabled: field === 'pushEnabled' ? !pref.pushEnabled : pref.pushEnabled,
          emailEnabled: field === 'emailEnabled' ? !pref.emailEnabled : pref.emailEnabled,
        }),
      });
      await onRefresh();
      onNotify?.(tc.savedToast);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : tc.errorToast, 'error');
    }
  };

  const requestPushPermission = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setPushStatus(perm);
  };

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="space-y-5 tcc-panel-enter">
      <PageHeader
        eyebrow={lang === 'es' ? 'Telemetría de Eventos' : 'Event Telemetry'}
        title={t.title}
        subtitle={t.subtitle}
        actions={
          <>
            {pushStatus !== 'granted' && pushStatus !== 'unsupported' && (
              <button
                type="button"
                onClick={requestPushPermission}
                className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs whitespace-nowrap shrink-0"
              >
                <Bell className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
                {t.enablePush}
              </button>
            )}
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="tcc-btn-gradient inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs whitespace-nowrap shrink-0"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {t.markAllRead}
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Alert Feed */}
        <section className="tcc-panel rounded-2xl p-5 lg:col-span-7">
          <SectionHeader
            icon={<Bell className="h-4 w-4" />}
            title={`${t.feedTitle} (${notifications.length})`}
            right={
              unreadCount > 0 ? (
                <StatusIndicator
                  tone="accent"
                  label={`${unreadCount} ${lang === 'es' ? 'sin leer' : 'unread'}`}
                />
              ) : undefined
            }
          />

          {notifications.length === 0 ? (
            <EmptyState icon={<Bell className="h-5 w-5" />} title={t.empty} />
          ) : (
            <div className="mt-2 divide-y divide-slate-200/70 dark:divide-white/[0.06]">
              {notifications.map((n) => {
                const tone =
                  n.severity === 'CRITICAL'
                    ? 'negative'
                    : n.severity === 'WARNING'
                      ? 'warning'
                      : 'accent';
                return (
                  <div
                    key={n.id}
                    className={`py-3.5 transition-opacity ${n.isRead ? 'opacity-60' : ''}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[11px]">
                        <StatusIndicator tone={tone} label={n.severity} />
                        <span className="font-mono text-[#64748B] dark:text-[#9CA3AF]">
                          · {n.category} · {n.channels}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[#64748B] dark:text-[#9CA3AF] tabular-nums">
                        {new Date(n.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                      {n.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#9CA3AF] leading-relaxed">
                      {n.message}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Channel Preferences Matrix */}
        <section className="tcc-panel rounded-2xl p-5 lg:col-span-5 h-fit">
          <SectionHeader
            icon={<SlidersHorizontal className="h-4 w-4" />}
            title={t.prefsTitle}
            subtitle={
              lang === 'es'
                ? 'Control granular de entrega por evento.'
                : 'Granular delivery routing by event.'
            }
          />

          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/80 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#64748B] dark:border-white/[0.07] dark:text-[#9CA3AF]">
                  <th className="py-2 pr-3">{t.colEvent}</th>
                  <th className="py-2 px-2 text-center">{t.colInApp}</th>
                  <th className="py-2 px-2 text-center">{t.colPush}</th>
                  <th className="py-2 pl-2 text-center">{t.colEmail}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                {preferences.map((pref) => (
                  <tr
                    key={pref.id}
                    className="hover:bg-slate-50/70 dark:hover:bg-[#202A40]/35 transition-colors"
                  >
                    <td className="py-2.5 pr-3 font-mono text-[11px] font-medium text-[#0F172A] dark:text-[#E5E7EB]">
                      {pref.alertType}
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={pref.inAppEnabled}
                        onChange={() => handleTogglePref(pref, 'inAppEnabled')}
                        className="accent-[#4F46E5]"
                      />
                    </td>
                    <td className="py-2.5 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={pref.pushEnabled}
                        onChange={() => handleTogglePref(pref, 'pushEnabled')}
                        className="accent-[#4F46E5]"
                      />
                    </td>
                    <td className="py-2.5 pl-2 text-center">
                      <input
                        type="checkbox"
                        checked={pref.emailEnabled}
                        onChange={() => handleTogglePref(pref, 'emailEnabled')}
                        className="accent-[#4F46E5]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
};
