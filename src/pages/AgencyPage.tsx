import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Award,
  ArrowRight,
  BadgeCheck,
  Calendar,
  Check,
  Clock,
  Copy,
  MessageCircleHeart,
  Search,
  Users,
} from 'lucide-react';
import { AgencyIcon, DiamondIcon, MicIcon } from '../components/AppIcons';
import { useAuth } from '../context/AuthContext';
import { useMiniProfile } from '../context/MiniProfileContext';
import { formatShortNumericId, getUserVipTierInfo } from '../lib/sadaCatalog';
import { getEconomySettingsFromSupabase } from '../lib/sadaEconomyService';
import {
  getAgencyOverviewFromSupabase,
  leaveAgencyInSupabase,
  lookupAgencyByIdOrCodeInSupabase,
  submitHostJoinApplicationInSupabase,
} from '../lib/sadaSocialService';
import {
  cancelPendingAgencyRequestInSupabase,
  getAgencyRequestStatusInSupabase,
  getPendingAgencyRequestInSupabase,
  submitAgencyRequestInSupabase,
} from '../lib/sadaAgencyRequestService';
import { supabase } from '../lib/supabase';
import type {
  Agency,
  AgencyHostSummary,
  AgencyRequest,
  HostJoinApplication,
  User,
} from '../types';
import { AvatarWithFrame, VipTierBadge } from '../components/AvatarWithFrame';

interface AgencyOverviewResponse {
  user: User;
  myAgency: {
    agency: Agency;
    hosts: AgencyHostSummary[];
    weeklyAgencyTotalDiamonds: number;
    pendingApplications: HostJoinApplication[];
  } | null;
  pendingAgency: Agency | null;
  joinedAgency: Agency | null;
  myApplications: HostJoinApplication[];
  publicAgencies: Array<{
    id: string;
    name: string;
    description: string;
    code: string;
    numericId: string;
    ownerName: string;
    ownerAvatar: string;
    commissionRate: number;
    totalHostDiamonds?: number;
    hostCount: number;
  }>;
}

