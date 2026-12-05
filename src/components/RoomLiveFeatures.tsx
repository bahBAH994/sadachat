import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Heart, Music, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { trackRoomMinute } from '../lib/sadaEngagementService';
import { supabase } from '../lib/supabase';
import type { User } from '../types';

interface RoomLiveFeaturesProps {
  roomId: string;
  roomContainerRef: React.RefObject<HTMLDivElement | null>;
  sendChat: (message: string) => Promise<void>;
  user: User | null;
  likesResetVersion: number;
  onOpenMusic: () => void;
}

interface TreasureRound {
  id: string;
  roomId: string;
  creatorId: string;
  totalCoins: number;
  remainingCoins: number;
  maxWinners: number;
  claimsCount: number;
  startsAt: string;
  endsAt: string;
  status: string;
}

interface TapParticle {
  id: string;
  emoji: string;
  x: number;
  y: number;
}

function mapTreasureRound(value: unknown): TreasureRound | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (!row.id || !row.room_id) return null;
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    creatorId: String(row.creator_id || ''),
    totalCoins: Number(row.total_coins || 0),
    remainingCoins: Number(row.remaining_coins || 0),
    maxWinners: Number(row.max_winners || 5),
    claimsCount: Number(row.claims_count || 0),
    startsAt: String(row.starts_at || ''),
    endsAt: String(row.ends_at || ''),
    status: String(row.status || 'open'),
  };
}

