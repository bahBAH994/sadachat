import React, { useCallback, useEffect, useState } from 'react';
import { Heart, Unlink } from 'lucide-react';
import { AvatarWithFrame } from './AvatarWithFrame';
import { useAuth } from '../context/AuthContext';
import { getUserPublicProfileFromSupabase } from '../lib/sadaAuth';
import {
  disconnectCpLink,
  getActiveCpLinkForUser,
  type CpLink,
} from '../lib/sadaCpService';
import { supabase } from '../lib/supabase';
import type { User } from '../types';

interface CpRelationshipCardProps {
  userId: string;
  theme?: 'dark' | 'light';
}

export const CpRelationshipCard: React.FC<CpRelationshipCardProps> = ({
  userId,
  theme = 'dark',
}) => {
  const { user: currentUser } = useAuth();
  const [link, setLink] = useState<CpLink | null>(null);
  const [partner, setPartner] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLink = useCallback(async () => {
    if (!userId) return;
    const activeLink = await getActiveCpLinkForUser(userId);
    setLink(activeLink);
    if (!activeLink) {
      setPartner(null);
      return;
    }
    const partnerId =
      activeLink.user1_id === userId ? activeLink.user2_id : activeLink.user1_id;
    setPartner(await getUserPublicProfileFromSupabase(partnerId));
  }, [userId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void loadLink()
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'تعذّر تحميل ارتباط CP.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const channel = supabase
      .channel(`sada-cp-profile-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_cp_links', filter: `user1_id=eq.${userId}` },
        () => void loadLink().catch((err: unknown) => {
          if (active) setError(err instanceof Error ? err.message : 'تعذّر تحديث ارتباط CP.');
        })
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_cp_links', filter: `user2_id=eq.${userId}` },
        () => void loadLink().catch((err: unknown) => {
          if (active) setError(err instanceof Error ? err.message : 'تعذّر تحديث ارتباط CP.');
        })
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [loadLink, userId]);

  const handleDisconnect = async () => {
    if (
      !link ||
      (currentUser?.id !== link.user1_id && currentUser?.id !== link.user2_id)
    ) return;
    setBusy(true);
    setError(null);
    try {
      await disconnectCpLink(link.id);
      setLink(null);
      setPartner(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر فك ارتباط CP.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;
  if (error && (!link || !partner)) {
    return <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>;
  }
  if (!link || !partner) return null;
  const isDark = theme === 'dark';
  const level = Math.floor(Number(link.cp_points) / 1000) + 1;

  return (
    <section
      aria-label="شريك CP"
      className={`rounded-3xl border p-4 shadow-lg ${
        isDark
          ? 'border-pink-300/25 bg-gradient-to-br from-[#271526] via-[#171522] to-[#101522] text-white'
          : 'border-pink-200 bg-gradient-to-br from-pink-50 via-white to-rose-50 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-pink-100' : 'text-pink-800'}`}>
          <Heart className="h-4 w-4 fill-current" />
          شريك الحياة / CP
        </h2>
        {(currentUser?.id === link.user1_id || currentUser?.id === link.user2_id) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDisconnect()}
            className={`inline-flex min-h-8 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-semibold disabled:opacity-50 ${
              isDark
                ? 'border-rose-300/25 bg-rose-500/10 text-rose-200'
                : 'border-rose-200 bg-white text-rose-700'
            }`}
          >
            <Unlink className="h-3.5 w-3.5" />
            {busy ? 'جارٍ الفك...' : 'فك الارتباط'}
          </button>
        )}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <AvatarWithFrame
          src={partner.avatarUrl}
          alt={partner.displayName}
          frameId={partner.frameId}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{partner.displayName}</p>
          <p className={`mt-0.5 text-xs font-semibold ${isDark ? 'text-pink-200/80' : 'text-pink-700'}`}>
            تم مسح الدردشة المستوى {level} · {Number(link.cp_points).toLocaleString('en-US')} نقطة
          </p>
        </div>
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-500">{error}</p>}
    </section>
  );
};
