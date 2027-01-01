import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  Copy,
  Printer,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { parseCertificateVerificationFromUrl } from '../utils/certVerification';
import { KaaiEmblem } from './KaaiLogo';

export function CertificateVerifyPage() {
  const result = useMemo(() => parseCertificateVerificationFromUrl(), []);
  const [copied, setCopied] = useState(false);

  const p = result.payload;
  const isStaff = p?.t === 'referee' || p?.t === 'volunteer';

  const medalBadgeClasses =
    p?.p === 'gold'
      ? 'bg-[#D4AF37]/15 border-[#D4AF37]/50 text-[#8A692B] dark:text-[#F5D77F]'
      : p?.p === 'silver'
        ? 'bg-[#94A3B8]/15 border-[#94A3B8]/50 text-[#475569] dark:text-[#CBD5E1]'
        : p?.p === 'bronze'
          ? 'bg-[#B45309]/15 border-[#B45309]/50 text-[#92400E] dark:text-[#FDBA74]'
          : 'bg-[#4776AD]/15 border-[#4776AD]/45 text-[#2C5282] dark:text-[#93C5FD]';

  function handleCopyLink() {
    if (typeof window === 'undefined') return;
    void navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="min-h-screen bg-[#F7F4ED] dark:bg-[#0C0D10] text-[#27251F] dark:text-[#F5F2EB] flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-2xl rounded-3xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] shadow-2xl overflow-hidden">
        {/* TOP BRAND BAR */}
        <div className="px-6 py-5 bg-[#FFFFFF] dark:bg-[#0F1115] border-b border-[#E8E2D8] dark:border-[#262A33] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <KaaiEmblem className="w-9 h-9" />
            <div>
              <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#8A692B] dark:text-[#D4AF37]">
                Official Result Registry
              </div>
              <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Certificate &amp; Achievement Verification
              </div>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold hover:border-[#D4AF37] transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#32835C]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-xs font-bold hover:opacity-90 transition-opacity"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Receipt
            </button>
          </div>
        </div>

        {/* VERIFICATION STATUS BANNER */}
        {result.valid && p ? (
          <div className="px-6 py-4 bg-[#EBF5F0] dark:bg-[#0D2118] border-b border-[#32835C]/30 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#32835C] text-white flex items-center justify-center shrink-0 shadow-sm">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="text-sm font-extrabold uppercase tracking-wider text-[#206040] dark:text-[#5AD197]">
                Verified Official Record
              </div>
              <p className="text-xs text-[#2B6E4C] dark:text-[#86DFB4] mt-0.5">
                Digital integrity checksum passed. This credential matches the issued tournament record.
              </p>
            </div>
          </div>
        ) : (
          <div className="px-6 py-4 bg-[#FCEEEC] dark:bg-[#261212] border-b border-[#C83E35]/35 flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#C83E35] text-white flex items-center justify-center shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <div className="text-sm font-extrabold uppercase tracking-wider text-[#8D251E] dark:text-[#F88E86]">
                {result.tampered ? 'Verification Failed — Invalid or Altered' : 'Record Not Found'}
              </div>
              <p className="text-xs text-[#9A2D25] dark:text-[#FCA5A5] mt-0.5">
                {result.error || 'This certificate link could not be verified.'}
              </p>
            </div>
          </div>
        )}

        {/* RECORD DETAILS */}
        {p ? (
          <div className="p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-2 pb-6 border-b border-[#E8E2D8] dark:border-[#262A33]">
              <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#716D65] dark:text-[#9CA3AF]">
                {p.ev}
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
                {p.n}
              </h1>
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">{p.d}</p>

              <div className="pt-2 flex items-center justify-center">
                <span
                  className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-xl border text-xs font-extrabold uppercase tracking-wider ${
                    isStaff
                      ? 'bg-[#D4AF37]/15 border-[#D4AF37]/45 text-[#8A692B] dark:text-[#D4AF37]'
                      : medalBadgeClasses
                  }`}
                >
                  {isStaff ? <UserCheck className="w-4 h-4" /> : <Award className="w-4 h-4" />}
                  {p.pl || (isStaff ? 'Official Service Recognition' : `${p.p.toUpperCase()} Place`)}
                </span>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                  {isStaff ? 'Role / Service Area' : 'Division / Category'}
                </div>
                <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1">
                  {p.div || '—'}
                </div>
              </div>

              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                  {isStaff ? 'Credential Type' : 'Discipline'}
                </div>
                <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1 uppercase">
                  {p.t === 'referee'
                    ? 'Official Referee'
                    : p.t === 'volunteer'
                      ? 'Tournament Volunteer'
                      : p.disc === 'kata'
                        ? 'Kata Competition'
                        : 'Kumite Competition'}
                </div>
              </div>

              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                  Event Date
                </div>
                <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1">
                  {p.dt || 'Official Tournament Date'}
                </div>
              </div>

              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                  Issuing Organization
                </div>
                <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1">
                  {p.org || 'Organizing Committee'}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular">
              <div>
                <span className="text-[#716D65] dark:text-[#9CA3AF]">SERIAL:</span>{' '}
                <strong className="text-[#27251F] dark:text-[#F5F2EB]">{p.s}</strong>
              </div>
              <div>
                <span className="text-[#716D65] dark:text-[#9CA3AF]">CHECKSUM:</span>{' '}
                <strong className={result.valid ? 'text-[#32835C] dark:text-[#5AD197]' : 'text-[#C83E35] dark:text-[#F26B61]'}>
                  {p.sig}
                </strong>
              </div>
            </div>

            <div className="flex sm:hidden items-center justify-center gap-2 pt-2 no-print">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[9px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'Copied' : 'Copy Link'}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[9px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-xs font-bold"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-sm text-[#716D65] dark:text-[#9CA3AF]">
            Please re-scan the official QR code printed in the bottom corner of the tournament certificate.
          </div>
        )}
      </div>
    </div>
  );
}
