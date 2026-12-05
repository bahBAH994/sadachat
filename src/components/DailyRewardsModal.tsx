import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Gift, Link2, Sparkles, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  claimDailyCheckin,
  claimDailyMission,
  getDailyRewards,
  type DailyRewardsSnapshot,
} from '../lib/sadaEngagementService';

interface DailyRewardsModalProps {
  open: boolean;
  onClose: () => void;
}

const MISSIONS = [
  { key: 'voice_15', title: 'اجلس في غرفة صوتية 15 دقيقة', reward: 15, emoji: 'تم مسح الدردشة' },
  { key: 'first_gift', title: 'أرسل أول هدية اليوم', reward: 25, emoji: 'تم مسح الدردشة' },
  { key: 'invite_friend', title: 'ادعُ صديقاً جديداً إلى صَدَى', reward: 30, emoji: 'تم مسح الدردشة' },
] as const;

export const DailyRewardsModal: React.FC<DailyRewardsModalProps> = ({ open, onClose }) => {
  const { user, refreshUser } = useAuth();
  const [snapshot, setSnapshot] = useState<DailyRewardsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadSnapshot = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      setSnapshot(await getDailyRewards(user.id));
      setNotice(null);
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : 'تعذّر تحميل المكافآت.',
        error: true,
      });
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (open) void loadSnapshot();
  }, [open, loadSnapshot]);

  const referralLink = useMemo(() => {
    if (!snapshot?.referral_code && !user?.referralCode) return '';
    const code = snapshot?.referral_code || user?.referralCode || '';
    return `${window.location.origin}/#/?ref=${encodeURIComponent(code)}`;
  }, [snapshot?.referral_code, user?.referralCode]);

  const runAction = async (key: string, action: () => Promise<unknown>, success: string) => {
    if (!user) return;
    setBusy(key);
    setNotice(null);
    try {
      await action();
      await Promise.all([loadSnapshot(), refreshUser()]);
      setNotice({ text: success, error: false });
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : 'تعذّر استلام المكافأة.',
        error: true,
      });
    } finally {
      setBusy(null);
    }
  };

  const copyReferralLink = async () => {
    if (!referralLink) return;
    try {
      await navigator.clipboard.writeText(referralLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setNotice({ text: 'تعذّر نسخ الرابط. يرجى نسخه من الحقل.', error: true });
    }
  };

  const shareReferralLink = async () => {
    if (!referralLink) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'انضم إلى صَدَى',
          text: 'سجّل عبر رابط دعوتي واحصل على تجربة صَدَى الصوتية.',
          url: referralLink,
        });
      } catch (error) {
        if (error instanceof Error && error.name !== 'AbortError') {
          setNotice({ text: 'تعذّرت مشاركة رابط الدعوة.', error: true });
        }
      }
      return;
    }
    await copyReferralLink();
  };

  if (!open) return null;

  const claimedMissions = new Set((snapshot?.missions || []).map((mission) => mission.mission_key));
  const canClaimMission = (key: string) => {
    if (!snapshot) return false;
    if (key === 'voice_15') return snapshot.voice_seconds >= 900;
    if (key === 'first_gift') return snapshot.sent_gift;
    return snapshot.invited_today;
  };
  const streak = Math.max(0, Math.min(7, snapshot?.streak_day || 0));

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
      >
        <motion.section
          role="dialog"
          aria-modal="true"
          aria-labelledby="daily-rewards-title"
          dir="rtl"
          className="relative max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[2rem] border border-amber-300/25 bg-[#0d1220] p-4 pb-[max(env(safe-area-inset-bottom),16px)] text-white shadow-[0_24px_100px_rgba(0,0,0,.7)] sm:rounded-[2rem] sm:p-5"
          initial={{ y: 28, opacity: 0, scale: 0.98 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 18, opacity: 0, scale: 0.98 }}
          transition={{ type: 'spring', damping: 25, stiffness: 280 }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <span className="mb-1 inline-flex items-center gap-1 rounded-full border border-amber-300/25 bg-amber-300/10 px-2.5 py-1 text-[10px] font-semibold text-amber-200">
                <Sparkles className="h-3 w-3" /> هدايا صَدَى
              </span>
              <h2 id="daily-rewards-title" className="text-xl font-semibold text-white">
                مكافآتك اليومية
              </h2>
              <p className="mt-1 text-xs text-slate-400">حضورك اليومي يصنع سلسلة مكافآت أجمل.</p>
            </div>
            <button type="button" onClick={onClose} className="rounded-full bg-white/5 p-2 text-slate-300 hover:bg-white/10" aria-label="إغلاق">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="rounded-3xl border border-amber-300/20 bg-gradient-to-br from-amber-300/15 via-[#151a29] to-fuchsia-500/10 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-amber-100">سلسلة الحضور</p>
                <p className="mt-0.5 text-[11px] text-slate-400">اليوم {streak || 1} من 7</p>
              </div>
              <div className="grid h-11 w-11 place-items-center rounded-2xl bg-amber-300/15 text-2xl">تم مسح الدردشة</div>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: 7 }, (_, index) => {
                const day = index + 1;
                const complete = day <= streak;
                return (
                  <div key={day} className={`rounded-xl border px-1 py-2 text-center ${complete ? 'border-amber-200/50 bg-amber-200/15' : 'border-white/10 bg-black/20'}`}>
                    <p className={`text-[9px] font-semibold ${complete ? 'text-amber-100' : 'text-slate-500'}`}>يوم {day}</p>
                    <p className="mt-1 text-xs font-semibold text-white">{day === 7 ? 'تم مسح الدردشة' : `${day * 10}`}</p>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[10px] text-slate-400">اليوم السابع يمنحك دخولية ملكية لمدة 3 أيام.</p>
            <button
              type="button"
              disabled={loading || busy !== null || snapshot?.checked_in}
              onClick={() => void runAction('checkin', () => claimDailyCheckin(user!.id), 'تم استلام مكافأة الحضور اليومي.')}
              className="gold-btn mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            >
              {snapshot?.checked_in ? <Check className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
              {snapshot?.checked_in ? 'تم استلام مكافأة اليوم' : busy === 'checkin' ? 'جارٍ الاستلام...' : streak === 6 ? 'استلم دخولية اليوم السابع' : `استلم ${Math.max(1, streak + 1) * 10} كوينز`}
            </button>
          </div>

          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">مهام اليوم</h3>
              <span className="text-[10px] text-slate-500">مكافآت إضافية</span>
            </div>
            <div className="space-y-2">
              {MISSIONS.map((mission) => {
                const claimed = claimedMissions.has(mission.key);
                const ready = canClaimMission(mission.key);
                const progress = mission.key === 'voice_15'
                  ? `${Math.min(15, Math.floor((snapshot?.voice_seconds || 0) / 60))}/15 دقيقة`
                  : mission.key === 'first_gift'
                  ? (snapshot?.sent_gift ? 'اكتملت' : 'لم تُرسل هدية بعد')
                  : (snapshot?.invited_today ? 'اكتملت' : 'بانتظار تسجيل صديق جديد');
                return (
                  <div key={mission.key} className="flex items-center gap-3 rounded-2xl border border-white/8 bg-white/[0.035] p-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5 text-xl">{mission.emoji}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-100">{mission.title}</p>
                      <p className="mt-0.5 text-[10px] text-slate-500">{progress} · {mission.reward} كوين</p>
                    </div>
                    <button
                      type="button"
                      disabled={!ready || claimed || busy !== null}
                      onClick={() => void runAction(mission.key, () => claimDailyMission(user!.id, mission.key), `أضيفت ${mission.reward} كوينز إلى رصيدك.`)}
                      className={`min-w-[72px] rounded-xl px-2.5 py-2 text-[10px] font-semibold ${claimed ? 'bg-emerald-500/15 text-emerald-300' : ready ? 'bg-amber-300 text-slate-950' : 'bg-white/5 text-slate-500'} disabled:cursor-not-allowed`}
                    >
                      {claimed ? 'تم ✓' : busy === mission.key ? '...' : 'استلام'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 rounded-3xl border border-sky-300/15 bg-gradient-to-l from-sky-500/10 to-white/[0.025] p-4">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-sky-300" />
              <h3 className="text-sm font-semibold">ادعُ أصدقاءك</h3>
              <span className="mr-auto rounded-full bg-emerald-400/10 px-2 py-1 text-[9px] font-semibold text-emerald-300">50 كوين + 5% من أول شحن</span>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400">لكل صديق يسجّل بكودك مكافأة فورية، ونسبة من أول شحن مؤكد.</p>
            <div className="mt-3 flex gap-2">
              <input aria-label="رابط الدعوة" readOnly value={referralLink || 'جارٍ تحميل كود الدعوة...'} className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-left text-[10px] text-slate-300" dir="ltr" />
              <button type="button" onClick={() => void copyReferralLink()} className="rounded-xl border border-white/10 bg-white/5 px-3 text-slate-200" aria-label="نسخ رابط الدعوة">
                {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
              </button>
              <button type="button" onClick={() => void shareReferralLink()} className="rounded-xl bg-sky-500/20 px-3 text-sky-200" aria-label="مشاركة رابط الدعوة">
                <Link2 className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-[10px] text-slate-500">الدعوات المسجلة: {snapshot?.referral_count ?? user?.referralCount ?? 0}</p>
          </div>

          {notice && (
            <p role={notice.error ? 'alert' : 'status'} className={`mt-3 rounded-xl px-3 py-2 text-xs ${notice.error ? 'bg-rose-500/10 text-rose-200' : 'bg-emerald-500/10 text-emerald-200'}`}>
              {notice.text}
            </p>
          )}
          {loading && <p className="mt-3 text-center text-xs text-slate-500">جارٍ تحديث بيانات المكافآت...</p>}
        </motion.section>
      </motion.div>
    </AnimatePresence>
  );
};
