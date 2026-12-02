import { useEffect, useState } from 'react';
import { Award, CheckCircle2, Download, Printer, QrCode, Search, ShieldCheck, UserCheck, X } from 'lucide-react';
import type { Athlete, TournamentState } from '../types';

interface IdCardGeneratorModalProps {
  open: boolean;
  state: TournamentState;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function IdCardGeneratorModal({
  open,
  state,
  onClose,
  onNotify,
}: IdCardGeneratorModalProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'athlete' | 'coach' | 'official'>('all');
  const [selectedAthleteId, setSelectedAthleteId] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    if (state.athletes.length > 0 && !selectedAthleteId) {
      setSelectedAthleteId(state.athletes[0].id);
    }
  }, [open, state.athletes]);

  if (!open) return null;

  const filteredAthletes = state.athletes.filter((a) => {
    const matchesSearch =
      a.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      a.dojo.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesSearch;
  });

  const currentAthlete = state.athletes.find((a) => a.id === selectedAthleteId) || state.athletes[0];

  function handlePrintIdCards() {
    window.print();
    onNotify('WKF Accreditation ID Card sent to printer.', 'success');
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="id-card-modal-title"
        className="w-full max-w-5xl rounded-2xl bg-card-surface border border-graphite p-6 md:p-8 shadow-2xl relative my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-5 border-b border-graphite">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-blue-500/20 border border-blue-500/40 flex items-center justify-center shrink-0 shadow-lg">
              <UserCheck className="w-6 h-6 text-blue-400" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-widest text-[#C6F36A]">
                WKF Accreditation &amp; ID Studio
              </div>
              <h2 id="id-card-modal-title" className="text-xl md:text-2xl font-extrabold text-primary-white font-display mt-0.5">
                Official WKF-Styled ID Card Generator
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrintIdCards}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs btn-primary-lime rounded-xl"
            >
              <Printer className="w-3.5 h-3.5 text-[#0B0D12]" />
              Print ID Pass
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 text-secondary-silver hover:text-primary-white rounded-lg bg-elevated-surface border border-graphite"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="mt-6 grid md:grid-cols-12 gap-6 text-xs">
          {/* LEFT SELECTOR & SEARCH */}
          <div className="md:col-span-5 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-secondary-silver absolute left-3.5 top-3" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search athlete or dojo..."
                className="w-full pl-10 pr-4 py-2 bg-graphite-main border border-graphite rounded-xl text-primary-white focus:outline-none focus:border-[#C6F36A]"
              />
            </div>

            <div className="max-h-[420px] overflow-y-auto space-y-2 scrollbar-thin pr-1">
              {filteredAthletes.map((athlete) => {
                const selected = athlete.id === selectedAthleteId;
                return (
                  <button
                    key={athlete.id}
                    type="button"
                    onClick={() => setSelectedAthleteId(athlete.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                      selected
                        ? 'bg-elevated-surface border-[#C6F36A] shadow-md'
                        : 'bg-graphite-main/60 border-graphite hover:border-slate-600'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-primary-white truncate">{athlete.name}</div>
                      <div className="text-[11px] text-secondary-silver truncate mt-0.5">
                        {athlete.dojo} · {athlete.weight} kg
                      </div>
                    </div>
                    {selected && (
                      <span className="w-2 h-2 rounded-full bg-[#C6F36A] shrink-0"></span>
                    )}
                  </button>
                );
              })}
              {filteredAthletes.length === 0 && (
                <div className="text-center py-8 text-secondary-silver">No athletes found.</div>
              )}
            </div>
          </div>

          {/* RIGHT PREVIEW: WKF ACCREDITATION ID CARD */}
          <div className="md:col-span-7 flex flex-col items-center justify-center bg-graphite-main border border-graphite rounded-2xl p-6">
            {currentAthlete ? (
              <div
                id="wkf-id-badge"
                className="w-full max-w-sm rounded-2xl bg-[#0F1624] border-2 border-blue-500/70 shadow-2xl overflow-hidden relative print-card"
              >
                {/* WKF HEADER BAR */}
                <div className="bg-gradient-to-r from-blue-900 via-blue-800 to-indigo-900 px-5 py-3.5 border-b border-blue-600/50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-blue-500 text-white font-extrabold flex items-center justify-center text-xs">
                      WKF
                    </div>
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-widest text-blue-200">
                        Official Championship Pass
                      </div>
                      <div className="text-xs font-bold text-white">KAAI PRO WORLD TOUR</div>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-[#C6F36A] text-slate-950 text-[10px] font-extrabold">
                    ATHLETE
                  </span>
                </div>

                {/* ID BODY */}
                <div className="p-6 space-y-5">
                  <div className="flex items-start gap-4">
                    {/* PHOTO PLACEHOLDER */}
                    <div className="w-24 h-32 rounded-xl bg-slate-800 border-2 border-slate-700 flex flex-col items-center justify-center text-slate-400 font-bold shrink-0 relative overflow-hidden shadow-inner">
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 to-transparent flex items-end justify-center pb-2">
                        <span className="text-[10px] text-slate-300 font-mono-tabular">ID: #{currentAthlete.id.slice(0, 6)}</span>
                      </div>
                      <span className="text-2xl font-extrabold text-slate-500">
                        {currentAthlete.name.slice(0, 2).toUpperCase()}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div>
                        <div className="text-[10px] font-extrabold uppercase tracking-widest text-secondary-silver">
                          Full Name
                        </div>
                        <div className="text-base font-extrabold text-primary-white truncate">
                          {currentAthlete.name}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-extrabold uppercase tracking-widest text-secondary-silver">
                          Club / Dojo
                        </div>
                        <div className="text-xs font-bold text-titanium truncate">
                          {currentAthlete.dojo}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div>
                          <div className="text-[9px] font-extrabold uppercase tracking-wider text-secondary-silver">
                            Weight / Age
                          </div>
                          <div className="text-xs font-mono-tabular font-bold text-primary-white">
                            {currentAthlete.weight} kg · {currentAthlete.dob || '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9px] font-extrabold uppercase tracking-wider text-secondary-silver">
                            Gender
                          </div>
                          <div className="text-xs font-mono-tabular font-bold text-primary-white uppercase">
                            {currentAthlete.gender}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* ACCESS ZONES */}
                  <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-2">
                    <div className="text-[10px] font-extrabold uppercase tracking-widest text-amber-400 flex items-center justify-between">
                      <span>Authorized Access Zones</span>
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {['TATAMI A-F', 'WARMUP AREA', 'WEIGH-IN', 'MEDIA ZONE', 'COACH CORNER'].map((zone) => (
                        <span
                          key={zone}
                          className="px-2 py-0.5 rounded bg-blue-950/60 border border-blue-700/50 text-blue-200 text-[9px] font-extrabold"
                        >
                          ✓ {zone}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* FOOTER BARCODE & SIGNATURE */}
                  <div className="flex items-end justify-between pt-2 border-t border-slate-800">
                    <div className="space-y-1">
                      <div className="text-[9px] text-secondary-silver">Authorized Signature</div>
                      <div className="font-handwriting font-bold text-xs text-blue-300 italic tracking-wider">
                        KAAI Championship Director
                      </div>
                    </div>
                    <div className="w-20 h-8 bg-white rounded p-1 flex items-center justify-center">
                      <div className="w-full h-full bg-slate-900 flex items-center justify-center text-[8px] font-mono font-bold text-white tracking-widest">
                        |||||||||||
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-secondary-silver">Select an athlete to preview ID pass.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
