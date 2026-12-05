import React, { useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { useActiveRoom } from '../context/ActiveRoomContext';
import { useAuth } from '../context/AuthContext';
import { genId } from '../lib/sadaCatalog';
import { getUserPublicProfileFromSupabase } from '../lib/sadaAuth';
import {
  getPendingCpRequestsForUser,
  respondToCpRequest,
  type CpLink,
} from '../lib/sadaCpService';
import { supabase } from '../lib/supabase';
import type { User } from '../types';
import { AvatarWithFrame } from './AvatarWithFrame';

export const CpRequestListener: React.FC = () => {
  const { user } = useAuth();
  const { activeRoomId } = useActiveRoom();
  const [requests, setRequests] = useState<CpLink[]>([]);
  const [sender, setSender] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.id) {
      setRequests([]);
      return;
    }
    let active = true;
    const loadRequests = async () => {
      const incoming = await getPendingCpRequestsForUser(user.id);
      if (active) {
        setRequests((current) => {
          const byId = new Map(current.map((request) => [request.id, request]));
          incoming.forEach((request) => byId.set(request.id, request));
          return Array.from(byId.values());
        });
      }
    };
    void loadRequests().catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : 'تعذّر تحميل طلبات CP.');
    });

    const channel = supabase
      .channel(`sada-cp-requests-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'sada_cp_links',
          filter: `user2_id=eq.${user.id}`,
        },
        (payload) => {
          const request = payload.new as CpLink;
          if (request.status === 'pending') {
            setRequests((current) =>
              current.some((existing) => existing.id === request.id)
                ? current
                : [request, ...current]
            );
          }
        }
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [user?.id]);

  const request = requests[0] || null;
  useEffect(() => {
    if (!request) {
      setSender(null);
      return;
    }
    let active = true;
    void getUserPublicProfileFromSupabase(request.user1_id)
      .then((profile) => {
        if (active) setSender(profile);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'تعذّر تحميل بيانات المرسل.');
      });
    return () => {
      active = false;
    };
  }, [request]);

  const handleResponse = async (accept: boolean) => {
    if (!request || !user) return;
    setBusy(true);
    setError(null);
    try {
      const link = await respondToCpRequest(request.id, accept);
      setRequests((current) => current.filter((item) => item.id !== request.id));
      const announcementRoomId = link?.room_id || activeRoomId;
      if (accept && link && announcementRoomId) {
        const now = new Date().toISOString();
        const firstName = sender?.displayName || 'الطرف الأول';
        const message = `تهانينا! ارتبط ${firstName} تم مسح الدردشة ${user.displayName} رسمياً كـ CP!`;
        const { error: announcementError } = await supabase.from('sada_room_messages').insert({
          id: genId('msg'),
          room_id: announcementRoomId,
          user_id: user.id,
          display_name: user.displayName,
          level: user.level,
          is_admin: user.is_admin,
          text: message,
          type: 'system',
          timestamp: now,
        });
        if (announcementError) {
          setError(`تم الارتباط، لكن تعذّر نشر الإعلان في الغرفة: ${announcementError.message}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر الرد على طلب CP.');
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;
  if (!request) {
    return error ? (
      <div role="alert" className="fixed inset-x-3 top-3 z-[190] mx-auto max-w-md rounded-xl border border-rose-300/50 bg-slate-950/95 px-4 py-3 text-xs font-semibold text-rose-200 shadow-xl">
        تعذّر إكمال إجراء CP: {error}
        <button type="button" onClick={() => setError(null)} className="mr-3 underline">إغلاق</button>
      </div>
    ) : null;
  }

  return (
    <div className="fixed inset-0 z-[190] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="cp-request-title"
        className="w-full max-w-sm overflow-hidden rounded-[28px] border border-pink-200/50 bg-gradient-to-br from-[#35172c] via-[#181426] to-[#0d1220] p-5 text-center text-white shadow-[0_0_50px_rgba(236,72,153,0.3)]"
      >
        <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full border border-pink-200/50 bg-pink-400/15 text-3xl shadow-[0_0_24px_rgba(244,114,182,0.35)]">
          <Heart className="h-8 w-8 fill-pink-300 text-pink-200" />
        </div>
        <h2 id="cp-request-title" className="text-lg font-semibold text-pink-100">
          طلب ارتباط CP من {sender?.displayName || '...'}
        </h2>
        <p className="mt-2 text-xs leading-6 text-slate-300">
          هل ترغب بقبول الارتباط؟ ستتراكم نقاط ومستويات CP مع تبادل هدايا CP.
        </p>
        {sender && (
          <div className="mt-4 flex items-center justify-center gap-2 text-sm font-semibold">
            <AvatarWithFrame src={sender.avatarUrl} alt={sender.displayName} frameId={sender.frameId} size="sm" />
            <span>{sender.displayName}</span>
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-xs font-semibold text-rose-300">{error}</p>}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy || !sender}
            onClick={() => void handleResponse(true)}
            className="min-h-11 rounded-2xl bg-gradient-to-r from-pink-300 via-rose-400 to-amber-300 px-3 text-xs font-semibold text-slate-950 shadow-lg disabled:opacity-50"
          >
            {busy ? 'جارٍ التنفيذ...' : 'قبول الارتباط تم مسح الدردشة'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResponse(false)}
            className="min-h-11 rounded-2xl border border-white/15 bg-white/10 px-3 text-xs font-semibold text-white disabled:opacity-50"
          >
            رفض
          </button>
        </div>
      </section>
    </div>
  );
};
