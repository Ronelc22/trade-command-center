import {WifiOff} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {Lang, translations} from '../i18n/translations';

interface OfflineIndicatorProps {
  lang?: Lang;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({lang = 'es'}) => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border border-[#FBBF24]/45 bg-[#FFFBEB]/95 px-3.5 py-2 text-xs font-medium text-[#92400E] shadow-lg backdrop-blur-xl dark:bg-[#171D2D]/95 dark:text-[#FBBF24] md:bottom-4">
      <WifiOff className="h-3.5 w-3.5 text-[#D97706] dark:text-[#FBBF24]" />
      {translations[lang].offline}
    </div>
  );
};
