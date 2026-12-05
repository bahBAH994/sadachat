import React, { useCallback, useEffect, useState } from 'react';
import { Crown, Users, UsersRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  createFamily,
  getMyFamily,
  getWeeklyFamilies,
  joinFamily,
  leaveFamily,
  type SadaFamily,
} from '../lib/sadaPhaseTwoService';

export const FamiliesPage: React.FC = () => {
  const { user } = useAuth();
  const [families, setFamilies] = useState<SadaFamily[]>([]);
  const [myFamily, setMyFamily] = useState<SadaFamily | null>(null);
  const [name, setName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadFamilies = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setError(null);
    try {
      const [weekly, current] = await Promise.all([
        getWeeklyFamilies(),
        getMyFamily(user.id),
      ]);
      setFamilies(weekly);
      setMyFamily(current);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'تعذّر تحميل العائلات.');
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void loadFamilies();
  }, [loadFamilies]);

  if (!user) return null;

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createFamily({ name, logoUrl, ownerId: user.id });
      setName('');
      setLogoUrl('');
      setNotice('تم إنشاء عائلتك وإضافتك إليها.');
      await loadFamilies();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'تعذّر إنشاء العائلة.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (family: SadaFamily) => {
    if (!user || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await joinFamily(family.id, user.id);
      setNotice(`انضممت إلى عائلة «${family.name}».`);
      await loadFamilies();
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : 'تعذّر الانضمام إلى العائلة.');
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    if (!myFamily || !user) return;
    const ownerWarning = myFamily.ownerId === user.id
      ? 'سيؤدي ذلك إلى حذف العائلة وإخراج جميع أعضائها. '
      : '';
    if (!window.confirm(`${ownerWarning}هل تريد المتابعة؟`)) return;
    setBusy(true);
    setError(null);
    try {
      await leaveFamily(myFamily, user.id);
      setNotice(myFamily.ownerId === user.id ? 'تم حذف العائلة.' : 'غادرت العائلة.');
      await loadFamilies();
    } catch (leaveError) {
      setError(leaveError instanceof Error ? leaveError.message : 'تعذّر مغادرة العائلة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-full bg-[#080B14] px-4 py-5 pb-28 text-white">
      <div className="mx-auto max-w-3xl space-y-4">
        <header className="rounded-3xl border border-amber-300/25 bg-gradient-to-br from-amber-500/15 to-transparent p-5">
          <div className="flex items-center gap-3">
            <UsersRound className="h-7 w-7 text-amber-300" />
            <div>
              <h1 className="text-xl font-semibold text-amber-100">العائلات والقبائل</h1>
              <p className="mt-1 text-xs text-slate-300">كوّن عائلتك واجمع نقاط الهدايا في ترتيب هذا الأسبوع.</p>
            </div>
          </div>
        </header>

        {(error || notice) && (
          <div
            role={error ? 'alert' : 'status'}
            className={`rounded-xl border p-3 text-sm font-semibold ${
              error
                ? 'border-rose-400/30 bg-rose-500/10 text-rose-200'
                : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            {error || notice}
          </div>
        )}

        {myFamily ? (
          <section className="flex items-center gap-3 rounded-2xl border border-amber-300/35 bg-amber-500/10 p-4">
            {myFamily.logoUrl ? (
              <img src={myFamily.logoUrl} alt="" className="h-12 w-12 rounded-xl object-cover" />
            ) : (
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-amber-300/15 text-2xl">تم مسح الدردشة</span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-amber-100">{myFamily.name}</p>
              <p className="text-[11px] text-slate-300">
                {myFamily.ownerId === user.id ? 'قائد العائلة' : 'عضو في العائلة'}
              </p>
            </div>
            <button type="button" disabled={busy} onClick={() => void handleLeave()} className="rounded-xl border border-rose-400/30 px-3 py-2 text-xs font-semibold text-rose-200 disabled:opacity-50">
              {myFamily.ownerId === user.id ? 'حذف العائلة' : 'مغادرة'}
            </button>
          </section>
        ) : (
          <form onSubmit={(event) => void handleCreate(event)} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <h2 className="font-semibold text-amber-100">أنشئ عائلتك</h2>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              minLength={2}
              maxLength={40}
              placeholder="اسم العائلة"
              className="min-h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white"
            />
            <input
              type="url"
              value={logoUrl}
              onChange={(event) => setLogoUrl(event.target.value)}
              placeholder="رابط الشعار (اختياري)"
              dir="ltr"
              className="min-h-11 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-left text-xs text-white"
            />
            <button type="submit" disabled={busy} className="min-h-11 w-full rounded-xl bg-amber-300 px-4 text-sm font-semibold text-slate-950 disabled:opacity-50">
              {busy ? 'جارٍ الإنشاء...' : 'إنشاء العائلة'}
            </button>
          </form>
        )}

        <section className="space-y-3">
          <h2 className="flex items-center gap-2 font-semibold">
            <Crown className="h-4 w-4 text-amber-300" />
            ترتيب العائلات الأسبوعي
          </h2>
          {loading ? (
            <div role="status" className="rounded-2xl bg-white/5 p-8 text-center text-sm text-slate-400">جارٍ تحميل القائمة...</div>
          ) : families.length === 0 ? (
            <div className="rounded-2xl border border-white/10 p-8 text-center text-sm text-slate-400">لا توجد عائلات بعد. كن أول من ينشئ واحدة.</div>
          ) : families.map((family, index) => (
            <article key={family.id} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
              <span className={`w-7 text-center text-sm font-semibold ${index < 3 ? 'text-amber-200' : 'text-slate-500'}`}>
                {index < 3 ? ['تم مسح الدردشة', 'تم مسح الدردشة', 'تم مسح الدردشة'][index] : index + 1}
              </span>
              {family.logoUrl ? (
                <img src={family.logoUrl} alt="" className="h-10 w-10 rounded-xl object-cover" />
              ) : (
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/5"><Users className="h-5 w-5 text-amber-200" /></span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{family.name}</p>
                <p className="text-[10px] text-slate-400">{family.memberCount} عضو · {family.weeklyScore.toLocaleString('en-US')} نقطة</p>
              </div>
              {!myFamily && (
                <button type="button" disabled={busy} onClick={() => void handleJoin(family)} className="rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                  انضمام
                </button>
              )}
            </article>
          ))}
        </section>
      </div>
    </main>
  );
};