export const RoomLiveFeatures: React.FC<RoomLiveFeaturesProps> = ({
  roomId,
  roomContainerRef,
  sendChat,
  user,
  likesResetVersion,
  onOpenMusic,
}) => {
  const { refreshUser } = useAuth();
  const [treasure, setTreasure] = useState<TreasureRound | null>(null);
  const [now, setNow] = useState(Date.now());
  const [likes, setLikes] = useState(0);
  const [showTreasureSetup, setShowTreasureSetup] = useState(false);
  const [amount, setAmount] = useState(500);
  const [winners, setWinners] = useState(5);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [particles, setParticles] = useState<TapParticle[]>([]);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastTapRef = useRef(0);
  const trackingErrorShownRef = useRef(false);

  const flash = useCallback((text: string) => {
    setMessage(text);
    window.setTimeout(() => setMessage(null), 3000);
  }, []);

  const addParticle = useCallback((x: number, y: number, emoji?: string) => {
    const item: TapParticle = {
      id: `${Date.now()}-${Math.random()}`,
      emoji: emoji || (Math.random() > 0.3 ? 'تم مسح الدردشة' : '⭐'),
      x,
      y,
    };
    setParticles((items) => [...items.slice(-15), item]);
    window.setTimeout(() => {
      setParticles((items) => items.filter((particle) => particle.id !== item.id));
    }, 1400);
    return item;
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void supabase.rpc('sada_get_active_room_treasure', {
      p_room_id: roomId,
      p_user_id: user.id,
    })
      .then(({ data, error }) => {
        if (error) throw new Error(error.message);
        if (active) setTreasure(mapTreasureRound(data));
      })
      .catch((error: unknown) => {
        if (active) flash(error instanceof Error ? error.message : 'تعذّر تحميل صندوق الكنز.');
      });
    void supabase.from('sada_rooms').select('likes_count').eq('id', roomId).maybeSingle()
      .then(({ data, error }) => {
        if (error) throw new Error(error.message);
        if (active && data) setLikes(Number(data.likes_count || 0));
      })
      .catch((error: unknown) => {
        if (active) flash(error instanceof Error ? error.message : 'تعذّر تحميل إعجابات الغرفة.');
      });

    const channel = supabase
      .channel(`sada-room-live-${roomId}`)
      .on('broadcast', { event: 'room:treasure' }, ({ payload }) => {
        const event = payload as {
          type?: string;
          round?: unknown;
          displayName?: string;
          coins?: number;
          treasureId?: string;
          claimsCount?: number;
          maxWinners?: number;
        } | null;
        if (event?.type === 'created') {
          setTreasure(mapTreasureRound(event.round));
          flash('وصل صندوق كنز جديد إلى الغرفة!');
        } else if (event?.type === 'claimed') {
          setTreasure((current) => {
            if (current?.id !== event.treasureId) return current;
            const count = Number(event.claimsCount || current.claimsCount);
            return count >= Number(event.maxWinners || current.maxWinners)
              ? null
              : { ...current, claimsCount: count };
          });
          flash(`تم مسح الدردشة ${event.displayName || 'أحد الحاضرين'} فاز بـ ${Number(event.coins || 0).toLocaleString('en-US')} كوينز!`);
        } else if (event?.type === 'closed') {
          setTreasure((current) => current?.id === event.treasureId ? null : current);
        }
      })
      .on('broadcast', { event: 'room:like' }, ({ payload }) => {
        const event = payload as { x?: number; y?: number; count?: number } | null;
        if (!event) return;
        if (Number.isFinite(event.count)) setLikes(Number(event.count));
        addParticle(Number(event.x ?? 0.5), Number(event.y ?? 0.5));
      })
      .on('broadcast', { event: 'room:likes-reset' }, () => {
        setLikes(0);
      })
      .subscribe();
    channelRef.current = channel;

    return () => {
      active = false;
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId, flash, addParticle, user?.id]);

  useEffect(() => {
    if (likesResetVersion === 0) return;
    setLikes(0);
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({
      type: 'broadcast',
      event: 'room:likes-reset',
      payload: {},
    }).then((status) => {
      if (status !== 'ok') flash('تم تصفير الإعجابات، لكن تعذّر تحديث العداد لدى الحاضرين.');
    }).catch((error: unknown) => {
      flash(error instanceof Error ? error.message : 'تعذّر بث تصفير الإعجابات.');
    });
  }, [likesResetVersion, flash]);

  useEffect(() => {
    if (!user?.id) return;
    const heartbeat = window.setInterval(() => {
      void trackRoomMinute(user.id, roomId).catch((error: unknown) => {
        if (!trackingErrorShownRef.current) {
          trackingErrorShownRef.current = true;
          flash(error instanceof Error ? error.message : 'تعذّر تحديث مهمة البقاء في الغرفة.');
        }
      });
    }, 60_000);
    return () => window.clearInterval(heartbeat);
  }, [roomId, user?.id, flash]);

  const tapLike = useCallback(async (x: number, y: number) => {
    if (!user) return;
    addParticle(x, y);
    const nowTime = Date.now();
    if (nowTime - lastTapRef.current < 650) return;
    lastTapRef.current = nowTime;
    const { data, error } = await supabase.rpc('sada_like_room', {
      p_room_id: roomId,
      p_user_id: user.id,
    });
    if (error) {
      flash(error.message);
      return;
    }
    const count = Number(data || 0);
    setLikes(count);
    const channel = channelRef.current;
    if (channel) {
      const status = await channel.send({
        type: 'broadcast',
        event: 'room:like',
        payload: { count, x, y },
      });
      if (status !== 'ok') flash('تم تسجيل الإعجاب لكن تعذّر بث التأثير للغرفة.');
    }
  }, [user, roomId, addParticle, flash]);

  useEffect(() => {
    const container = roomContainerRef.current;
    if (!container) return;
    const handlePointerUp = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('button,input,textarea,a,header,footer,[role="button"],[data-room-tap-ignore]')) return;
      const rect = container.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      void tapLike(x, y);
    };
    container.addEventListener('pointerup', handlePointerUp);
    return () => container.removeEventListener('pointerup', handlePointerUp);
  }, [roomContainerRef, tapLike]);

  const createTreasure = async () => {
    if (!user) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('sada_create_room_treasure', {
        p_room_id: roomId,
        p_creator_id: user.id,
        p_total_coins: amount,
        p_max_winners: winners,
      });
      if (error) throw new Error(error.message);
      const next = mapTreasureRound(data);
      if (!next) throw new Error('تعذّر قراءة بيانات صندوق الكنز.');
      setTreasure(next);
      setShowTreasureSetup(false);
      await refreshUser();
      const status = await channelRef.current?.send({
        type: 'broadcast',
        event: 'room:treasure',
        payload: { type: 'created', round: data },
      });
      if (status && status !== 'ok') flash('أُطلق الصندوق، لكن تعذّر إظهاره للحاضرين.');
    } catch (error) {
      flash(error instanceof Error ? error.message : 'تعذّر إطلاق صندوق الكنز.');
    } finally {
      setBusy(false);
    }
  };

  const claimTreasure = async () => {
    if (!user || !treasure) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('sada_claim_room_treasure', {
        p_treasure_id: treasure.id,
        p_user_id: user.id,
      });
      if (error) throw new Error(error.message);
      const result = data as {
        coins?: number;
        display_name?: string;
        claims_count?: number;
        max_winners?: number;
        expired?: boolean;
      };
      if (result.expired) {
        setTreasure(null);
        flash('انتهى وقت الصندوق وتمت إعادة الرصيد المتبقي إلى صاحبه.');
        return;
      }
      if (!result.coins || !result.display_name || !result.claims_count) {
        throw new Error('تعذّر قراءة نتيجة صندوق الكنز.');
      }
      setTreasure((current) =>
        current?.id === treasure.id && result.claims_count! < (result.max_winners || current.maxWinners)
          ? { ...current, claimsCount: result.claims_count }
          : null
      );
      await refreshUser();
      const status = await channelRef.current?.send({
        type: 'broadcast',
        event: 'room:treasure',
        payload: {
          type: 'claimed',
          treasureId: treasure.id,
          displayName: result.display_name,
          coins: result.coins,
          claimsCount: result.claims_count,
          maxWinners: result.max_winners,
        },
      });
      if (status && status !== 'ok') flash('استلمت جائزتك، لكن تعذّر إعلانها فوراً.');
      await sendChat(`تم مسح الدردشة ${result.display_name} اقتنص ${result.coins.toLocaleString('en-US')} كوينز من صندوق الكنز!`).catch(() => {
        flash('وصلت جائزتك، لكن تعذّر نشر إعلانها في الدردشة.');
      });
    } catch (error) {
      flash(error instanceof Error ? error.message : 'تعذّر استلام الصندوق.');
    } finally {
      setBusy(false);
    }
  };

  const countdown = treasure ? Math.max(0, Math.ceil((new Date(treasure.startsAt).getTime() - now) / 1000)) : 0;
  const remaining = treasure ? Math.max(0, Math.ceil((new Date(treasure.endsAt).getTime() - now) / 1000)) : 0;

  return (
    <>
      <div className="pointer-events-none fixed inset-0 z-[65] overflow-hidden" aria-hidden="true">
        <AnimatePresence>
          {particles.map((particle) => (
            <motion.span
              key={particle.id}
              initial={{ opacity: 0.95, y: 0, scale: 0.55, rotate: -10 }}
              animate={{ opacity: 0, y: -110, scale: 1.35, rotate: 18 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1.25, ease: 'easeOut' }}
              className="absolute text-2xl drop-shadow-[0_0_10px_rgba(253,224,71,.75)]"
              style={{ left: `${particle.x * 100}%`, top: `${particle.y * 100}%` }}
            >
              {particle.emoji}
            </motion.span>
          ))}
        </AnimatePresence>
      </div>

      <div data-room-tap-ignore className="flex shrink-0 items-center justify-center gap-2 py-0.5">
        <button type="button" onClick={onOpenMusic} title="الموسيقى" aria-label="الموسيقى" className="grid h-8 w-8 place-items-center rounded-full border border-purple-300/40 bg-purple-950/70 text-pink-200 hover:bg-purple-900/80">
          <Music className="h-4 w-4" />
        </button>
        {!treasure ? (
          <button type="button" onClick={() => setShowTreasureSetup(true)} title="صندوق الكنز" aria-label="صندوق الكنز" className="grid h-8 w-8 place-items-center rounded-full border border-amber-200/45 bg-gradient-to-br from-amber-300 to-amber-600 text-lg shadow-[0_0_16px_rgba(245,158,11,.35)]">
            تم مسح الدردشة
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || countdown > 0 || remaining <= 0}
            onClick={() => void claimTreasure()}
            title={countdown > 0 ? `يفتح بعد ${countdown} ثانية` : remaining > 0 ? `${treasure.remainingCoins.toLocaleString('en-US')} كوين · ${treasure.maxWinners - treasure.claimsCount} فائز` : 'انتهى الوقت'}
            aria-label="استلام من صندوق الكنز"
            className="grid h-8 w-8 place-items-center rounded-full border border-amber-100/70 bg-gradient-to-br from-[#FFF4B0] via-[#E9AD29] to-[#9E5D08] text-lg text-[#261500] shadow-[0_0_20px_rgba(245,158,11,.55)] transition hover:scale-105 disabled:opacity-70"
          >
            تم مسح الدردشة
          </button>
        )}
        <div className="flex h-8 items-center gap-1 rounded-full border border-rose-200/20 bg-slate-950/75 px-2 text-rose-200 shadow-lg" aria-label={`إعجابات الغرفة: ${likes.toLocaleString('en-US')}`}>
          <Heart className="h-4 w-4 fill-current" />
          <span className="font-mono-num text-xs font-semibold">{likes.toLocaleString('en-US')}</span>
        </div>
      </div>

      <AnimatePresence>
        {message && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="pointer-events-none fixed bottom-28 left-1/2 z-[100] -translate-x-1/2 rounded-full border border-amber-200/20 bg-slate-950/90 px-4 py-2 text-center text-xs font-semibold text-amber-100 shadow-xl"
            role="status"
          >
            {message}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showTreasureSetup && (
          <motion.div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowTreasureSetup(false)}>
            <motion.section role="dialog" aria-modal="true" aria-labelledby="treasure-setup-title" dir="rtl" data-room-tap-ignore className="w-full max-w-sm rounded-3xl border border-amber-300/30 bg-[#101522] p-5 text-white shadow-2xl" initial={{ y: 12, scale: 0.97 }} animate={{ y: 0, scale: 1 }} exit={{ y: 12, scale: 0.97 }} onClick={(event) => event.stopPropagation()}>
              <div className="mb-4 flex items-center justify-between">
                <div><p className="text-[10px] font-semibold text-amber-300">مغامرة الغرفة</p><h2 id="treasure-setup-title" className="text-lg font-semibold">أطلق صندوق الكنز</h2></div>
                <button type="button" onClick={() => setShowTreasureSetup(false)} aria-label="إغلاق" className="rounded-full bg-white/5 p-2"><X className="h-4 w-4" /></button>
              </div>
              <p className="mb-2 text-xs text-slate-400">اختر مبلغ الجائزة؛ يُخصم كاملاً من رصيدك ويُوزع عشوائياً على الأسرع.</p>
              <div className="grid grid-cols-2 gap-2">
                {[500, 1000].map((coins) => (
                  <button key={coins} type="button" onClick={() => setAmount(coins)} className={`rounded-2xl border px-3 py-3 text-sm font-semibold ${amount === coins ? 'border-amber-200 bg-amber-300 text-slate-950' : 'border-white/10 bg-white/5 text-white'}`}>
                    {coins.toLocaleString('en-US')} تم مسح الدردشة
                  </button>
                ))}
              </div>
              <p className="mb-2 mt-4 text-xs font-semibold text-slate-300">عدد الفائزين</p>
              <div className="grid grid-cols-2 gap-2">
                {[5, 10].map((count) => (
                  <button key={count} type="button" onClick={() => setWinners(count)} className={`rounded-2xl border px-3 py-2.5 text-xs font-semibold ${winners === count ? 'border-amber-200/70 bg-amber-300/15 text-amber-100' : 'border-white/10 bg-white/5 text-slate-300'}`}>
                    {count} فائزين
                  </button>
                ))}
              </div>
              <button type="button" disabled={busy} onClick={() => void createTreasure()} className="gold-btn mt-4 min-h-12 w-full rounded-2xl text-sm font-semibold disabled:opacity-50">
                {busy ? 'جارٍ إطلاق الصندوق...' : `إطلاق مقابل ${amount.toLocaleString('en-US')} كوين`}
              </button>
              <p className="mt-2 text-center text-[10px] text-slate-500">يظهر الصندوق بعد 3 ثوانٍ ويبقى متاحاً 45 ثانية.</p>
            </motion.section>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
