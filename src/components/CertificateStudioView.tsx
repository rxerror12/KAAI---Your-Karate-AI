import { useMemo, useState } from 'react';
import { Award, Download, UserCheck } from 'lucide-react';
import type { StaffRole, TournamentState } from '../types';
import { CertificateStudioPanel } from './CertificateStudioPanel';
import {
  downloadCertificatesPdf,
  loadCertificateSettings,
  resolveStaffProfile,
  saveCertificateSettings,
  type CertificateRecipient,
  type CertificateSettings,
} from '../utils/pdfPassesAndCerts';
import { getStaffPassCode } from '../utils/staffStorage';

interface CertificateStudioViewProps {
  state: TournamentState;
  onOpenStaffImport?: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function CertificateStudioView({
  state,
  onOpenStaffImport,
  onNotify,
}: CertificateStudioViewProps) {
  const [certSettings, setCertSettings] = useState<CertificateSettings>(() =>
    loadCertificateSettings(),
  );
  const [staffTab, setStaffTab] = useState<StaffRole>('referee');

  const allStaff = state.staff ?? [];
  const refereeList = useMemo(
    () => allStaff.filter((s) => s.role === 'referee'),
    [allStaff],
  );
  const volunteerList = useMemo(
    () => allStaff.filter((s) => s.role === 'volunteer'),
    [allStaff],
  );

  const activeStaff = staffTab === 'referee' ? refereeList : volunteerList;

  const recipients = useMemo<CertificateRecipient[]>(() => {
    const profile = resolveStaffProfile(certSettings, staffTab);
    const defaultRoleLabel = staffTab === 'referee' ? 'Official Referee' : 'Tournament Volunteer';
    return activeStaff.map((member) => ({
      athleteName: member.name,
      dojo: member.dojo || certSettings.organizer || 'KAAI Organizing Committee',
      divisionName: member.designation || profile.serviceHighlight || defaultRoleLabel,
      discipline: 'kata',
      placeKey: 'gold',
      placeLabel: profile.ribbonTitle || defaultRoleLabel,
      recipientType: staffTab,
      serialNumber: getStaffPassCode(member),
    }));
  }, [activeStaff, staffTab, certSettings]);

  function handleExportAllStaff() {
    if (recipients.length === 0) {
      onNotify(`No ${staffTab}s imported yet.`, 'info');
      return;
    }
    downloadCertificatesPdf(recipients, certSettings, `all-${staffTab}s`);
    onNotify(`Downloaded ${recipients.length} ${staffTab} appreciation certificate(s).`, 'success');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB] font-display">
            Certificate Studio
          </h1>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1">
            Design championship award certificates for medal winners and recognition certificates for referees and volunteers with custom signatory boxes and themes.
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

      {/* IMPORTED REFEREES & VOLUNTEERS READY TO EXPORT */}
      <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2">
              <Award className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
              Imported Referees &amp; Volunteers Certificates
            </h2>
            <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-0.5">
              Synced automatically from Operations → Referees &amp; Volunteers using your active appreciation template above.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
              <button
                type="button"
                onClick={() => setStaffTab('referee')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors ${
                  staffTab === 'referee'
                    ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                    : 'text-[#716D65] dark:text-[#9CA3AF]'
                }`}
              >
                Referees ({refereeList.length})
              </button>
              <button
                type="button"
                onClick={() => setStaffTab('volunteer')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors ${
                  staffTab === 'volunteer'
                    ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                    : 'text-[#716D65] dark:text-[#9CA3AF]'
                }`}
              >
                Volunteers ({volunteerList.length})
              </button>
            </div>

            <button
              type="button"
              disabled={recipients.length === 0}
              onClick={handleExportAllStaff}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] text-xs font-bold disabled:opacity-40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download All ({recipients.length})
            </button>
          </div>
        </div>

        {recipients.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <div className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
              No {staffTab}s imported yet. Import via Excel/CSV under Operations → Referees &amp; Volunteers to batch-export appreciation certificates here.
            </div>
            {onOpenStaffImport && (
              <button
                type="button"
                onClick={onOpenStaffImport}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[9px] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1C1F26]"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Open Referees &amp; Volunteers
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#0C0D10] border-b border-[#E8E2D8] dark:border-[#262A33]">
                  <th className="py-2.5 px-4">ID / Serial</th>
                  <th className="py-2.5 px-3">Recipient</th>
                  <th className="py-2.5 px-3">Role / Service</th>
                  <th className="py-2.5 px-3">Affiliation</th>
                  <th className="py-2.5 px-4 text-right">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                {recipients.map((rec) => (
                  <tr
                    key={`${rec.serialNumber}-${rec.athleteName}`}
                    className="h-11 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/60"
                  >
                    <td className="py-2 px-4 text-[11px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                      {rec.serialNumber}
                    </td>
                    <td className="py-2 px-3 font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                      {rec.athleteName}
                    </td>
                    <td className="py-2 px-3 text-xs text-[#27251F] dark:text-[#E5E7EB]">
                      {rec.divisionName}
                    </td>
                    <td className="py-2 px-3 text-xs text-[#716D65] dark:text-[#9CA3AF]">
                      {rec.dojo}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          downloadCertificatesPdf([rec], certSettings, rec.athleteName);
                          onNotify(`Downloaded certificate for ${rec.athleteName}.`, 'success');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933]"
                      >
                        <Download className="w-3 h-3" />
                        Download
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
