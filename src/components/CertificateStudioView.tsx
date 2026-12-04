import { useState } from 'react';
import { Award, Download } from 'lucide-react';
import type { TournamentState } from '../types';
import { CertificateStudioPanel } from './CertificateStudioPanel';
import {
  downloadCertificatesPdf,
  loadCertificateSettings,
  saveCertificateSettings,
  type CertificateSettings,
} from '../utils/pdfPassesAndCerts';

interface CertificateStudioViewProps {
  state: TournamentState;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function CertificateStudioView({ state, onNotify }: CertificateStudioViewProps) {
  const [certSettings, setCertSettings] = useState<CertificateSettings>(() =>
    loadCertificateSettings(),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white font-display">
            Certificate Studio
          </h1>
          <p className="text-sm text-secondary-silver mt-1">
            Design championship certificate templates for 1st, 2nd, and 3rd place winners with custom signatory boxes and themes.
          </p>
        </div>
      </div>

      <CertificateStudioPanel
        settings={certSettings}
        onChange={(next) => {
          setCertSettings(next);
          saveCertificateSettings(next);
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
