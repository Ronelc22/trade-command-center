import {Download, X} from 'lucide-react';
import React, {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {Lang, translations} from '../i18n/translations';

interface PWAInstallButtonProps {
  lang?: Lang;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({lang = 'es'}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const t = translations[lang].header;

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
        <span className="hidden sm:inline">{t.installApp}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className="tcc-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 text-[#4F46E5] dark:text-[#A5B4FC]" />
          <span className="hidden sm:inline">{t.installIos}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
            <div className="tcc-panel w-full max-w-sm rounded-2xl p-6 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#E5E7EB]">
                  {lang === 'es' ? 'Instalar en iPhone / iPad' : 'Install on iPhone / iPad'}
                </h3>
                <button
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100 dark:text-[#9CA3AF] dark:hover:bg-[#202A40]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[#64748B] dark:text-[#9CA3AF]">
                {lang === 'es' ? (
                  <>
                    1. Pulsa el botón <strong>Compartir</strong> en la barra inferior de Safari.
                    <br />
                    2. Selecciona <strong>Añadir a pantalla de inicio</strong>.
                  </>
                ) : (
                  <>
                    1. Tap the <strong>Share</strong> button in Safari.
                    <br />
                    2. Tap <strong>Add to Home Screen</strong>.
                  </>
                )}
              </p>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="tcc-btn-gradient mt-5 w-full rounded-lg py-2 text-xs"
              >
                {lang === 'es' ? 'Entendido' : 'Got it'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
