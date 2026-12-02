import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return (
      <span className="text-xs font-medium text-emerald-400">
        Installed as Phone App
      </span>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
        {isIOS ? 'Install on iPhone / iPad' : 'Install on Phone'}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-title"
            className="w-full max-w-md rounded-xl bg-[#111827] border border-slate-800 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h2 id="pwa-install-title" className="text-base font-bold text-white">
                Save &amp; Install on Your Phone
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close instructions"
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-slate-300 leading-relaxed">
              {isIOS ? (
                <ol className="list-decimal list-inside space-y-2">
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
                <ol className="list-decimal list-inside space-y-2">
                  <li>
                    Open this app in <strong>Chrome</strong> or <strong>Edge</strong>.
                  </li>
                  <li>
                    Tap the browser menu and select <strong>Install App</strong> or{' '}
                    <strong>Add to Home screen</strong>.
                  </li>
                </ol>
              )}
              <p className="text-xs text-slate-400 pt-2 border-t border-slate-800">
                All athletes, divisions, brackets, and scores are stored in IndexedDB directly on your device so your changes remain saved even offline.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
}