export const AgencyPage: React.FC = () => {
  const { user, updateLocalUser } = useAuth();
  const { openMiniProfile } = useMiniProfile();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [data, setData] = useState<AgencyOverviewResponse | null>(null);
  const [officialAgencyStatus, setOfficialAgencyStatus] =
    useState<'pending' | 'approved' | 'suspended' | null>(null);
  const [officialAgencyRequest, setOfficialAgencyRequest] =
    useState<AgencyRequest | null>(null);
  const [officialAgencyForm, setOfficialAgencyForm] = useState({
    agencyName: '',
    description: '',
    whatsappOrContact: '',
  });
  const [submittingOfficialRequest, setSubmittingOfficialRequest] = useState(false);
  const [cancellingOfficialRequest, setCancellingOfficialRequest] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [weeklyAgencyTarget, setWeeklyAgencyTarget] = useState(100000);

  // Host Center ("مركز المضيف") join application state
  const [agencyInput, setAgencyInput] = useState('');
  const [lookedUpAgency, setLookedUpAgency] = useState<Agency | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [hostBio, setHostBio] = useState('');
  const [submittingApp, setSubmittingApp] = useState(false);

  const [copiedCode, setCopiedCode] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!user) return;
    try {
      const [res, economySettings, agencyStatus, pendingRequest] = await Promise.all([
        getAgencyOverviewFromSupabase(user),
        getEconomySettingsFromSupabase(),
        getAgencyRequestStatusInSupabase(user),
        getPendingAgencyRequestInSupabase(user.id),
      ]);
      setData(res);
      setOfficialAgencyStatus(agencyStatus);
      setOfficialAgencyRequest(pendingRequest);
      setWeeklyAgencyTarget(economySettings.weeklyAgencyTarget);
      updateLocalUser(res.user);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل بيانات الوكالات.');
    } finally {
      setLoading(false);
    }
  }, [user, updateLocalUser]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel(`sada-agency-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_agencies' },
        () => {
          void loadOverview();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'sada_agency_requests',
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          void loadOverview();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_platform_state' },
        () => {
          void loadOverview();
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'sada_transactions',
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          void loadOverview();
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, loadOverview]);

  // Live debounced agency lookup by ID or Code
  useEffect(() => {
    const clean = agencyInput.trim();
    if (!clean) {
      setLookedUpAgency(null);
      setLookingUp(false);
      return;
    }
    setLookingUp(true);
    const timer = window.setTimeout(() => {
      lookupAgencyByIdOrCodeInSupabase(clean)
        .then((ag) => setLookedUpAgency(ag))
        .catch(() => setLookedUpAgency(null))
        .finally(() => setLookingUp(false));
    }, 260);
    return () => window.clearTimeout(timer);
  }, [agencyInput]);

  const handleSubmitJoinApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSubmittingApp(true);
    setError(null);
    setFeedback(null);
    try {
      const app = await submitHostJoinApplicationInSupabase(user, {
        agencyInput,
        bio: hostBio,
      });
      setHostBio('');
      await loadOverview();
      setFeedback(
        `تم إرسال طلب انضمامك إلى وكالة "${app.agencyName}" بنجاح — حالتك الآن: بانتظار موافقة الإدارة.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر إرسال طلب الانضمام.');
    } finally {
      setSubmittingApp(false);
    }
  };

  const handleLeaveAgency = async () => {
    if (!user) return;
    setError(null);
    setFeedback(null);
    try {
      const nextUser = await leaveAgencyInSupabase(user);
      updateLocalUser(nextUser);
      await loadOverview();
      setFeedback('تمت مغادرة الوكالة بنجاح.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر مغادرة الوكالة.');
    }
  };

  const handleSubmitOfficialRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || submittingOfficialRequest) return;
    setSubmittingOfficialRequest(true);
    setError(null);
    setFeedback(null);
    try {
      await submitAgencyRequestInSupabase(user, officialAgencyForm);
      setOfficialAgencyForm({ agencyName: '', description: '', whatsappOrContact: '' });
      await loadOverview();
      setFeedback('تم إرسال طلبك بنجاح، وهو الآن قيد مراجعة الإدارة العليا.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر إرسال طلب إنشاء الوكالة.');
    } finally {
      setSubmittingOfficialRequest(false);
    }
  };

  const handleCancelOfficialRequest = async () => {
    if (!user || cancellingOfficialRequest) return;
    setCancellingOfficialRequest(true);
    setError(null);
    try {
      await cancelPendingAgencyRequestInSupabase(user.id);
      await loadOverview();
      setFeedback('تم إلغاء طلب إنشاء الوكالة.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر إلغاء طلب الوكالة.');
    } finally {
      setCancellingOfficialRequest(false);
    }
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(true);
    window.setTimeout(() => setCopiedCode(false), 2000);
  };

  if (loading || !data) {
    return (
      <div className="min-h-full bg-[#F5F6FA] p-4 text-center text-sm font-semibold text-slate-600">
        <div className="max-w-5xl mx-auto space-y-3">
          <button
            type="button"
            onClick={() => navigate('/profile', { replace: true })}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
          >
            <ArrowRight className="h-4 w-4" />
            رجوع
          </button>
          {error ? (
            <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-700">
              {error}
            </p>
          ) : (
            <p className="pt-6">جارٍ تحميل منظومة الوكالات والمضيفين...</p>
          )}
        </div>
      </div>
    );
  }

  const { myAgency, pendingAgency, joinedAgency, myApplications } = data;
  const requestedTab = searchParams.get('tab');
  const activeTab: 'my-agency' | 'host-center' =
    requestedTab === 'my-agency'
      ? 'my-agency'
      : requestedTab === 'host-center'
      ? 'host-center'
      : myAgency
      ? 'my-agency'
      : joinedAgency
      ? 'host-center'
      : 'my-agency';

  return (
    <div className="min-h-full bg-[#F5F6FA]">
      <div className="max-w-5xl mx-auto p-4 space-y-3">
        <button
          type="button"
          onClick={() => navigate('/profile', { replace: true })}
          className="inline-flex min-h-10 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
        >
          <ArrowRight className="h-4 w-4" />
          رجوع
        </button>
        {/* Crisp Dark Royal Top Banner */}
        <section className="rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#17253D] to-[#064E3B] p-5 sm:p-6 text-white shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 px-3 py-1 text-[11px] font-semibold text-emerald-200">
              <AgencyIcon className="w-3.5 h-3.5" />
              <span>منظومة الوكالات والمضيفين — صَدَى</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold">
              {activeTab === 'my-agency'
                ? myAgency
                  ? 'وكالتي — متابعة المضيفين والتارجت الأسبوعي'
                  : 'إنشاء وكالة رسمية / وكالتي'
                : 'مركز المضيف — الانضمام للوكالات المعتمدة'}
            </h1>
            <p className="text-xs text-slate-300">
              {activeTab === 'my-agency'
                ? myAgency
                  ? 'تتبّع التارجت الأسبوعي الإجمالي لوكالتك، وأداء المضيفين، والطلبات المعلّقة.'
                  : 'قدّم طلب تأسيس وكالة رسمية أو تابع حالة طلبك من قاعدة البيانات مباشرة.'
                : 'ابحث عن أي وكالة برقمها أو كودها وتقدّم بطلب انضمام رسمي كمضيف معتمد.'}
            </p>
          </div>

          {user?.hostBadge && (
            <div className="rounded-2xl bg-amber-400/20 border border-amber-300/40 px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-[#FCE9A6] shrink-0">
              <BadgeCheck className="w-4 h-4 text-amber-300" />
              <span>{user.hostBadge}</span>
            </div>
          )}
        </section>

        <AnimatePresence>
          {feedback && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm font-semibold text-emerald-800"
            >
              {feedback}
            </motion.div>
          )}
        </AnimatePresence>

        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-semibold text-rose-700">
            {error}
          </div>
        )}

        {pendingAgency && (
          <section
            role="status"
            className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold leading-6 text-amber-900"
          >
            طلب تأسيس الوكالة «{pendingAgency.name}» قيد المراجعة لدى الإدارة العليا.
          </section>
        )}

        {/* ==================== TAB 1: MY AGENCY ("وكالتي") ==================== */}
        {activeTab === 'my-agency' && myAgency && (
          <div className="space-y-5">
            {/* Agency Summary + Code + Weekly Target */}
            <section className="light-card rounded-3xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
                    <AgencyIcon className="w-3.5 h-3.5" />
                    وكالة معتمدة · ID: {formatShortNumericId(myAgency.agency.id).slice(0, 6)}
                  </span>
                  <h2 className="text-xl sm:text-2xl font-semibold text-slate-900 mt-1.5 break-words">
                    {myAgency.agency.name}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 break-words">{myAgency.agency.description}</p>
                </div>

                <div className="flex flex-col sm:items-end gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500">كود الوكالة الرسمي</span>
                  <div className="flex items-center gap-2">
                    <span
                      dir="ltr"
                      className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 font-mono-num text-sm font-semibold text-amber-900 tracking-wider"
                    >
                      {myAgency.agency.code}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyCode(myAgency.agency.code)}
                      className="emerald-btn min-h-[44px] rounded-xl px-3.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>تم النسخ</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" />
                          <span>نسخ</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* KPI Stats Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
                    <span>عدد المضيفين</span>
                    <Users className="w-4 h-4 text-emerald-600" />
                  </div>
                  <p className="mt-2 text-2xl font-semibold font-mono-num text-slate-900">
                    {myAgency.hosts.length}
                  </p>
                </div>

                <div className="rounded-2xl bg-sky-50 border border-sky-200 p-4">
                  <div className="flex items-center justify-between text-xs text-sky-800 font-semibold">
                    <span>إجمالي التارجت الأسبوعي</span>
                    <Calendar className="w-4 h-4 text-sky-600" />
                  </div>
                  <p className="mt-2 text-2xl font-semibold font-mono-num text-sky-900">
                    <span className="inline-flex items-center gap-1">
                      {myAgency.weeklyAgencyTotalDiamonds.toLocaleString('en-US')}
                      <DiamondIcon className="w-5 h-5" />
                    </span>
                  </p>
                  <p className="mt-1 text-[10px] font-semibold text-sky-700">
                    من هدف أسبوعي {weeklyAgencyTarget.toLocaleString('en-US')} ألماس
                  </p>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-sky-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-500"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (myAgency.weeklyAgencyTotalDiamonds / weeklyAgencyTarget) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-4">
                  <div className="flex items-center justify-between text-xs text-indigo-800 font-semibold">
                    <span>تراكمي ألماس الوكالة</span>
                    <DiamondIcon className="w-4 h-4 text-indigo-600" />
                  </div>
                  <p className="mt-2 text-2xl font-semibold font-mono-num text-indigo-900">
                    <span className="inline-flex items-center gap-1">
                      {myAgency.agency.totalHostDiamonds.toLocaleString('en-US')}
                      <DiamondIcon className="w-5 h-5" />
                    </span>
                  </p>
                </div>

              </div>
            </section>

            {/* Pending Host Applications for this Agency ("بانتظار موافقة الإدارة") */}
            {myAgency.pendingApplications.length > 0 && (
              <section className="light-card rounded-3xl p-5 space-y-3 border border-amber-200 bg-amber-50/40">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm sm:text-base font-semibold text-amber-950 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-600" />
                    <span>طلبات انضمام مضيفين جدد ({myAgency.pendingApplications.length})</span>
                  </h3>
                  <span className="rounded-full bg-amber-100 border border-amber-300 px-3 py-0.5 text-[11px] font-semibold text-amber-800">
                    بانتظار موافقة الإدارة
                  </span>
                </div>

                <div className="space-y-2.5">
                  {myAgency.pendingApplications.map((app) => (
                    <div
                      key={app.id}
                      className="rounded-2xl bg-white border border-amber-200/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <AvatarWithFrame
                          src={app.avatarUrl}
                          alt={app.displayName}
                          frameId={app.frameId}
                          vipTier={getUserVipTierInfo(app as Partial<User>).key}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                            {app.displayName}
                          </p>
                          <p className="text-[11px] text-slate-500 line-clamp-1">{app.bio}</p>
                        </div>
                      </div>
                      <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-semibold text-amber-800 shrink-0 self-start sm:self-center">
                        بانتظار موافقة الإدارة ⏳
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Hosts Directory & Weekly Targets */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <section className="lg:col-span-12 light-card rounded-3xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Award className="w-5 h-5 text-emerald-600" />
                    <span>المضيفون والتارجت الأسبوعي المحقق</span>
                  </h3>
                  <span className="text-xs font-semibold text-slate-500 font-mono-num">
                    {myAgency.hosts.length} مضيف
                  </span>
                </div>

                {myAgency.hosts.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500 space-y-1.5">
                    <p>لا يوجد مضيفون معتمدون في وكالتك حتى الآن.</p>
                    <p className="font-semibold text-emerald-700 font-mono-num">
                      شارك كود ({myAgency.agency.code}) أو رقم الوكالة ليقدّم المضيفون عبر مركز المضيف!
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {myAgency.hosts.map((host) => (
                      <div
                        key={host.id}
                        className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <AvatarWithFrame
                            src={host.avatarUrl}
                            alt={host.displayName}
                            frameId={host.frameId}
                            vipTier={getUserVipTierInfo(host as Partial<User>).key}
                            size="sm"
                            onClick={() => openMiniProfile(host.id, host)}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openMiniProfile(host.id, host)}
                                className="text-sm font-semibold text-slate-900 hover:text-emerald-700 truncate cursor-pointer text-right"
                              >
                                {host.displayName}
                              </button>
                              <VipTierBadge vipTier={getUserVipTierInfo(host as Partial<User>).key} compact />
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                <BadgeCheck className="w-3 h-3" />
                                {host.hostBadge}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-[11px] text-slate-500 font-mono-num mt-0.5">
                              <span>Lv.{host.level}</span>
                              <span>
                                التراكمي: {host.hostDiamondsEarned.toLocaleString('en-US')}{' '}
                                <DiamondIcon className="inline w-3 h-3" />
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-1.5 text-center font-mono-num">
                            <span className="block text-[10px] font-semibold text-sky-700">
                              التارجت الأسبوعي
                            </span>
                            <span className="text-sm font-semibold text-sky-900">
                              {host.weeklyDiamonds.toLocaleString('en-US')}{' '}
                              <DiamondIcon className="inline w-3.5 h-3.5" />
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/messages?to=${host.id}`)}
                            className="min-h-[44px] rounded-xl border border-slate-200 bg-white hover:border-emerald-400 px-3 text-xs font-semibold text-slate-700 flex items-center gap-1 cursor-pointer"
                          >
                            <MessageCircleHeart className="w-3.5 h-3.5 text-emerald-600" />
                            <span>مراسلة</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

            </div>
          </div>
        )}

        {/* Official agency request state is read from Supabase, never local storage. */}
        {activeTab === 'my-agency' && !myAgency && (
          officialAgencyStatus === 'pending' ? (
            <section className="light-card rounded-3xl border border-amber-300 bg-gradient-to-br from-amber-50 to-white p-6 text-center shadow-sm">
              <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-2xl">
                ⏳
              </span>
              <h2 className="mt-3 text-lg font-semibold text-slate-900">
                طلبك لإنشاء وكالة رسمية قيد المراجعة
              </h2>
              <span className="mt-2 inline-flex rounded-full border border-amber-300 bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
                بانتظار موافقة الإدارة العليا ⏳
              </span>
              {officialAgencyRequest && (
                <>
                  <p className="mt-3 text-sm font-semibold text-slate-700">
                    {officialAgencyRequest.agencyName}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    أُرسل الطلب في{' '}
                    {new Date(officialAgencyRequest.createdAt).toLocaleDateString('ar')}
                  </p>
                </>
              )}
              <button
                type="button"
                disabled={cancellingOfficialRequest}
                onClick={() => void handleCancelOfficialRequest()}
                className="mt-5 min-h-11 rounded-xl border border-rose-200 bg-rose-50 px-5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-60"
              >
                {cancellingOfficialRequest ? 'جارٍ إلغاء الطلب...' : 'إلغاء الطلب'}
              </button>
            </section>
          ) : officialAgencyStatus === 'suspended' ? (
            <section className="light-card rounded-3xl border border-rose-200 bg-rose-50 p-6 text-center">
              <h2 className="text-lg font-semibold text-rose-900">وكالتك الرسمية معلّقة حالياً</h2>
              <p className="mt-2 text-sm text-rose-800">
                يرجى التواصل مع الإدارة العليا لمراجعة حالة الوكالة.
              </p>
            </section>
          ) : officialAgencyStatus === 'approved' ? (
            <section className="light-card rounded-3xl p-6 text-center">
              <h2 className="text-lg font-semibold text-slate-900">
                أنت عضو في وكالة معتمدة{joinedAgency ? `: ${joinedAgency.name}` : ''}
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                يمكنك متابعة بيانات عضويتك من مركز المضيف.
              </p>
              <button
                type="button"
                onClick={() => navigate('/agency?tab=host-center')}
                className="gold-btn mt-4 min-h-11 rounded-xl px-5 text-xs font-semibold"
              >
                فتح مركز المضيف
              </button>
            </section>
          ) : (
            <form
              onSubmit={(event) => void handleSubmitOfficialRequest(event)}
              className="light-card mx-auto w-full max-w-2xl rounded-3xl p-5 sm:p-6"
            >
              <div className="mb-4 flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                  <AgencyIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">طلب إنشاء وكالة رسمية</h2>
                  <p className="text-xs text-slate-500">
                    أرسل بيانات الوكالة للمراجعة من الإدارة العليا.
                  </p>
                </div>
              </div>
              <div className="space-y-3">
                <label className="block text-xs font-semibold text-slate-700">
                  اسم الوكالة
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={48}
                    value={officialAgencyForm.agencyName}
                    onChange={(event) =>
                      setOfficialAgencyForm((form) => ({
                        ...form,
                        agencyName: event.target.value,
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  نبذة عن الوكالة
                  <textarea
                    required
                    maxLength={500}
                    rows={4}
                    value={officialAgencyForm.description}
                    onChange={(event) =>
                      setOfficialAgencyForm((form) => ({
                        ...form,
                        description: event.target.value,
                      }))
                    }
                    className="mt-1 w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  واتساب أو وسيلة التواصل
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={officialAgencyForm.whatsappOrContact}
                    onChange={(event) =>
                      setOfficialAgencyForm((form) => ({
                        ...form,
                        whatsappOrContact: event.target.value,
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={submittingOfficialRequest}
                className="emerald-btn mt-4 min-h-11 w-full rounded-xl text-sm font-semibold disabled:opacity-60"
              >
                {submittingOfficialRequest ? 'جارٍ إرسال الطلب...' : 'إرسال طلب إنشاء وكالة'}
              </button>
            </form>
          )
        )}

        {/* ==================== TAB 2: HOST CENTER ("مركز المضيف") ==================== */}
        {activeTab === 'host-center' && (
          <div className="space-y-5">
            {/* Joined Agency Status Card */}
            {joinedAgency && (
              <section className="light-card rounded-3xl p-5 sm:p-6 border border-emerald-200 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                      <BadgeCheck className="w-4 h-4 text-emerald-600" />
                      <span>{user?.hostBadge || 'مضيف رسمي معتمد'}</span>
                    </div>
                    <h2 className="text-lg sm:text-xl font-semibold text-slate-900">
                      أنت مضيف معتمد في وكالة: {joinedAgency.name}
                    </h2>
                    <p className="text-xs text-slate-600">
                      مدير الوكالة: <span className="font-semibold text-slate-900">{joinedAgency.ownerName}</span> · الكود:{' '}
                      <span className="font-mono-num font-semibold text-emerald-700">{joinedAgency.code}</span>
                    </p>
                  </div>

                  <div className="rounded-2xl bg-sky-50 border border-sky-200 px-5 py-3 text-center">
                    <span className="block text-[11px] font-semibold text-sky-700">أرباحي كمضيف</span>
                    <span className="text-xl font-semibold font-mono-num text-sky-900">
                      {(user?.hostDiamondsEarned ?? 0).toLocaleString('en-US')}{' '}
                      <DiamondIcon className="inline w-4 h-4" />
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className="emerald-btn min-h-[44px] rounded-xl px-4 text-xs font-semibold cursor-pointer"
                  >
                    الدخول للغرف الصوتية
                  </button>
                  <button
                    type="button"
                    onClick={handleLeaveAgency}
                    className="min-h-[44px] rounded-xl px-4 text-xs font-semibold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer"
                  >
                    مغادرة الوكالة
                  </button>
                </div>
              </section>
            )}

            {/* Host Join Application Form */}
            {!myAgency && !joinedAgency && (
              <form
                onSubmit={handleSubmitJoinApplication}
                className="light-card rounded-3xl p-5 sm:p-6 space-y-4"
              >
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-violet-100 border border-violet-200 flex items-center justify-center text-violet-700 shrink-0">
                    <MicIcon className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                      طلب الانضمام إلى وكالة كمضيف رسمي
                    </h2>
                    <p className="text-xs text-slate-500">
                      أدخل رقم الوكالة (ID) أو كودها لعرض اسمها والتحقق منه فوراً، ثم أرسل نبذتك لموافقة الإدارة.
                    </p>
                  </div>
                </div>

                {/* Agency ID / Code Input + Live Lookup */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    رقم الوكالة أو الكود (مثال: SADA-1000)
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={agencyInput}
                      onChange={(e) => setAgencyInput(e.target.value)}
                      placeholder="SADA-1000 أو رقم الوكالة..."
                      className="w-full rounded-2xl bg-slate-50 border border-slate-200 pr-10 pl-4 py-3 text-sm font-mono-num text-slate-900 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  {/* Live Verified Agency Preview */}
                  {agencyInput.trim() && (
                    <div
                      className={`rounded-2xl p-3.5 border text-xs ${
                        lookingUp
                          ? 'bg-slate-50 border-slate-200 text-slate-500'
                          : lookedUpAgency
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      {lookingUp ? (
                        <span>جارٍ البحث عن الوكالة...</span>
                      ) : lookedUpAgency ? (
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-sm text-emerald-900">
                              ✓ تم العثور على الوكالة: {lookedUpAgency.name}
                            </p>
                            <p className="text-[11px] text-emerald-700 mt-0.5">
                              الوكيل المسؤول: {lookedUpAgency.ownerName} · الكود:{' '}
                              <span className="font-mono-num font-semibold">{lookedUpAgency.code}</span>
                            </p>
                          </div>
                          <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                            {lookedUpAgency.hostIds.length} مضيف
                          </span>
                        </div>
                      ) : (
                        <span>لم يتم العثور على وكالة مسجلة بهذا الرقم أو الكود.</span>
                      )}
                    </div>
                  )}

                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    نبذة المضيف وخبرتك الصوتية
                  </label>
                  <textarea
                    rows={3}
                    required
                    minLength={5}
                    value={hostBio}
                    onChange={(e) => setHostBio(e.target.value)}
                    placeholder="اكتب نبذة مختصرة عن مواهبك الصوتية وأوقات تواجدك للانضمام للوكالة..."
                    className="w-full rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingApp || !lookedUpAgency}
                  className="emerald-btn w-full min-h-[46px] rounded-2xl text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {submittingApp ? 'جارٍ إرسال الطلب...' : 'انضمام للوكالة'}
                </button>
              </form>
            )}

            {!myAgency && !joinedAgency && data.publicAgencies.length > 0 && (
              <section className="light-card rounded-3xl p-5 space-y-3">
                <h3 className="text-base font-semibold text-slate-900">
                  الوكالات المعتمدة للانضمام
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {data.publicAgencies.map((agency) => (
                    <button
                      key={agency.id}
                      type="button"
                      onClick={() => {
                        setAgencyInput(agency.code);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="rounded-2xl border border-amber-200 bg-gradient-to-br from-slate-950 to-slate-800 p-4 text-right text-white hover:border-amber-400"
                    >
                      <span className="block font-semibold">{agency.name}</span>
                      <span className="mt-1 block text-xs text-slate-300">
                        {agency.description}
                      </span>
                      <span
                        dir="ltr"
                        className="mt-2 inline-block font-mono-num text-xs font-semibold text-amber-300"
                      >
                        {agency.code} · {agency.hostCount} مضيف
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* User's Submitted Applications History */}
            {myApplications.length > 0 && (
              <section className="light-card rounded-3xl p-5 space-y-3">
                <h3 className="text-sm sm:text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-600" />
                  <span>حالة طلبات الانضمام للوكالات</span>
                </h3>
                <div className="space-y-2.5">
                  {myApplications.map((app) => (
                    <div
                      key={app.id}
                      className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          وكالة: {app.agencyName}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{app.bio}</p>
                        <p className="text-[10px] text-slate-400 font-mono-num mt-1">
                          {new Date(app.createdAt).toLocaleString('ar-EG')}
                        </p>
                      </div>

                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold shrink-0 self-start sm:self-center border ${
                          app.status === 'approved'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : app.status === 'rejected'
                            ? 'bg-rose-50 border-rose-200 text-rose-700'
                            : 'bg-amber-50 border-amber-200 text-amber-800'
                        }`}
                      >
                        {app.status === 'approved'
                          ? 'مقبول ومعتمد ✓'
                          : app.status === 'rejected'
                          ? 'مرفوض'
                          : 'بانتظار موافقة الإدارة'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

          </div>
        )}
      </div>
    </div>
  );
};
