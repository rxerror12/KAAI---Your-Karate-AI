import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const isLocalFile =
    typeof window !== 'undefined' && window.location.protocol === 'file:';

  if (isOnline || isLocalFile) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-[10px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#C28A35]/45 px-3.5 py-2 text-xs font-medium text-[#27251F] dark:text-[#F5F2EB] shadow-[0_8px_24px_rgba(39,37,31,0.12)] no-print"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#C28A35] dark:text-[#E5AC4E] shrink-0" aria-hidden="true" />
      <span>Offline Mode · Changes are saved on this device</span>
    </div>
  );
}
