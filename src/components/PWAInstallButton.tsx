import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return (
      <span className="text-xs font-semibold text-[#32835C] dark:text-[#4BC489]">
        Installed as Phone App
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        Install App on Device
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-white dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
      >
        <Smartphone className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
        {isIOS ? 'Install on iPhone / iPad' : 'Install on Phone'}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-title"
            className="w-full max-w-md rounded-[18px] bg-white dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_20px_50px_rgba(39,37,31,0.14)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.85)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
              <h2 id="pwa-install-title" className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Save &amp; Install on Your Phone
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close instructions"
                className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-[8px] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-[#716D65] dark:text-[#A8A298] leading-relaxed">
              {isIOS ? (
                <ol className="list-decimal list-inside space-y-2 text-[#27251F] dark:text-[#F5F2EB]">
                  <li>
                    Open this app in <strong>Safari</strong> on your iPhone or iPad.
                  </li>
                  <li>
                    Tap the <strong>Share</strong> button in the Safari toolbar.
                  </li>
                  <li>
                    Scroll down and tap <strong>Add to Home Screen</strong>.
                  </li>
                </ol>
              ) : (
                <ol className="list-decimal list-inside space-y-2 text-[#27251F] dark:text-[#F5F2EB]">
                  <li>
                    Open this app in <strong>Chrome</strong> or <strong>Edge</strong>.
                  </li>
                  <li>
                    Tap the browser menu and select <strong>Install App</strong> or{' '}
                    <strong>Add to Home screen</strong>.
                  </li>
                </ol>
              )}
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
                All athletes, divisions, brackets, and scores are stored in IndexedDB directly on your device so your changes remain saved even offline.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
}
