import { useMemo, useState } from 'react';
import { Check, Search, Users, X } from 'lucide-react';
import type { Athlete, Gender } from '../types';

interface TeamMemberPickerProps {
  athletes: Athlete[];
  selectedNames: string[];
  teamDojo: string;
  teamGender: Gender;
  onChangeSelectedNames: (names: string[]) => void;
  onAutoFillDojo?: (dojo: string) => void;
}

export function TeamMemberPicker({
  athletes,
  selectedNames,
  teamDojo,
  teamGender,
  onChangeSelectedNames,
  onAutoFillDojo,
}: TeamMemberPickerProps) {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'dojo' | 'gender'>('all');

  const individualAthletes = useMemo(
    () => athletes.filter((a) => !a.isTeam),
    [athletes],
  );

  const normalizedDojo = teamDojo.trim().toLowerCase();

  const matchingAthletes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return individualAthletes
      .filter((a) => {
        if (filterMode === 'dojo' && normalizedDojo) {
          if (!a.dojo.toLowerCase().includes(normalizedDojo)) return false;
        }
        if (filterMode === 'gender' && teamGender !== 'Mixed') {
          if (a.gender !== teamGender) return false;
        }
        if (!q) return true;
        return (
          a.name.toLowerCase().includes(q) ||
          a.dojo.toLowerCase().includes(q) ||
          a.gender.toLowerCase().includes(q) ||
          a.kataDivision.toLowerCase().includes(q) ||
          a.kumiteDivision.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aSelected = selectedNames.includes(a.name) ? 0 : 1;
        const bSelected = selectedNames.includes(b.name) ? 0 : 1;
        const aDojo = normalizedDojo && a.dojo.toLowerCase().includes(normalizedDojo) ? 0 : 1;
        const bDojo = normalizedDojo && b.dojo.toLowerCase().includes(normalizedDojo) ? 0 : 1;
        return aSelected - bSelected || aDojo - bDojo || a.name.localeCompare(b.name);
      });
  }, [individualAthletes, query, filterMode, normalizedDojo, teamGender, selectedNames]);

  function toggleAthlete(cand: Athlete) {
    const exists = selectedNames.includes(cand.name);
    if (exists) {
      onChangeSelectedNames(selectedNames.filter((n) => n !== cand.name));
    } else {
      const next = [...selectedNames, cand.name];
      onChangeSelectedNames(next);
      if (!teamDojo.trim() && cand.dojo.trim() && onAutoFillDojo) {
        onAutoFillDojo(cand.dojo.trim());
      }
    }
  }

  return (
    <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#D4AF37]" aria-hidden="true" />
          Add Athletes from Database ({individualAthletes.length})
        </span>
        <span className="text-[10px] font-mono-tabular font-semibold text-[#8A692B] dark:text-[#D4AF37]">
          {selectedNames.length} selected · rec. 3–5
        </span>
      </div>

      {selectedNames.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedNames.map((memberName) => (
            <span
              key={memberName}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[7px] bg-[#D4AF37]/20 border border-[#D4AF37]/50 text-[#6E531F] dark:text-[#F5E0A3] text-[11px] font-semibold"
            >
              <span>{memberName}</span>
              <button
                type="button"
                onClick={() => onChangeSelectedNames(selectedNames.filter((n) => n !== memberName))}
                aria-label={`Remove ${memberName}`}
                className="hover:text-[#C83E35] transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {individualAthletes.length === 0 ? (
        <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
          No individual athletes registered yet. You can still type squad member names below.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search
                className="w-3 h-3 text-[#A09A90] dark:text-[#787268] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search DB athlete, dojo, division..."
                className="w-full pl-7 pr-2.5 py-1.5 text-[11px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="inline-flex p-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] text-[10px] font-bold">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'dojo', label: 'Same Dojo' },
                  { id: 'gender', label: 'Same Gender' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`px-2 py-1 rounded-[6px] transition-colors whitespace-nowrap ${
                    filterMode === tab.id
                      ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#9CA3AF]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-36 overflow-y-auto scrollbar-thin rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#262A33] divide-y divide-[#EEE9E0] dark:divide-[#1F232C]">
            {matchingAthletes.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                No registered athletes match this filter.
              </div>
            ) : (
              matchingAthletes.map((cand) => {
                const picked = selectedNames.includes(cand.name);
                return (
                  <button
                    key={cand.id}
                    type="button"
                    onClick={() => toggleAthlete(cand)}
                    className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-[11px] transition-colors ${
                      picked
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'hover:bg-[#F7F4ED] dark:hover:bg-[#1C1F26] text-[#27251F] dark:text-[#E5E7EB]'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-semibold truncate block">{cand.name}</span>
                      <span className="text-[10px] text-[#716D65] dark:text-[#9CA3AF] truncate block">
                        {cand.dojo} · {cand.gender}
                      </span>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 ${
                        picked
                          ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0C0D10]'
                          : 'border-[#D8D0C2] dark:border-[#302D28] text-transparent'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
