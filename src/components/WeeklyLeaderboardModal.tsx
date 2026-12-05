import React, { useEffect, useState } from 'react';
import { Crown, Medal, Trophy, Users, X } from 'lucide-react';
import {
  getWeeklyLeaderboards,
  type WeeklyLeader,
  type WeeklyLeaderboards,
} from '../lib/sadaPhaseTwoService';

type LeaderboardTab = keyof WeeklyLeaderboards;

const TABS: Array<{ id: LeaderboardTab; label: string }> = [
  { id: 'gifters', label: 'الداعمون' },
  { id: 'hosts', label: 'المضيفون' },
  { id: 'rooms', label: 'الغرف' },
];

const PODIUM_COLORS = [
  'border-yellow-300/70 bg-gradient-to-b from-yellow-300/20 to-amber-900/20',
  'border-slate-300/70 bg-gradient-to-b from-slate-200/20 to-slate-800/20',
  'border-orange-400/70 bg-gradient-to-b from-orange-300/20 to-orange-900/20',
];
const PODIUM_GLYPHS = ['تم مسح الدردشة', 'تم مسح الدردشة', 'تم مسح الدردشة'];

export const WeeklyLeaderboardModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const [tab, setTab] = useState<LeaderboardTab>('gifters');
  const [boards, setBoards] = useState<WeeklyLeaderboards | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    getWeeklyLeaderboards()
      .then((result) => {
        if (active) setBoards(result);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'تعذّر تحميل لوحة الصدارة.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;
  const leaders = boards?.[tab] || [];
  const firstThree = leaders.slice(0, 3);
  const orderedPodium = firstThree.length > 1
    ? [firstThree[1], firstThree[0], firstThree[2]].filter(Boolean)
    : firstThree;
  const podiumPlaces = orderedPodium.map((entry) => firstThree.indexOf(entry));

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="weekly-leaderboard-title"
        className="flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-amber-300/30 bg-[#0B1020] text-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-white/10 p-4">
          <div className="flex items-center gap-2">
            <Trophy className="h-5 w-5 text-amber-300" />
            <div>
              <h2 id="weekly-leaderboard-title" className="font-semibold text-amber-100">لوحة الشرف الأسبوعية</h2>
              <p className="text-[10px] text-slate-400">تتجدد النتائج مع بداية كل أسبوع</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="rounded-full p-2 text-slate-300 hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </header>

        <nav className="grid grid-cols-3 gap-1 border-b border-white/10 p-2">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-pressed={tab === entry.id}
              className={`min-h-10 rounded-xl px-2 text-xs font-semibold ${
                tab === entry.id ? 'bg-amber-300 text-slate-950' : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {loading ? (
            <div role="status" className="py-12 text-center text-sm text-slate-400">جارٍ تحميل النتائج...</div>
          ) : error ? (
            <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</div>
          ) : leaders.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">لا توجد نتائج لهذا الأسبوع بعد.</div>
          ) : (
            <>
              {firstThree.length > 0 && (
                <div className="grid grid-cols-3 items-end gap-2 pb-5">
                  {orderedPodium.map((leader, podiumIndex) => {
                    const place = podiumPlaces[podiumIndex];
                    return (
                      <PodiumCard
                        key={leader.id}
                        leader={leader}
                        place={place}
                        className={PODIUM_COLORS[place]}
                      />
                    );
                  })}
                </div>
              )}
              <div className="space-y-2">
                {leaders.slice(3).map((leader, index) => (
                  <LeaderRow key={leader.id} leader={leader} rank={index + 4} />
                ))}
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
};

const PodiumCard: React.FC<{
  leader: WeeklyLeader;
  place: number;
  className: string;
}> = ({ leader, place, className }) => (
  <article className={`flex min-w-0 flex-col items-center rounded-2xl border px-2 py-3 text-center ${place === 0 ? 'min-h-36' : 'min-h-28'} ${className}`}>
    <span className="text-2xl" aria-label={`المركز ${place + 1}`}>{PODIUM_GLYPHS[place]}</span>
    <p className="mt-1 w-full truncate text-xs font-semibold text-white">{leader.name}</p>
    {leader.subtitle && <p className="w-full truncate text-[9px] text-slate-300">{leader.subtitle}</p>}
    <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-100">
      {place === 0 ? <Crown className="h-3 w-3" /> : <Medal className="h-3 w-3" />}
      {leader.score.toLocaleString('en-US')}
    </span>
  </article>
);

const LeaderRow: React.FC<{ leader: WeeklyLeader; rank: number }> = ({ leader, rank }) => (
  <article className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2.5">
    <span className="w-7 text-center text-xs font-semibold text-slate-400">{rank}</span>
    {leader.avatarUrl ? (
      <img src={leader.avatarUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
    ) : (
      <span className="grid h-9 w-9 place-items-center rounded-full bg-white/10"><Users className="h-4 w-4" /></span>
    )}
    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{leader.name}</span>
    <span className="text-xs font-semibold text-amber-200">{leader.score.toLocaleString('en-US')}</span>
  </article>
);
