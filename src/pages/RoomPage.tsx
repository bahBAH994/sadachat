import { Keyboard } from '@capacitor/keyboard';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Ban,
  Check,
  Copy,
  Heart,
  Lock,
  Mail,
  MessageSquareText,
  MicOff,
  Minimize2,
  Music,
  Plus,
  Send,
  Shield,
  Smile,
  SmilePlus,
  Trash2,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CoinIcon,
  CrownIcon,
  DiamondIcon,
  GiftIcon,
  InboxIcon,
  MicIcon,
  SettingsIcon,
  TrophyIcon,
  WheelIcon,
} from '../components/AppIcons';
import { MessagesPage } from './MessagesPage';
import { useAuth } from '../context/AuthContext';
import { useActiveRoom } from '../context/ActiveRoomContext';
import { useMiniProfile } from '../context/MiniProfileContext';
import { resolveAsset } from '../lib/assets';
import {
  ROOM_REACTION_EMOJIS,
  formatCompactMetric,
  isSuperAdminUser,
  getUserVipTierInfo,
  parseVipTierKey,
} from '../lib/sadaCatalog';
import { getPlatformState } from '../lib/sadaMappers';
import {
  getUserGiftLevelsFromSupabase,
  toggleFollowAgencyInSupabase,
} from '../lib/sadaSocialService';
import {
  canClearRoomChatFromData,
  getRoomExtrasFromSupabase,
  isRoomAgencyOwnerOrHostFromData,
  isRoomOrAgencyOwnerFromData,
} from '../lib/sadaRoomsService';
import {
  getEquippedChatBubbles,
  getEquippedRoomBackground,
  type EquippedStoreAsset,
} from '../lib/sadaStoreService';
import {
  getMicReactions,
  type MicReaction,
} from '../lib/sadaMicReactionService';
import type { GiftItem, RoomMessage, RoomSeat, User, VipTierKey } from '../types';
import type {
  RoomSeatEmojiEvent,
  SeatGiftReactionEvent,
} from '../context/ActiveRoomContext';
import { AvatarWithFrame, VipTierBadge, VipUserName } from '../components/AvatarWithFrame';
import { GenderBadge } from '../components/GenderBadge';
import { DragonCinemaOverlay } from '../components/DragonCinemaOverlay';
import { DragonStageBackdrop } from '../components/DragonStageBackdrop';
import { FemaleVerifiedBadge } from '../components/FemaleVoiceVerificationCard';
import { Fluent3DAsset } from '../components/Fluent3DAsset';
import { RoomExitModal } from '../components/RoomExitModal';
import { VipEntranceOverlay } from '../components/VipEntranceOverlay';
import { RoomGamesModal } from '../components/RoomGamesModal';
import { RoomLiveFeatures } from '../components/RoomLiveFeatures';
import { RoomMusicModal } from '../components/RoomMusicModal';
import { RoomSettingsModal } from '../components/RoomSettingsModal';
import { Royal3DDieFaceBadge } from '../components/Royal3DDice';
import { TieredGiftEffectsOverlay } from '../components/TieredGiftEffectsOverlay';
import { supabase } from '../lib/supabase';
import { getActiveCpLinksForUsers, type CpLink } from '../lib/sadaCpService';
import {
  getActiveRoomBanner,
  getActiveRoomPk,
  sendRoomBanner,
  startRoomPk,
  type RoomBannerMessage,
  type RoomPkRound,
} from '../lib/sadaPhaseTwoService';
import { playWheelPegTick } from '../lib/sadaAudio';
import {
  getEconomySettingsFromSupabase,
  type EconomySettings,
} from '../lib/sadaEconomyService';

const FIXED_CHAT_EMOJIS = ['😀', '😂', '😍', '🥰', '😎', '😭', '😡', '👍', '👏', '🙏', '❤️', '🔥'];
const AGENCY_ID = '954546';
const ROOM_WHEEL_SPIN_DURATION_MS = 3500;
const ROOM_WHEEL_MAX_PLAYERS = 8;
const ROOM_WHEEL_COLORS = [
  '#B8872D',
  '#14213D',
  '#047857',
  '#7F1D3D',
  '#0F766E',
  '#4C1D95',
  '#92400E',
  '#334155',
];

interface RoomWheelPlayer {
  userId: string;
  displayName: string;
  avatarUrl: string;
  test: boolean;
}

interface RoomWheelRound {
  id: string;
  roomId: string;
  creatorId: string;
  entryFee: number;
  prizePool: number;
  players: RoomWheelPlayer[];
  eliminated: string[];
  spinningPlayerId: string | null;
  lastEliminatedId: string | null;
  status: 'registering' | 'spinning' | 'finished';
  winnerId: string | null;
}

interface RoomWheelMember {
  userId: string;
  displayName: string;
  avatarUrl: string;
}

interface RoomWheelGameProps {
  roomId: string;
  userCoins: number;
  members: RoomWheelMember[];
  onPlaySpent: (amount: number) => void;
  onSendChat: (message: string) => Promise<void>;
  onClose: () => void;
}

async function changeProfileCoins(userId: string, amount: number): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { data: profile, error: loadError } = await supabase
      .from('sada_users')
      .select('coins')
      .eq('id', userId)
      .maybeSingle();
    if (loadError) throw new Error(loadError.message);
    if (!profile || !Number.isFinite(Number(profile.coins))) {
      throw new Error('تعذّر العثور على رصيد الحساب.');
    }

    const currentCoins = Number(profile.coins);
    const nextCoins = currentCoins + amount;
    if (nextCoins < 0) throw new Error('رصيد الكوينز غير كافٍ لقيمة الدخول.');

    const { data: updatedProfile, error: updateError } = await supabase
      .from('sada_users')
      .update({ coins: nextCoins })
      .eq('id', userId)
      .eq('coins', currentCoins)
      .select('coins')
      .maybeSingle();
    if (updateError) throw new Error(updateError.message);
    if (updatedProfile) return Number(updatedProfile.coins);
  }
  throw new Error('تعذّر تحديث الرصيد بسبب تغيّر متزامن. حاول مجدداً.');
}

const RoomWheelGame: React.FC<RoomWheelGameProps> = ({
  roomId,
  userCoins,
  members,
  onPlaySpent,
  onSendChat,
  onClose,
}) => {
  const { user, updateLocalUser } = useAuth();
  const [round, setRound] = useState<RoomWheelRound | null>(null);
  const [entryFee, setEntryFee] = useState(200);
  const [economySettings, setEconomySettings] = useState<EconomySettings | null>(null);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingEliminationId, setPendingEliminationId] = useState<string | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const roundRef = useRef<RoomWheelRound | null>(round);

  useEffect(() => {
    let active = true;
    getEconomySettingsFromSupabase()
      .then((settings) => {
        if (!active) return;
        setEconomySettings(settings);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setNotice(
            loadError instanceof Error
              ? loadError.message
              : 'تعذّر تحميل إعدادات دولاب الإقصاء.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const userRef = useRef(user);
  roundRef.current = round;
  userRef.current = user;
  const rotationRef = useRef(0);
  const animatedPlayerRef = useRef<string | null>(null);
  const startingRef = useRef(false);
  const joiningRef = useRef(false);
  const settledRoundRef = useRef<string | null>(null);
  const cancelledRoundsRef = useRef<Set<string>>(new Set());

  const updateOwnBalance = useCallback(
    (coins: number) => {
      const currentUser = userRef.current;
      if (currentUser) updateLocalUser({ ...currentUser, coins });
    },
    [updateLocalUser]
  );

  const sendEvent = useCallback(
    async (event: string, payload: Record<string, unknown>) => {
      const channel = channelRef.current;
      if (!channel) throw new Error('قناة الغرفة غير متصلة بعد.');
      const status = await channel.send({ type: 'broadcast', event, payload });
      if (status !== 'ok') throw new Error('تعذّر إرسال تحديث اللعبة إلى الغرفة.');
    },
    []
  );

  const publishRound = useCallback(
    async (nextRound: RoomWheelRound) => {
      roundRef.current = nextRound;
      setRound(nextRound);
      await sendEvent('round_state', { round: nextRound });
    },
    [sendEvent]
  );

  const refundMyEntry = useCallback(
    async (cancelledRound: RoomWheelRound) => {
      const currentUser = userRef.current;
      if (!currentUser || cancelledRoundsRef.current.has(cancelledRound.id)) return;
      cancelledRoundsRef.current.add(cancelledRound.id);
      const player = cancelledRound.players.find(
        (candidate) => candidate.userId === currentUser.id && !candidate.test
      );
      if (!player) return;
      try {
        const updatedCoins = await changeProfileCoins(
          currentUser.id,
          cancelledRound.entryFee
        );
        updateOwnBalance(updatedCoins);
      } catch (refundError) {
        cancelledRoundsRef.current.delete(cancelledRound.id);
        throw refundError;
      }
    },
    [updateOwnBalance]
  );

  useEffect(() => {
    const channel = supabase.channel(`room-lucky-wheel-RoomPage:${roomId}`);
    channelRef.current = channel;

    channel
      .on('broadcast', { event: 'round_state' }, ({ payload }) => {
        const nextRound = payload?.round as RoomWheelRound | undefined;
        if (!nextRound || nextRound.roomId !== roomId) return;
        const currentRound = roundRef.current;
        if (currentRound && currentRound.id !== nextRound.id) return;
        roundRef.current = nextRound;
        setRound(nextRound);
        if (nextRound.winnerId === user?.id && Number.isFinite(Number(payload.winnerCoins))) {
          updateOwnBalance(Number(payload.winnerCoins));
        }
      })
      .on('broadcast', { event: 'state_request' }, () => {
        const currentRound = roundRef.current;
        if (currentRound?.creatorId === user?.id) {
          void sendEvent('round_state', { round: currentRound });
        }
      })
      .on('broadcast', { event: 'player_joined' }, ({ payload }) => {
        const joinedRoundId = payload?.roundId as string | undefined;
        const player = payload?.player as RoomWheelPlayer | undefined;
        if (!player || player.test || !joinedRoundId) return;
        const current = roundRef.current;
        if (
          !current ||
          current.id !== joinedRoundId ||
          current.status !== 'registering' ||
          current.players.length >= ROOM_WHEEL_MAX_PLAYERS
        ) {
          return;
        }
        if (current.players.some((candidate) => candidate.userId === player.userId)) return;
        const next = {
          ...current,
          players: [...current.players, player],
          prizePool: current.prizePool + current.entryFee,
        };
        roundRef.current = next;
        setRound(next);
        if (current.creatorId === user?.id) {
          void sendEvent('round_state', { round: next });
        }
      })
      .on('broadcast', { event: 'round_cancelled' }, ({ payload }) => {
        const cancelledRound = payload?.round as RoomWheelRound | undefined;
        if (!cancelledRound || cancelledRound.roomId !== roomId) return;
        void refundMyEntry(cancelledRound).catch((refundError: unknown) => {
          setNotice(
            refundError instanceof Error
              ? `تعذّر استرداد رسوم الدخول: ${refundError.message}`
              : 'تعذّر استرداد رسوم الدخول.'
          );
        });
        if (roundRef.current?.id === cancelledRound.id) {
          roundRef.current = null;
          setRound(null);
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          void sendEvent('state_request', { userId: user?.id });
        }
      });

    return () => {
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId, user?.id, refundMyEntry, sendEvent, updateOwnBalance]);

  useEffect(() => {
    if (!round?.spinningPlayerId) {
      animatedPlayerRef.current = null;
      setSpinning(false);
      return;
    }
    if (animatedPlayerRef.current === round.spinningPlayerId) return;
    const alive = round.players.filter(
      (player) => !round.eliminated.includes(player.userId)
    );
    const selectedIndex = alive.findIndex(
      (player) => player.userId === round.spinningPlayerId
    );
    if (selectedIndex < 0 || !alive.length) return;
    animatedPlayerRef.current = round.spinningPlayerId;
    const sectorAngle = 360 / alive.length;
    const sectorCenter = selectedIndex * sectorAngle + sectorAngle / 2;
    const spinAngle = (360 - ((sectorCenter + rotationRef.current) % 360)) % 360;
    rotationRef.current += 1800 + spinAngle;
    setRotation(rotationRef.current);
    setSpinning(true);
    const tickTimer = window.setInterval(() => playWheelPegTick(0.35), 150);
    let countdownTimer: number | null = null;
    const timer = window.setTimeout(() => {
      window.clearInterval(tickTimer);
      setSpinning(false);
      const selectedPlayer = round.players.find(
        (player) => player.userId === round.spinningPlayerId
      );
      if (selectedPlayer) {
        setPendingEliminationId(selectedPlayer.userId);
        let seconds = 3;
        const updateCountdown = () => {
          setNotice(`⚠️ سيتم إقصاء ${selectedPlayer.displayName} خلال ${seconds}...`);
          seconds -= 1;
          if (seconds > 0) {
            countdownTimer = window.setTimeout(updateCountdown, 1000);
          }
        };
        updateCountdown();
      }
    }, ROOM_WHEEL_SPIN_DURATION_MS);
    return () => {
      window.clearTimeout(timer);
      if (countdownTimer !== null) window.clearTimeout(countdownTimer);
      window.clearInterval(tickTimer);
    };
  }, [round]);

  const alivePlayers = round
    ? round.players.filter((player) => !round.eliminated.includes(player.userId))
    : [];
  const isCreator = Boolean(round && user && round.creatorId === user.id);
  const isSuperAdmin = isSuperAdminUser(user);
  const hasJoined = Boolean(round?.players.some((player) => player.userId === user?.id));
  const handleCreateRound = async () => {
    if (!user || busy || !economySettings) return;
    setBusy(true);
    setNotice(null);
    try {
      const createdRound: RoomWheelRound = {
        id: `wheel_${roomId}_${user.id}_${Date.now()}`,
        roomId,
        creatorId: user.id,
        entryFee,
        prizePool: 0,
        players: [],
        eliminated: [],
        spinningPlayerId: null,
        lastEliminatedId: null,
        status: 'registering',
        winnerId: null,
      };
      await publishRound(createdRound);
    } catch (createError) {
      setNotice(
        createError instanceof Error ? createError.message : 'تعذّر إنشاء الجولة.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleJoinRound = async () => {
    if (
      !user ||
      !round ||
      !economySettings ||
      busy ||
      joiningRef.current ||
      hasJoined ||
      round.status !== 'registering' ||
      round.players.length >= ROOM_WHEEL_MAX_PLAYERS
    ) return;
    joiningRef.current = true;
    setBusy(true);
    setNotice(null);
    let charged = false;
    try {
      const updatedCoins = await changeProfileCoins(user.id, -round.entryFee);
      charged = true;
      updateOwnBalance(updatedCoins);
      const player: RoomWheelPlayer = {
        userId: user.id,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        test: false,
      };
      const next = {
        ...round,
        players: [...round.players, player],
        prizePool: round.prizePool + round.entryFee,
      };
      roundRef.current = next;
      setRound(next);
      await sendEvent('player_joined', { roundId: round.id, player });
      onPlaySpent(round.entryFee);
    } catch (joinError) {
      if (charged) {
        roundRef.current = round;
        setRound(round);
        try {
          updateOwnBalance(await changeProfileCoins(user.id, round.entryFee));
        } catch (refundError) {
          setNotice(
            refundError instanceof Error
              ? `تعذّر إكمال الانضمام أو استرداد الرسوم: ${refundError.message}`
              : 'تعذّر إكمال الانضمام أو استرداد الرسوم.'
          );
          return;
        }
      }
      setNotice(
        joinError instanceof Error ? joinError.message : 'تعذّر الانضمام إلى الجولة.'
      );
    } finally {
      joiningRef.current = false;
      setBusy(false);
    }
  };

  const handleAddCompetitor = async () => {
    if (
      !user ||
      !round ||
      busy ||
      !isCreator ||
      !isSuperAdmin ||
      round.status !== 'registering' ||
      round.players.length >= ROOM_WHEEL_MAX_PLAYERS
    ) return;
    setBusy(true);
    setNotice(null);
    try {
      const availableAvatar = members.find(
        (member) => !round.players.some((player) => player.userId === member.userId)
      )?.avatarUrl;
      const nextPlayer: RoomWheelPlayer = {
        userId: `test_${round.id}_${Date.now()}`,
        displayName: `منافس تجريبي ${round.players.filter((player) => player.test).length + 1}`,
        avatarUrl: availableAvatar || user.avatarUrl,
        test: true,
      };
      const next = {
        ...round,
        players: [...round.players, nextPlayer],
        prizePool: round.prizePool + round.entryFee,
      };
      await publishRound(next);
    } catch (addError) {
      setNotice(addError instanceof Error ? addError.message : 'تعذّرت إضافة المنافس.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartRound = async () => {
    if (
      !user ||
      !round ||
      !economySettings ||
      !isCreator ||
      round.status !== 'registering' ||
      round.players.length < 2 ||
      round.players.length > ROOM_WHEEL_MAX_PLAYERS ||
      busy ||
      startingRef.current
    ) {
      return;
    }
    startingRef.current = true;
    setBusy(true);
    setNotice(null);
    try {
      let currentRound: RoomWheelRound = {
        ...round,
        status: 'spinning',
        spinningPlayerId: null,
      };
      await publishRound(currentRound);
      let alive = currentRound.players.filter(
        (player) => !currentRound.eliminated.includes(player.userId)
      );
      while (alive.length > 1) {
        const remainingRealPlayers = alive.filter((player) => !player.test);
        const eliminationCandidates =
          remainingRealPlayers.length === 1
            ? alive.filter((player) => player.test)
            : alive;
        const eliminated =
          eliminationCandidates[Math.floor(Math.random() * eliminationCandidates.length)];
        const spinningRound = {
          ...currentRound,
          spinningPlayerId: eliminated.userId,
          lastEliminatedId: null,
        };
        await publishRound(spinningRound);
        await new Promise<void>((resolve) =>
          window.setTimeout(resolve, ROOM_WHEEL_SPIN_DURATION_MS)
        );
        setPendingEliminationId(eliminated.userId);
        await new Promise<void>((resolve) => window.setTimeout(resolve, 3000));
        currentRound = {
          ...spinningRound,
          eliminated: [...spinningRound.eliminated, eliminated.userId],
          spinningPlayerId: null,
          lastEliminatedId: eliminated.userId,
        };
        await publishRound(currentRound);
        setPendingEliminationId(null);
        setNotice(`تم إقصاء ${eliminated.displayName}!`);
        alive = alive.filter((player) => player.userId !== eliminated.userId);
        if (alive.length > 1) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 2000));
        }
      }

      const winner = alive[0];
      let winnerCoins: number | undefined;
      const commissionPct = economySettings.wheelCommissionPct;
      const payout =
        winner && !winner.test
          ? Math.floor(currentRound.prizePool * (100 - commissionPct) / 100)
          : 0;
      if (winner && payout > 0 && settledRoundRef.current !== currentRound.id) {
        settledRoundRef.current = currentRound.id;
        winnerCoins = await changeProfileCoins(winner.userId, payout);
        if (winner.userId === user.id) updateOwnBalance(winnerCoins);
      }
      const finishedRound: RoomWheelRound = {
        ...currentRound,
        status: 'finished',
        winnerId: winner?.userId ?? null,
        spinningPlayerId: null,
      };
      roundRef.current = finishedRound;
      setRound(finishedRound);
      await sendEvent('round_state', { round: finishedRound, winnerCoins });
      setNotice(
        winner
          ? `🏆 تهانينا ${winner.displayName}! فاز بـ ${payout.toLocaleString('en-US')} كوينز.`
          : 'انتهت الجولة.'
      );
      try {
        await onSendChat(
          `🏆 تهانينا ${winner?.displayName || ''}! فاز بالجائزة الكبرى في دولاب الإقصاء وقيمتها ${payout.toLocaleString('en-US')} كوينز.`
        );
      } catch (chatError) {
        setNotice(
          chatError instanceof Error
            ? `تم توزيع الجائزة لكن تعذّر إرسال تهنئة الشات: ${chatError.message}`
            : 'تم توزيع الجائزة لكن تعذّر إرسال تهنئة الشات.'
        );
      }
    } catch (startError) {
      setNotice(
        startError instanceof Error ? startError.message : 'تعذّر إكمال السحب.'
      );
    } finally {
      startingRef.current = false;
      setSpinning(false);
      setBusy(false);
    }
  };

  const handleCancelRound = async () => {
    if (!user || !round || !isCreator || busy || round.status !== 'registering') return;
    setBusy(true);
    setNotice(null);
    try {
      await refundMyEntry(round);
      roundRef.current = null;
      setRound(null);
      await sendEvent('round_cancelled', { round });
      setNotice('تم إلغاء الجولة واسترداد رسوم دخول المشاركين.');
    } catch (cancelError) {
      setNotice(
        cancelError instanceof Error ? cancelError.message : 'تعذّر إلغاء الجولة.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 "
      onClick={() => !spinning && !busy && onClose()}
    >
      <section
        className="royal-glass relative flex max-h-[92dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-3xl border-2 border-[#F3D37A]/60 p-4 shadow-[0_24px_60px_rgba(0,0,0,0.85)]"
        onClick={(event) => event.stopPropagation()}
        dir="rtl"
      >
        <header className="flex items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-[#FCE9A6]">
              <WheelIcon className="h-5 w-5" />
              دولاب الإقصاء الجماعي
            </h2>
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-300">
              <CoinIcon className="h-3.5 w-3.5 text-[#F3D37A]" />
              رصيدك {userCoins.toLocaleString('en-US')} كوينز
            </p>
          </div>
          <button
            type="button"
            disabled={spinning || busy}
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 disabled:opacity-40"
            aria-label="إغلاق"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {notice && (
          <p role="status" className="rounded-xl border border-[#F3D37A]/40 bg-[#D4AF37]/10 p-2 text-center text-sm font-semibold text-[#FCE9A6]">
            {notice}
          </p>
        )}

        <AnimatePresence>
          {micReaction && (
            <motion.img
              key={micReaction.id}
              src={micReaction.imageUrl}
              alt={micReaction.name}
              initial={{ opacity: 0, scale: 0.55, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.7, y: -8 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className="pointer-events-none absolute -top-12 left-1/2 z-40 h-12 w-12 -translate-x-1/2 object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.8)] sm:-top-14 sm:h-14 sm:w-14"
            />
          )}
        </AnimatePresence>

        {!round ? (
          <div className="space-y-3 rounded-2xl bg-black/25 p-3">
            <p className="text-sm font-semibold text-white">أنشئ جولة واختر قيمة الدخول</p>
            <div className="grid grid-cols-3 gap-2">
              {[200, 500, 1000].map((fee) => (
                <button
                  key={fee}
                  type="button"
                  disabled={busy}
                  onClick={() => setEntryFee(fee)}
                  aria-pressed={entryFee === fee}
                  className={`rounded-xl border px-2 py-2 text-sm font-semibold ${
                    entryFee === fee
                      ? 'border-[#FCE9A6] bg-[#D4AF37] text-[#070913]'
                      : 'border-white/15 bg-white/5 text-white'
                  }`}
                >
                  {fee.toLocaleString('en-US')} كوينز
                </button>
              ))}
            </div>
            <div className="rounded-xl border border-[#FCE9A6]/30 bg-black/30 px-3 py-2 text-sm font-semibold text-[#FCE9A6]">
              رسوم الدخول: {entryFee.toLocaleString('en-US')} كوينز
            </div>
            <button
              type="button"
              disabled={busy || !user || !economySettings}
              onClick={() => void handleCreateRound()}
              className="gold-btn w-full rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              {busy
                ? 'جارٍ إنشاء الجولة...'
                : economySettings
                  ? 'إنشاء جولة'
                  : 'جارٍ تحميل إعدادات الدولاب...'}
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between rounded-xl bg-black/30 px-3 py-2 text-xs">
              <span className="text-slate-300">
                الدخول: <b className="text-[#FCE9A6]">{round.entryFee.toLocaleString('en-US')}</b>
              </span>
              <span className="text-slate-300">
                مجموع الجائزة الصافية:{' '}
                <b className="text-emerald-300">
                  {economySettings
                    ? Math.floor(
                        round.prizePool * (100 - economySettings.wheelCommissionPct) / 100
                      ).toLocaleString('en-US')
                    : '—'}
                </b>
              </span>
            </div>

            <div className="relative mx-auto h-64 w-64 shrink-0 rounded-full border-[7px] border-[#D4AF37] p-1 shadow-[0_0_35px_rgba(212,175,55,0.35)]">
              <span className="absolute -top-3 left-1/2 z-20 -translate-x-1/2 border-x-[12px] border-t-[22px] border-x-transparent border-t-rose-500 drop-shadow-md" />
              <svg
                viewBox="0 0 320 320"
                role="img"
                aria-label={`دولاب الإقصاء، ${alivePlayers.length} متنافس`}
                className="h-full w-full overflow-visible rounded-full border-2 border-[#FCE9A6]/70"
              >
                <g
                  style={{
                    transform: `rotate(${rotation}deg)`,
                    transformBox: 'view-box',
                    transformOrigin: 'center',
                    transition: spinning
                      ? `transform ${ROOM_WHEEL_SPIN_DURATION_MS}ms cubic-bezier(0.12, 0.78, 0.22, 1)`
                      : 'none',
                  }}
                >
                  {alivePlayers.length === 0 && (
                    <circle cx="160" cy="160" r="152" fill="#14213D" />
                  )}
                  {alivePlayers.map((player, index) => {
                    const count = alivePlayers.length;
                    const sectorAngle = 360 / count;
                    const startAngle = (index * sectorAngle - 90) * (Math.PI / 180);
                    const endAngle = ((index + 1) * sectorAngle - 90) * (Math.PI / 180);
                    const radius = 152;
                    const startX = 160 + radius * Math.cos(startAngle);
                    const startY = 160 + radius * Math.sin(startAngle);
                    const endX = 160 + radius * Math.cos(endAngle);
                    const endY = 160 + radius * Math.sin(endAngle);
                    const sectorPath =
                      count === 1
                        ? 'M 160 160 L 160 8 A 152 152 0 1 1 160 312 A 152 152 0 1 1 160 8 Z'
                        : `M 160 160 L ${startX} ${startY} A 152 152 0 0 1 ${endX} ${endY} Z`;
                    const centerAngle =
                      (index * sectorAngle + sectorAngle / 2 - 90) * (Math.PI / 180);
                    const labelX = 160 + 88 * Math.cos(centerAngle);
                    const labelY = 160 + 88 * Math.sin(centerAngle);
                    const avatarClipId = `room-wheel-avatar-${index}`;
                    const displayName =
                      player.displayName.length > 10
                        ? `${player.displayName.slice(0, 9)}…`
                        : player.displayName;
                    return (
                      <g key={player.userId}>
                        <path
                          d={sectorPath}
                          fill={
                            pendingEliminationId === player.userId
                              ? '#DC2626'
                              : ROOM_WHEEL_COLORS[index % ROOM_WHEEL_COLORS.length]
                          }
                          stroke={pendingEliminationId === player.userId ? '#FCA5A5' : '#FCE9A6'}
                          strokeOpacity="0.8"
                          strokeWidth={pendingEliminationId === player.userId ? '5' : '2'}
                          className={pendingEliminationId === player.userId ? 'animate-pulse' : ''}
                        />
                        <defs>
                          <clipPath id={avatarClipId}>
                            <circle cx="0" cy="-11" r="15" />
                          </clipPath>
                        </defs>
                        <g transform={`translate(${labelX} ${labelY})`}>
                          <circle
                            cx="0"
                            cy="-11"
                            r="17"
                            fill="#070913"
                            stroke={pendingEliminationId === player.userId ? '#F87171' : '#FCE9A6'}
                            strokeWidth={pendingEliminationId === player.userId ? '4' : '2'}
                          />
                          {player.avatarUrl && (
                            <image
                              href={player.avatarUrl}
                              x="-15"
                              y="-26"
                              width="30"
                              height="30"
                              preserveAspectRatio="xMidYMid slice"
                              clipPath={`url(#${avatarClipId})`}
                            />
                          )}
                          <rect
                            x="-39"
                            y="14"
                            width="78"
                            height="16"
                            rx="7"
                            fill={pendingEliminationId === player.userId ? '#991B1B' : '#070913'}
                            fillOpacity="0.88"
                            stroke="#FCE9A6"
                            strokeOpacity="0.7"
                          />
                          <text
                            x="0"
                            y="25"
                            textAnchor="middle"
                            fill="white"
                            fontSize={count >= 7 ? '9' : '10'}
                            fontWeight="700"
                          >
                            {displayName}
                          </text>
                        </g>
                      </g>
                    );
                  })}
                </g>
                <circle
                  cx="160"
                  cy="160"
                  r="20"
                  fill="#070913"
                  stroke="#FCE9A6"
                  strokeWidth="3"
                />
              </svg>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-slate-300">
              <TrophyIcon className="h-4 w-4 text-[#F3D37A]" />
              {alivePlayers.length} متنافس متبقٍ من {round.players.length}
            </div>
            {round.players.some((player) => player.test) && (
              <p className="text-center text-[11px] text-slate-400">
                المنافسون التجريبيون للمحاكاة فقط ولا يستلمون الجائزة.
              </p>
            )}

            {round.status === 'registering' && !hasJoined && (
              <button
                type="button"
                disabled={
                  busy ||
                  userCoins < round.entryFee ||
                  round.players.length >= ROOM_WHEEL_MAX_PLAYERS
                }
                onClick={() => void handleJoinRound()}
                className="gold-btn w-full rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"
              >
                {round.players.length >= ROOM_WHEEL_MAX_PLAYERS
                  ? 'اكتمل عدد المتنافسين'
                  : `انضمام للجولة (${round.entryFee.toLocaleString('en-US')} كوينز)`}
              </button>
            )}

            {isCreator && round.status === 'registering' && (
              <div className="space-y-2">
                {isSuperAdmin && <button
                  type="button"
                  disabled={busy || round.players.length >= ROOM_WHEEL_MAX_PLAYERS}
                  onClick={() => void handleAddCompetitor()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-white/5 py-2 text-xs font-semibold text-[#FCE9A6] disabled:opacity-45"
                >
                  <Plus className="h-4 w-4" />
                  + إضافة منافس للتجربة
                </button>}
                <button
                  type="button"
                  disabled={
                    busy ||
                    !economySettings ||
                    round.players.length < 2
                  }
                  onClick={() => void handleStartRound()}
                  className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-700 py-2.5 text-sm font-semibold text-white disabled:opacity-45"
                >
                  {busy ? 'جارٍ بدء السحب...' : 'ابدأ السحب'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCancelRound()}
                  className="w-full rounded-xl border border-rose-400/40 bg-rose-950/30 py-2 text-xs font-semibold text-rose-200 disabled:opacity-45"
                >
                  إلغاء الجولة واسترداد الرسوم
                </button>
              </div>
            )}

            {round.status === 'spinning' && (
              <p className="text-center text-sm font-semibold text-[#FCE9A6]">
                {spinning ? 'يدور الدولاب...' : 'تتم الإقصاءات تلقائياً حتى يبقى فائز واحد'}
              </p>
            )}
            {round.status === 'finished' && round.winnerId && (
              <p className="text-center text-sm font-semibold text-emerald-300">
                انتهت الجولة — الفائز: {round.players.find((player) => player.userId === round.winnerId)?.displayName}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
};

interface RoomChatInputProps {
  inputRef: any;
  roomContainerRef: any;
  insertEmojiRef: React.MutableRefObject<(emoji: string) => void>;
  onInputFocus: () => void;
  sendChat: (text: string) => Promise<void>;
  setShowEmojiPicker: React.Dispatch<React.SetStateAction<boolean>>;
}

const RoomChatInput = memo<RoomChatInputProps>(
  ({
    inputRef,
    roomContainerRef,
    insertEmojiRef,
    onInputFocus,
    sendChat,
    setShowEmojiPicker,
  }) => {
    const [chatText, setChatText] = useState(''); const [showInlineEmojis, setShowInlineEmojis] = useState(false);
    const [isKeyboardOpen, setIsKeyboardOpen] = useState(false); const [nativeKbHeight, setNativeKbHeight] = useState(0);

    useEffect(() => {
      insertEmojiRef.current = (emoji) => setChatText((current) => `${current}${emoji}`);
      return () => {
        insertEmojiRef.current = () => {};
      };
    }, [insertEmojiRef]);

    useEffect(() => {
      const viewport = window.visualViewport;
      let maxViewportHeight = Math.max(window.innerHeight, viewport?.height || 0);
      let orientationTimer: number | undefined;

      const updateKeyboardState = () => {
        const height = viewport?.height ?? window.innerHeight;
        maxViewportHeight = Math.max(maxViewportHeight, height);
        const keyboardOpen = nativeKbHeight > 0 || (maxViewportHeight - height > 120);
        setIsKeyboardOpen((current) => (current === keyboardOpen ? current : keyboardOpen));

        const container = roomContainerRef.current;
        if (container) {
          container.style.top = "0px";
          container.style.height = "100dvh";
          container.dataset.roomKeyboardOpen = String(keyboardOpen);
        }
      };

      const resetAfterOrientationChange = () => {
        window.clearTimeout(orientationTimer);
        orientationTimer = window.setTimeout(() => {
          maxViewportHeight = viewport?.height ?? window.innerHeight;
          updateKeyboardState();
        }, 350);
      };

      let kh1:any, kh2:any; Keyboard.addListener("keyboardWillShow", (info) => { setNativeKbHeight(info.keyboardHeight); setIsKeyboardOpen(true); }).then(h => kh1 = h); Keyboard.addListener("keyboardWillHide", () => { inputRef.current?.blur(); setNativeKbHeight(0); setIsKeyboardOpen(false); }).then(h => kh2 = h); viewport?.addEventListener('resize', updateKeyboardState);
      viewport?.addEventListener('scroll', updateKeyboardState);
      window.addEventListener('resize', updateKeyboardState);
      window.addEventListener('orientationchange', resetAfterOrientationChange);
      updateKeyboardState();

      return () => {
        kh1?.remove?.(); kh2?.remove?.(); viewport?.removeEventListener('resize', updateKeyboardState);
        viewport?.removeEventListener('scroll', updateKeyboardState);
        window.removeEventListener('resize', updateKeyboardState);
        window.removeEventListener('orientationchange', resetAfterOrientationChange);
        window.clearTimeout(orientationTimer);
        const container = roomContainerRef.current;
        if (container) {
          container.style.top = '0px';
          container.style.height = '100dvh';
          container.dataset.roomKeyboardOpen = 'false';
        }
      };
    }, [roomContainerRef]);

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!chatText.trim()) return;
      const text = chatText.trim();
      try {
        await sendChat(text);
        setChatText(''); requestAnimationFrame(() => inputRef.current?.focus()); setShowInlineEmojis(false); setTimeout(() => { setNativeKbHeight(0); setIsKeyboardOpen(false); inputRef.current?.blur(); }, 120);
        setShowEmojiPicker(false);
      } catch {
        setChatText(text);
      }
    };

    return (
      <><form style={(nativeKbHeight > 0 || showInlineEmojis) ? { position: "fixed", left: "12px", right: "12px", bottom: `${showInlineEmojis ? 222 : Math.max(nativeKbHeight, 265) + 6}px`, zIndex: 95 } : undefined}
        onSubmit={handleSubmit}
        className="flex-1 min-w-0 flex items-center gap-1 rounded-full bg-[#070B14] border-[#D4AF37]/60 shadow-2xl px-3 py-1">
        <input
          ref={inputRef}
          type="text"
          value={chatText}
          onChange={(e) => setChatText(e.target.value)}
          onFocus={() => { setShowInlineEmojis(false); setIsKeyboardOpen(true); window.scrollTo(0, 0); }} onBlur={() => { setIsKeyboardOpen(false); setNativeKbHeight(0); }}
          placeholder="أهلاً..."
          className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder:text-slate-400 focus:outline-none py-1"
        />
        {!showInlineEmojis && (
          <button
            type="button"
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setShowInlineEmojis(true); setIsKeyboardOpen(false); inputRef.current?.blur(); }}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#FCE9A6] cursor-pointer shrink-0"
            aria-label="سمايلات"
          >
            <Smile className="w-5 h-5" />
          </button>
        )}
        <button
          type="submit" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
          disabled={!chatText.trim()}
          className="w-8 h-8 rounded-full bg-gradient-to-br from-[#FEF08A] via-[#D4AF37] to-[#B45309] border border-[#FFF8DC] text-[#070913] flex items-center justify-center cursor-pointer shrink-0 shadow-[0_0_12px_rgba(212,175,55,0.45)] disabled:opacity-50 disabled:cursor-default active:scale-95"
          aria-label="إرسال"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>{showInlineEmojis && (<div className='fixed inset-x-0 bottom-0 h-[205px] z-[99] bg-[#101522] border-t border-amber-300/30 p-2.5 shadow-2xl flex flex-col'><div className='flex items-center justify-between pb-1.5 px-1'><span className='text-[11px] font-semibold text-[#FCE9A6]'>Emojis</span><button type='button' onClick={() => setShowInlineEmojis(false)} className='px-2.5 py-0.5 rounded-lg bg-white/10 text-xs font-semibold text-slate-200'>X</button></div><div className='flex-1 overflow-hidden'><div className='grid grid-cols-8 gap-2 text-2xl text-center'>{['\uD83D\uDE00','\uD83D\uDE02','\uD83E\uDD23','\uD83D\uDE0D','\uD83E\uDD70','\uD83D\uDE18','\uD83D\uDE0E','\uD83E\uDD73','\uD83E\uDD29','\uD83D\uDE2D','\uD83D\uDE31','\uD83D\uDE21','\uD83E\uDD7A','\uD83E\uDD17','\uD83E\uDD14','\uD83D\uDE34','\uD83D\uDD25','\u2764\uFE0F','\uD83D\uDC96','\uD83D\uDCAF','\uD83D\uDC4F','\uD83D\uDE4C','\uD83D\uDC4D','\uD83C\uDF39'].map((em) => (<button key={em} type='button' onClick={() => setChatText((c) => c + em)} className='py-1 rounded-xl hover:bg-white/10 active:scale-90 transition'>{em}</button>))}</div></div></div>)}</>
    );
  }
);

interface RoomSeatItemProps {
  seat: RoomSeat;
  backgroundIsLight: boolean;
  isMe: boolean;
  isTop1: boolean;
  isHost: boolean;
  isHero5: boolean;
  vipLevel?: VipTierKey | null;
  frameUrl?: string;
  sizeClass: string;
  seatEmoji?: RoomSeatEmojiEvent;
  seatGiftReaction?: SeatGiftReactionEvent;
  micReaction?: { id: string; imageUrl: string; name: string };
  seatHaloActive?: boolean;
  cpLevel?: number;
  onSeatClick: (seat: RoomSeat) => void;
  registerSeatRef: (seatIndex: number, el: HTMLDivElement | null) => void;
}

const RoomSeatItem = memo<RoomSeatItemProps>(
  ({
    seat,
    backgroundIsLight,
    isMe,
    isTop1,
    isHost,
    isHero5,
    vipLevel,
    frameUrl,
    sizeClass,
    seatEmoji,
    seatGiftReaction,
    micReaction,
    seatHaloActive = false,
    cpLevel,
    onSeatClick,
    registerSeatRef,
  }) => {
    const isActiveSpeaker = Boolean(seat.userId && seat.isSpeaking && !seat.isMuted);
    const resolvedVip = vipLevel || seat.vipLevel || 'none';
    return (
      <button
        type="button"
        onClick={() => onSeatClick(seat)}
        className="flex flex-col items-center text-center cursor-pointer group focus:outline-none"
      >
        {/* Seat Number ABOVE circle */}<div className="h-[15px] flex items-center justify-center gap-0.5 mb-0.5"><span className="rounded-full bg-black/45 px-2 py-0.5 text-[9px] font-mono-num text-white">{seat.seatIndex + 1}</span></div>{/* Enlarged Circular Seat Container */}
        <div
          ref={(el) => registerSeatRef(seat.seatIndex, el)}
          className={`relative flex items-center justify-center rounded-full border ${
            backgroundIsLight
              ? 'bg-black/45 border-white/20'
              : 'bg-white/10 border-white/15 drop-shadow-sm'
          }`}
        >
          {/* Golden Speaking Waves */}
          {isActiveSpeaker && (
            <>
              <span className="absolute -inset-1.5 rounded-full border-2 border-[#FCE9A6] animate-ping pointer-events-none" />
              <span className="absolute -inset-0.5 rounded-full border border-amber-400/90 shadow-[0_0_16px_rgba(251,191,36,0.9)] pointer-events-none" />
            </>
          )}

          {/* Tier 2 Medium Gift Radiant Golden Recipient Halo (3 Seconds) */}
          {seatHaloActive && (
            <>
              <motion.span
                aria-hidden="true"
                initial={{ scale: 0.85, opacity: 0.4 }}
                animate={{ scale: 1, opacity: 0.95 }}
                transition={{ duration: 0.2 }}
                className="absolute -inset-2.5 rounded-full border-2 border-[#FEF08A] bg-amber-400/20 pointer-events-none z-10"
              />
              <span
                aria-hidden="true"
                className="absolute -inset-1.5 rounded-full bg-gradient-to-tr from-amber-300/35 via-yellow-200/20 to-orange-400/35 blur-sm pointer-events-none z-10"
              />
            </>
          )}

          {/* 3D Mic Reaction Subtle Light Halo Around Mic Frame (3 Seconds) */}
          {seatEmoji && !seatHaloActive && (
            <span
              key={`halo_${seatEmoji.id}`}
              aria-hidden="true"
              className="absolute -inset-2 rounded-full border-2 border-[#FEF08A]/80 bg-gradient-to-tr from-amber-300/20 via-yellow-100/10 to-rose-400/20 shadow-[0_0_22px_rgba(252,233,166,0.78),0_0_36px_rgba(244,63,94,0.35)] animate-mic-halo-3s pointer-events-none z-10"
            />
          )}

          {/* TOP 1 Winged Golden Crown Aura */}
          {false && isTop1 && !frameUrl && (
            <span
              aria-hidden="true"
              className="absolute -inset-2 pointer-events-none flex items-center justify-between text-amber-300 text-xs"
            >
              <span className="-mr-1">🪽</span>
              <span className="-ml-1 scale-x-[-1]">🪽</span>
            </span>
          )}

          {seat.userId ? (
            <AvatarWithFrame
              src={seat.avatarUrl}
              alt={seat.displayName || 'متحدث'}
              frameId={seat.frameId}
              frameUrl={frameUrl}
              vipTier={resolvedVip}
              size={isHero5 ? 'lg' : 'md'}
              customSizeClass={sizeClass}
              animateFrame={false}
            />
          ) : (
            <div
              className={`${sizeClass} rounded-full flex items-center justify-center transition ${
                seat.isLocked
                  ? 'text-white'
                  : 'text-white group-hover:text-[#FCE9A6]'
              }`}
            >
              {seat.isLocked ? (
                <Lock className="w-4 h-4" />
              ) : (
                <MicIcon className={isHero5 ? 'w-5 h-5' : 'w-4 h-4'} />
              )}
            </div>
          )}

          {/* Tier 1 & 2: Floating 3D Gift Above Recipient Mic Avatar */}
          <AnimatePresence>
            {seatGiftReaction && (
              <motion.div
                key={seatGiftReaction.id}
                initial={{ scale: 0.35, opacity: 0, y: 12 }}
                animate={{
                  scale: [0.35, 1.2, 1],
                  opacity: [0, 1, 1],
                  y: [12, -8, -4],
                }}
                exit={{ scale: 0.5, opacity: 0, y: -14 }}
                transition={{ duration: 0.35, ease: 'easeOut' }}
                className="absolute -top-7 sm:-top-8 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center pointer-events-none"
              >
                <div className="relative flex items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="absolute -inset-2 rounded-full bg-gradient-to-tr from-amber-400/55 via-yellow-200/35 to-orange-500/40 blur-md"
                  />
                  <Fluent3DAsset
                    glyph={seatGiftReaction.gift.glyph}
                    imageUrl={seatGiftReaction.gift.imageUrl}
                    alt={seatGiftReaction.gift.name}
                    priority
                    sizeClass="w-10 h-10 sm:w-11 sm:h-11"
                    fallbackTextClass="text-3xl"
                    className="drop-shadow-[0_8px_14px_rgba(0,0,0,0.9)]"
                  />
                  {(seatGiftReaction.quantity > 1 || seatGiftReaction.comboCount > 1) && (
                    <span className="absolute -bottom-1 -right-2 rounded-full bg-gradient-to-r from-[#FEF08A] to-[#D4AF37] px-1 text-[8px] font-mono-num font-semibold text-[#070913] shadow">
                      ×{seatGiftReaction.comboCount > 1 ? seatGiftReaction.comboCount : seatGiftReaction.quantity}
                    </span>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* High-Resolution 3D Fluent Mic Reaction / 3D Die Face (3 Seconds Scale & Float) */}
          <AnimatePresence>
            {seatEmoji && (
              <motion.div
                key={seatEmoji.id}
                initial={{ scale: 0.3, opacity: 0, y: 12 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.4, opacity: 0, y: -14 }}
                transition={{ duration: 0.22, ease: 'easeOut' }}
                className="absolute -inset-3 z-20 flex flex-col items-center justify-center pointer-events-none"
              >
                <div className="relative flex flex-col items-center justify-center animate-reaction-3d">
                  <span
                    aria-hidden="true"
                    className="absolute -inset-2 rounded-full bg-gradient-to-tr from-amber-400/45 via-yellow-200/25 to-rose-400/35 blur-md"
                  />
                  {seatEmoji.diceValue ? (
                    <div className="relative flex flex-col items-center">
                      <Royal3DDieFaceBadge
                        value={seatEmoji.diceValue}
                        sizeClass="w-11 h-11 sm:w-12 sm:h-12"
                      />
                      <span className="-mt-1.5 px-1.5 py-[1px] rounded-full bg-gradient-to-r from-[#FEF08A] to-[#D4AF37] text-[#070913] text-[9px] font-mono-num font-semibold leading-tight shadow">
                        {seatEmoji.diceValue}
                      </span>
                    </div>
                  ) : (
                    <Fluent3DAsset
                      glyph={seatEmoji.emoji}
                      alt={seatEmoji.label || 'تفاعل'}
                      priority
                      sizeClass="w-11 h-11 sm:w-14 sm:h-14"
                      fallbackTextClass="text-4xl"
                      className="drop-shadow-[0_10px_18px_rgba(0,0,0,0.85)]"
                    />
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* TOP 1 Crest Pill */}
          {false && isTop1 && !frameUrl && (
            <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 px-1.5 rounded-full bg-gradient-to-r from-amber-300 via-yellow-400 to-amber-500 text-[#070913] text-[7px] font-semibold leading-tight shadow z-10 whitespace-nowrap">
              TOP1
            </span>
          )}

          {/* Smart Top Diamond Badge (Floats above Avatar Frame when equipped) */}{/* Smart Top Diamond Badge (Floats above Avatar Frame when equipped) */}{seat.userId && (<span className={`absolute -bottom-1 -right-1 z-40 inline-flex items-center gap-0.5 rounded-full bg-black/90 border border-amber-300/60 px-1 py-0 text-[7.5px] font-mono-num font-semibold text-[#FCE9A6] leading-tight shadow`}><span>{formatCompactMetric(seat.receivedDiamonds || 0)}</span><DiamondIcon className="w-2 h-2" /></span>)}{/* Smart Top Diamond Badge (Floats above Avatar Frame when equipped) */}{seat.userId && (<span className={`absolute -bottom-1 -right-1 z-40 inline-flex items-center gap-0.5 rounded-full bg-black/90 border border-amber-300/60 px-1 py-0 text-[7.5px] font-mono-num font-semibold text-[#FCE9A6] leading-tight shadow`}><span>{formatCompactMetric(seat.receivedDiamonds || 0)}</span><DiamondIcon className="w-2 h-2" /></span>)}{/* Mic Muted Badge */}
          {seat.userId && seat.isMuted && (
            <span className="absolute -bottom-0.5 -left-0.5 w-4 h-4 rounded-full bg-rose-600 border border-[#0A0805] flex items-center justify-center text-white z-10">
              <MicOff className="w-2.5 h-2.5" />
            </span>
          )}
        </div>

        {/* Speaker Name & Role Micro-Tag */}
        <div className="relative z-30 mt-2 flex w-full max-w-[62px] items-center justify-center gap-0.5 mx-auto rounded-full bg-black/65 border border-white/10 px-1.5 py-0.5 text-center">
          {seat.userId ? (
            <>
              {isHost && <CrownIcon className="w-2.5 h-2.5 shrink-0" />}
              <VipUserName
                name={seat.displayName || 'متحدث'}
                vipTier={resolvedVip}
                className="w-full max-w-[52px] truncate text-[9px] font-medium leading-tight text-white"
              />
            </>
          ) : (
            <span
              className="w-full max-w-[52px] truncate text-[9px] font-medium text-white"
            >
              {seat.isLocked ? 'مقفل' : 'مايك'}
            </span>
          )}
        </div>
        {cpLevel !== undefined && (
          <span className="mt-1 inline-flex items-center gap-0.5 rounded-full border border-pink-200/50 bg-gradient-to-r from-pink-500/90 to-amber-400/90 px-1.5 py-0.5 text-[8px] font-semibold text-white shadow-[0_0_12px_rgba(244,114,182,0.65)]">
            💖 CP · Lv.{cpLevel}
          </span>
        )}
      </button>
    );
  }
);

interface RoomChatMessageItemProps {
  message: RoomMessage;
  chatBubble?: { assetUrl: string; textColor: string };
  senderAvatarUrl?: string;
  senderFrameId?: string;
  senderGender?: User['gender'];
  senderLevel?: number;
  senderVipTier?: VipTierKey;
  onOpenMiniProfile: (userId: string, preview?: Partial<User>) => void;
}

const RoomChatMessageItem = memo<RoomChatMessageItemProps>(
  ({
    message: m,
    chatBubble,
    senderAvatarUrl,
    senderFrameId,
    senderGender,
    senderLevel,
    senderVipTier,
    onOpenMiniProfile,
  }) => {
    const resolvedVip: VipTierKey =
      senderVipTier && senderVipTier !== 'none'
        ? senderVipTier
        : parseVipTierKey(m.vipLevel || m.vipTier);
    const resolvedLevel = senderLevel ?? m.level;

    const isJoinSystem = m.type === 'system' && m.text.startsWith('دخل الغرفة');
    if (isJoinSystem) {
      return (
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm ">
            <span>🔔</span>
            <span>{m.text}</span>
          </span>
        </div>
      );
    }

    if (m.type === 'system') {
      return (
        <div
          className="inline-block rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] text-white shadow-sm "
        >
          {m.text}
        </div>
      );
    }

    if (m.type === 'entry') {
      if (resolvedVip === 'vip1' || m.text.includes('VIP 1')) {
        return (
          <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm ">
            <VipTierBadge vipTier="vip1" compact />
            <span className="truncate">{m.text}</span>
          </div>
        );
      }
      if (resolvedVip === 'vip2' || m.text.includes('VIP 2')) {
        return (
          <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm ">
            <VipTierBadge vipTier="vip2" compact />
            <span className="truncate">{m.text}</span>
          </div>
        );
      }
      if (resolvedVip === 'svip' || m.text.includes('الإمبراطور')) {
        return (
          <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-semibold text-white shadow-sm ">
            <VipTierBadge vipTier="svip" compact />
            <VipUserName name={m.text} vipTier="svip" className="truncate" />
          </div>
        );
      }
      return (
        <div className="flex items-center gap-2 rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm ">
          {resolvedVip !== 'none' && <VipTierBadge vipTier={resolvedVip} compact />}
          <span className="truncate">{m.text}</span>
        </div>
      );
    }

    if (m.type === 'gift' || m.type === 'wheel') {
      return (
        <div className="rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm ">
          {m.text}
        </div>
      );
    }

    if (m.type === 'game') {
      return (
        <div className="w-full rounded-2xl border border-violet-300/35 bg-gradient-to-l from-violet-950/85 via-slate-950/80 to-fuchsia-950/65 px-3 py-2 shadow-[0_0_18px_rgba(139,92,246,.16)]">
          <div className="mb-1 flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-wide text-violet-200">
            <span>🎮</span>
            <span>تحدي الغرفة</span>
          </div>
          <p className="text-[11px] font-semibold leading-relaxed text-white">{m.text}</p>
        </div>
      );
    }

    return (
      <div
        className="flex items-start gap-2 rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-xs leading-snug text-white shadow-sm "
      >
        <button
          type="button"
          onClick={() =>
            onOpenMiniProfile(m.userId, {
              displayName: m.displayName,
              avatarUrl: senderAvatarUrl || m.avatarUrl,
              frameId: senderFrameId || m.frameId,
              gender: senderGender,
              level: resolvedLevel,
              is_admin: m.isAdmin,
              vipLevel: resolvedVip,
              femaleVerifiedBadge: m.femaleVerifiedBadge,
            })
          }
          className="shrink-0 mt-0.5 cursor-pointer"
        >
          <AvatarWithFrame
            src={senderAvatarUrl || m.avatarUrl}
            alt={m.displayName}
            frameId={senderFrameId || m.frameId || 'frame_obsidian'}
            vipTier={resolvedVip}
            size="xs"
          />
        </button>

        <div className="min-w-0 flex-1">
          <div className="inline-flex flex-wrap items-center gap-1 ml-1.5">
            <VipTierBadge vipTier={resolvedVip} compact />
            <span
              className={`inline-flex items-center rounded-md px-1.5 py-0.2 text-[9px] font-mono-num font-semibold ${
                m.isAdmin
                  ? 'bg-amber-400 text-[#070913]'
                  : resolvedLevel >= 15
                  ? 'bg-sky-500/80 text-white'
                  : 'bg-emerald-600/80 text-white'
              }`}
            >
              Lv.{resolvedLevel}
            </span>
            <FemaleVerifiedBadge badge={m.femaleVerifiedBadge} />
            <button
              type="button"
              onClick={() =>
                onOpenMiniProfile(m.userId, {
                  displayName: m.displayName,
                  avatarUrl: senderAvatarUrl || m.avatarUrl,
                  frameId: senderFrameId || m.frameId,
                  gender: senderGender,
                  level: resolvedLevel,
                  is_admin: m.isAdmin,
                  vipLevel: resolvedVip,
                  femaleVerifiedBadge: m.femaleVerifiedBadge,
                })
              }
              className="font-semibold text-[#FCE9A6] hover:underline cursor-pointer"
            >
              <VipUserName name={`${m.displayName}:`} vipTier={resolvedVip} />
              <GenderBadge gender={senderGender} />
            </button>
          </div>
          <span
            className={`inline-block max-w-full whitespace-pre-wrap break-words text-white/95 ${
              chatBubble ? 'rounded-md px-3 py-2' : ''
            }`}
            style={
              chatBubble
                ? {
                    backgroundImage: `url("${chatBubble.assetUrl}")`,
                    backgroundSize: '100% 100%',
                    color: chatBubble.textColor,
                  }
                : undefined
            }
          >
            {m.text}
          </span>
        </div>
      </div>
    );
  }
);

export const RoomPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, updateLocalUser } = useAuth();
  const { openMiniProfile } = useMiniProfile();

  const {
    activeRoomId,
    room,
    extras,
    loading,
    error,
    isMinimized,
    exitModalOpen,
    setExitModalOpen,
    mySeat,
    micActive,
    totalVolumeCoins,
    canManage,
    isOwnerOrAdmin,
    leaveActiveRoom,
    micDenied,
    manualSpeakPulse,
    micRequest,
    micApprovedRequest,
    approveMicRequest,
    denyMicRequest,
    presenceMembers,
    liveListenersCount,
    supportAndPlayLeaderboard,
    giftBanner,
    wheelBanner,
    entryBanner,
    onEntryVideoStarted,
    dismissEntryBanner,
    flyingGifts,
    tier1SideNotices,
    mediumCelebrationGift,
    fullscreenGift,
    onFullscreenGiftVideoStarted,
    dismissFullscreenGift,
    seatGiftReactions,
    seatHaloEffects,
    seatEmojis,
    musicState,
    musicVolume,
    musicMutedLocally,
    roomAudioMuted,
    effectsMuted,
    setMusicVolume,
    setMusicMutedLocally,
    setRoomAudioMuted,
    setEffectsMuted,
    handleSeatClick,
    handleToggleLock,
    handleToggleMute,
    handleManualSpeakToggle,
    handleRequestMicAccess,
    sendChat,
    sendGiftBatch,
    clearRoomChat,
    sendSeatEmoji,
    updateSettings,
    runAdminAction,
    playUploadedMusic,
    toggleMusicPlayPause,
    stopRoomMusic,
    addPlayVolume,
    giftTargetRequest,
    clearGiftTargetRequest,
  } = useActiveRoom();

  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const insertChatEmojiRef = useRef<(emoji: string) => void>(() => {});
  const [chatFilter, setChatFilter] = useState<'all' | 'chat'>('all');
  const [canManageRoomActions, setCanManageRoomActions] = useState(false);
  const [clearChatAuthorization, setClearChatAuthorization] = useState<{
    roomId: string;
    userId: string;
  } | null>(null);
  const [isAgencyOwner, setIsAgencyOwner] = useState(false);
  const [canManageAgencyLock, setCanManageAgencyLock] = useState(false);
  const [agencyLockRoleChecked, setAgencyLockRoleChecked] = useState(false);
  const [agencyLockEntryAllowed, setAgencyLockEntryAllowed] = useState(false);
  const [agencyEntryPassword, setAgencyEntryPassword] = useState('');
  const [agencyEntryError, setAgencyEntryError] = useState<string | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showMicReactionPicker, setShowMicReactionPicker] = useState(false);
  const [micReactionItems, setMicReactionItems] = useState<MicReaction[]>([]);
  const [activeMicReactions, setActiveMicReactions] = useState<
    Record<string, { id: string; imageUrl: string; name: string }>
  >({});
  const micReactionChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const micReactionItemsRef = useRef<MicReaction[]>([]);
  const micReactionTimersRef = useRef<Record<string, number>>({});
  const [chatBubbleLookup, setChatBubbleLookup] = useState<
    Record<string, { assetUrl: string; textColor: string }>
  >({});
  const [showGiftDrawer, setShowGiftDrawer] = useState(false);
  const [showBannerComposer, setShowBannerComposer] = useState(false);
  const [bannerText, setBannerText] = useState('');
  const [bannerColor, setBannerColor] = useState('#FCE9A6');
  const [sendingBanner, setSendingBanner] = useState(false);
  const [activeRoomBanner, setActiveRoomBanner] = useState<RoomBannerMessage | null>(null);
  const [activePkRound, setActivePkRound] = useState<RoomPkRound | null>(null);
  const [pkPlayerAId, setPkPlayerAId] = useState('');
  const [pkPlayerBId, setPkPlayerBId] = useState('');
  const [startingPk, setStartingPk] = useState(false);
  const [pkNow, setPkNow] = useState(Date.now());
  const phaseTwoLoadErrorShownRef = useRef(false);
  const [roomGifts, setRoomGifts] = useState<GiftItem[]>([]);
  const [selectedGiftId, setSelectedGiftId] = useState<string>('');
  const [giftRecipientId, setGiftRecipientId] = useState<string>('');
  const [giftQty, setGiftQty] = useState<number>(1);
  const [showGiftQtyOptions, setShowGiftQtyOptions] = useState(false);
  const [giftTab, setGiftTab] = useState<'gifts' | 'lucky' | 'vip' | 'cp'>('gifts');
  const [sendingGift, setSendingGift] = useState(false);
  const [cpPartnerLookup, setCpPartnerLookup] = useState<Record<string, { partnerId: string; points: number }>>({});
  const [inlineSystemNotices, setInlineSystemNotices] = useState<
    Array<{ id: number; text: string; variant: 'success' | 'error' }>
  >([]);
  const showToast = useCallback((msg: string, variant: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setInlineSystemNotices((current) => [
      ...current.slice(-7),
      { id, text: msg, variant },
    ]);
    window.setTimeout(() => {
      setInlineSystemNotices((current) =>
        current.filter((notice) => notice.id !== id)
      );
    }, 2600);
  }, []);

  const activateMicReaction = useCallback(
    (userId: string, reaction: MicReaction, eventId: string) => {
      const previousTimer = micReactionTimersRef.current[userId];
      if (previousTimer) window.clearTimeout(previousTimer);
      setActiveMicReactions((current) => ({
        ...current,
        [userId]: { id: eventId, imageUrl: reaction.imageUrl, name: reaction.name },
      }));
      micReactionTimersRef.current[userId] = window.setTimeout(() => {
        setActiveMicReactions((current) => {
          if (current[userId]?.id !== eventId) return current;
          const next = { ...current };
          delete next[userId];
          return next;
        });
        delete micReactionTimersRef.current[userId];
      }, 3500);
    },
    []
  );

  useEffect(() => {
    if (!showGiftDrawer) return;
    void supabase
      .from('sada_gifts')
      .select('id, name, coins_cost, diamonds_value, xp_gain, tier, category, glyph, image_url, animation_url')
      .order('coins_cost', { ascending: true })
      .then(({ data, error }) => {
        if (error) {
          showToast(`تعذّر تحميل الهدايا: ${error.message}`, 'error');
          return;
        }
        if (data?.length) {
          const gifts: GiftItem[] = data.map((row) => ({
            id: row.id,
            name: row.name,
            coinsCost: Number(row.coins_cost || 0),
            diamondsValue: Number(row.diamonds_value || 0),
            xpGain: Number(row.xp_gain || 0),
            tier: row.tier === 'imperial' || row.tier === 'royal' ? row.tier : 'classic',
            category:
              row.category === 'lucky' || row.category === 'cp' || row.category === 'vip'
                ? row.category
                : row.category === 'royal'
                ? 'vip'
                : 'gifts',
            glyph: row.glyph || '🎁',
            imageUrl: row.image_url || undefined,
            animationUrl: row.animation_url || undefined,
          }));
          setRoomGifts(gifts);
          setSelectedGiftId((prev) => prev || gifts.find((gift) => gift.category === 'gifts')?.id || gifts[0].id);
        }
      });
    const seated = (room?.seats || []).find((s) => s.userId && s.userId !== user?.id) || (room?.seats || []).find((s) => s.userId);
    if (seated?.userId) setGiftRecipientId((prev) => prev || seated.userId!);
  }, [showGiftDrawer, room?.seats, user?.id]);

  useEffect(() => {
    if (!showGiftDrawer) return;
    setGiftTab('gifts');
    setSelectedGiftId(
      roomGifts.find((gift) => gift.category === 'gifts')?.id || ''
    );
  }, [roomGifts, showGiftDrawer]);

  useEffect(() => {
    const userIds = (room?.seats || []).flatMap((seat) => seat.userId ? [seat.userId] : []);
    if (userIds.length === 0) {
      setCpPartnerLookup({});
      return;
    }

    let active = true;
    const refreshCpLinks = async () => {
      const links: CpLink[] = await getActiveCpLinksForUsers(userIds);
      if (!active) return;
      const next: Record<string, { partnerId: string; points: number }> = {};
      for (const link of links) {
        next[link.user1_id] = { partnerId: link.user2_id, points: Number(link.cp_points) };
        next[link.user2_id] = { partnerId: link.user1_id, points: Number(link.cp_points) };
      }
      setCpPartnerLookup(next);
    };
    void refreshCpLinks().catch((err: unknown) => {
      if (active) showToast(err instanceof Error ? err.message : 'تعذّر تحميل ارتباطات CP.', 'error');
    });

    const channel = supabase
      .channel(`room-cp-links-${room?.id || 'none'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sada_cp_links' }, () => {
        void refreshCpLinks().catch((err: unknown) => {
          if (active) showToast(err instanceof Error ? err.message : 'تعذّر تحديث ارتباطات CP.', 'error');
        });
      })
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [room?.id, room?.seats, showToast]);
  const [showWheelModal, setShowWheelModal] = useState(false);
  const [showGamesOverlay, setShowGamesOverlay] = useState(false);
  const [showInboxOverlay, setShowInboxOverlay] = useState(false);
  const [inboxSessionId, setInboxSessionId] = useState(0);
  const [clearingRoomChat, setClearingRoomChat] = useState(false);
  const [likesResetVersion, setLikesResetVersion] = useState(0);
  const [giftLevelLookup, setGiftLevelLookup] = useState<Record<string, number>>({});
  const [roomAgencyId, setRoomAgencyId] = useState<string | null>(null);
  const isAgency = room?.isAgency ?? room?.is_agency ?? Boolean(roomAgencyId);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [micPermissionOverride, setMicPermissionOverride] = useState<boolean | null>(null);
  const [showAgencyInfo, setShowAgencyInfo] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'agency' | 'members' | 'logs'>(
    'agency'
  );
  const [showLeaderboardModal, setShowLeaderboardModal] = useState(false);
  const [leaderboardModalTab, setLeaderboardModalTab] = useState<
    'supporters' | 'heroes' | 'presence'
  >(
    'heroes'
  );
  const [showMusicModal, setShowMusicModal] = useState(false);
  const [seatActionTarget, setSeatActionTarget] = useState<RoomSeat | null>(null);
  const [roomOwnerId, setRoomOwnerId] = useState<string | null>(null);
  const [equippedRoomBackground, setEquippedRoomBackground] =
    useState<EquippedStoreAsset | null>(null);
  const [agencyIdCopied, setAgencyIdCopied] = useState(false);
  const agencyCopyTimeoutRef = useRef<number | null>(null);
  const roomPresenceCountSyncRef = useRef<{
    roomId: string;
    count: number;
    micSeatKeys: string;
  } | null>(null);
  const [isFollowingAgency, setIsFollowingAgency] = useState(false);
  const [ownedBackgrounds, setOwnedBackgrounds] = useState<string[]>([]);
  const requireMicPermission = micPermissionOverride ?? extras.requireMicPermission;
  const roomSettingsExtras =
    micPermissionOverride === null
      ? extras
      : { ...extras, requireMicPermission: micPermissionOverride };
  const agencyLockAuthorizedByRoute = Boolean(
    room &&
      location.state &&
      typeof location.state === 'object' &&
      'agencyLockAuthorizedRoomId' in location.state &&
      location.state.agencyLockAuthorizedRoomId === room.id
  );
  const shouldBlockAgencyRoom = Boolean(
    room &&
      extras.agencyLockEnabled &&
      !canManageAgencyLock &&
      !agencyLockAuthorizedByRoute &&
      !agencyLockEntryAllowed
  );

  const handleUpdateRoomSettings = useCallback(
    async (patch: Parameters<typeof updateSettings>[0]) => {
      if (typeof patch.requireMicPermission === 'boolean') {
        setMicPermissionOverride(patch.requireMicPermission);
      }
      try {
        await updateSettings(patch);
      } catch (error) {
        if (typeof patch.requireMicPermission === 'boolean') {
          setMicPermissionOverride(null);
        }
        throw error;
      }
    },
    [updateSettings]
  );

  useEffect(() => {
    if (micPermissionOverride === extras.requireMicPermission) {
      setMicPermissionOverride(null);
    }
  }, [extras.requireMicPermission, micPermissionOverride]);

  useEffect(() => {
    if (!activeRoomId || room?.id !== activeRoomId) return;

    const micSeatKeys = (room.seats || [])
      .map((seat) => `${seat.seatIndex}:${seat.userId || ''}`)
      .join('|');
    const lastSync = roomPresenceCountSyncRef.current;
    if (
      lastSync?.roomId === activeRoomId &&
      lastSync.count === liveListenersCount &&
      lastSync.micSeatKeys === micSeatKeys
    ) {
      return;
    }

    roomPresenceCountSyncRef.current = {
      roomId: activeRoomId,
      count: liveListenersCount,
      micSeatKeys,
    };
    void supabase
      .from('sada_rooms')
      .update({ listeners_count: liveListenersCount })
      .eq('id', activeRoomId)
      .then(({ error: countError }) => {
        if (countError) {
          console.warn('Failed to sync room participant count:', countError);
        }
      });
  }, [activeRoomId, liveListenersCount, room?.id, room?.seats]);

  const chatFeedRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const roomContainerRef = useRef<HTMLDivElement | null>(null);
  const headerAnchorRef = useRef<HTMLDivElement | null>(null);
  const seatRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const backgroundBrightnessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [backgroundBrightness, setBackgroundBrightness] = useState(0);
  const backgroundIsLight = backgroundBrightness > 140;

  useEffect(() => {
    setBackgroundBrightness(0);
    if (!room?.backgroundImage) return;

    const canvas = backgroundBrightnessCanvasRef.current;
    const context = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !context) return;

    let active = true;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (!active) return;
      try {
        const sampleSize = 32;
        canvas.width = sampleSize;
        canvas.height = sampleSize;
        context.drawImage(image, 0, 0, sampleSize, sampleSize);

        const pixels = context.getImageData(0, 0, sampleSize, sampleSize).data;
        let brightnessTotal = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          brightnessTotal +=
            pixels[index] * 0.299 +
            pixels[index + 1] * 0.587 +
            pixels[index + 2] * 0.114;
        }
        setBackgroundBrightness(brightnessTotal / (pixels.length / 4));
      } catch {
        setBackgroundBrightness(0);
      }
    };
    image.onerror = () => {
      if (active) setBackgroundBrightness(0);
    };
    image.src = resolveAsset(room.backgroundImage);

    return () => {
      active = false;
      image.onload = null;
      image.onerror = null;
    };
  }, [room?.backgroundImage]);

  useEffect(() => {
    if (!room?.id || !activeRoomId || activeRoomId !== room.id) return;
    let active = true;
    const syncRoomPhaseTwo = async () => {
      try {
        const [pk, banner] = await Promise.all([
          getActiveRoomPk(room.id),
          getActiveRoomBanner(room.id),
        ]);
        if (!active) return;
        setActivePkRound(pk);
        setActiveRoomBanner(banner);
        phaseTwoLoadErrorShownRef.current = false;
      } catch (loadError) {
        if (!active || phaseTwoLoadErrorShownRef.current) return;
        phaseTwoLoadErrorShownRef.current = true;
        showToast(
          loadError instanceof Error ? loadError.message : 'تعذّر تحديث تحدي الغرفة.',
          'error'
        );
      }
    };
    void syncRoomPhaseTwo();
    const channel = supabase
      .channel(`phase-two-${room.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_room_pk_rounds', filter: `room_id=eq.${room.id}` },
        () => void syncRoomPhaseTwo()
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sada_room_banner_messages', filter: `room_id=eq.${room.id}` },
        () => void syncRoomPhaseTwo()
      )
      .subscribe();
    const clockId = window.setInterval(() => {
      setPkNow(Date.now());
    }, 1000);
    const recoveryId = window.setInterval(() => {
      void syncRoomPhaseTwo();
    }, 10_000);
    return () => {
      active = false;
      window.clearInterval(clockId);
      window.clearInterval(recoveryId);
      void supabase.removeChannel(channel);
    };
  }, [activeRoomId, room?.id, showToast]);

  useEffect(() => {
    const speakers = (room?.seats || []).filter((seat) => seat.userId).map((seat) => seat.userId!);
    setPkPlayerAId((current) => speakers.includes(current) ? current : speakers[0] || '');
    setPkPlayerBId((current) => speakers.includes(current) && current !== pkPlayerAId
      ? current
      : speakers.find((speakerId) => speakerId !== pkPlayerAId) || '');
  }, [pkPlayerAId, room?.seats]);

  const handleStartPk = async () => {
    if (!room || !user || startingPk) return;
    setStartingPk(true);
    try {
      const round = await startRoomPk({
        roomId: room.id,
        hostId: user.id,
        playerAId: pkPlayerAId,
        playerBId: pkPlayerBId,
      });
      setActivePkRound(round);
      setPkNow(Date.now());
    } catch (startError) {
      showToast(startError instanceof Error ? startError.message : 'تعذّر بدء جولة PK.', 'error');
    } finally {
      setStartingPk(false);
    }
  };

  const handleSendBanner = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!room || !user || sendingBanner) return;
    setSendingBanner(true);
    try {
      const result = await sendRoomBanner({
        roomId: room.id,
        userId: user.id,
        displayName: user.displayName,
        message: bannerText,
        color: bannerColor,
      });
      updateLocalUser({ ...user, coins: result.coins });
      setActiveRoomBanner(result.banner);
      setBannerText('');
      setShowBannerComposer(false);
      showToast('تم تثبيت رسالتك في أعلى الغرفة لمدة 10 ثوانٍ.');
    } catch (sendError) {
      showToast(sendError instanceof Error ? sendError.message : 'تعذّر إرسال الرسالة العائمة.', 'error');
    } finally {
      setSendingBanner(false);
    }
  };

  useEffect(() => {
    let active = true;
    setEquippedRoomBackground(null);
    if (!room?.id || !room.hostId) return;

    void getEquippedRoomBackground(room.id)
      .then((background) => {
        if (active) setEquippedRoomBackground(background);
      })
      .catch((backgroundError: unknown) => {
        if (!active) return;
        showToast(
          backgroundError instanceof Error
            ? backgroundError.message
            : 'تعذّر تحميل خلفية الغرفة المرتداة.',
          'error'
        );
      });

    return () => {
      active = false;
    };
  }, [room?.hostId, room?.id, showToast]);

  useEffect(() => {
    if (!giftBanner) return;
    showToast(
      `هدية: أهدى ${giftBanner.senderName} ${giftBanner.gift.name} إلى ${giftBanner.recipientName}`
    );
  }, [giftBanner, showToast]);

  useEffect(() => {
    if (!wheelBanner) return;
    showToast(`فاز ${wheelBanner.winnerName} بـ ${wheelBanner.segment.label}`);
  }, [wheelBanner, showToast]);

  useEffect(() => {
    if (error) showToast(error, 'error');
  }, [error, showToast]);

  useEffect(
    () => () => {
      if (agencyCopyTimeoutRef.current !== null) {
        window.clearTimeout(agencyCopyTimeoutRef.current);
      }
    },
    []
  );

  const canClearChat = Boolean(
    user &&
      room &&
      (user.is_admin ||
        user.role === 'super_admin' ||
        room.hostId === user.id ||
        (clearChatAuthorization?.roomId === room.id &&
          clearChatAuthorization?.userId === user.id))
  );
  const isRoomOwner = Boolean(user?.id && roomOwnerId === user.id);
  const canManageSeatActions = Boolean(
    user &&
      (canManageRoomActions ||
        extras.moderatorIds.includes(user.id))
  );

  const runSeatAdminAction = useCallback(
    async (
      action: Parameters<typeof runAdminAction>[0],
      successMessage: string
    ) => {
      try {
        await runAdminAction(action);
        showToast(successMessage);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'تعذّر تنفيذ الإجراء الإداري.',
          'error'
        );
      }
    },
    [runAdminAction, showToast]
  );

  useEffect(() => {
    let active = true;
    setRoomOwnerId(null);
    if (!room?.hostId) return;

    void (async () => {
      const { data: hostUser, error: hostError } = await supabase
        .from('sada_users')
        .select('agency_id')
        .eq('id', room.hostId)
        .maybeSingle();
      if (hostError) throw new Error(hostError.message);
      if (!hostUser?.agency_id) {
        if (active) setRoomOwnerId(room.hostId);
        return;
      }
      const { data: agency, error: agencyError } = await supabase
        .from('sada_agencies')
        .select('owner_id')
        .eq('id', String(hostUser.agency_id))
        .maybeSingle();
      if (agencyError) throw new Error(agencyError.message);
      if (active) setRoomOwnerId(agency?.owner_id ? String(agency.owner_id) : null);
    })().catch((err: unknown) => {
      if (!active) return;
      showToast(
        err instanceof Error ? err.message : 'تعذّر التحقق من مالك الغرفة.',
        'error'
      );
    });

    return () => {
      active = false;
    };
  }, [room?.hostId, showToast]);

  const handleCopyAgencyId = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('النسخ غير متاح في هذا المتصفح.');
      }
      await navigator.clipboard.writeText(AGENCY_ID);
      if (agencyCopyTimeoutRef.current !== null) {
        window.clearTimeout(agencyCopyTimeoutRef.current);
      }
      setAgencyIdCopied(true);
      agencyCopyTimeoutRef.current = window.setTimeout(() => {
        setAgencyIdCopied(false);
        agencyCopyTimeoutRef.current = null;
      }, 2000);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : `تعذّر نسخ رقم ${isAgency ? 'الوكالة' : 'الغرفة'}.`,
        'error'
      );
    }
  };

  const handleClearRoomChat = async () => {
    if (!canClearChat || clearingRoomChat || !room) return;
    setClearingRoomChat(true);
    try {
      await clearRoomChat();
      setLikesResetVersion((version) => version + 1);
      showToast('تم مسح الدردشة');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'تعذّر مسح دردشة الغرفة.',
        'error'
      );
    } finally {
      setClearingRoomChat(false);
    }
  };

  useEffect(() => {
    let active = true;
    setCanManageRoomActions(false);
    setClearChatAuthorization(null);
    if (!room?.hostId || !user?.id) return;

    void canClearRoomChatFromData(
      { hostId: room.hostId },
      { id: user.id },
      { deputyIds: extras.deputyIds }
    )
      .then((allowed) => {
        if (!active) return;
        setCanManageRoomActions(allowed);
        if (allowed && room.id) {
          setClearChatAuthorization({ roomId: room.id, userId: user.id });
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        showToast(
          err instanceof Error
            ? err.message
            : 'تعذّر التحقق من صلاحيات إدارة الغرفة.',
          'error'
        );
      });

    return () => {
      active = false;
    };
  }, [extras.deputyIds, room?.hostId, room?.id, showToast, user?.id]);

  useEffect(() => {
    let active = true;
    setRoomAgencyId(null);
    if (!room?.hostId) return;

    void Promise.resolve(
      supabase
        .from('sada_users')
        .select('agency_id')
        .eq('id', room.hostId)
        .maybeSingle()
    )
      .then(({ data, error: agencyError }) => {
        if (agencyError) throw new Error(agencyError.message);
        if (active) setRoomAgencyId(data?.agency_id ? String(data.agency_id) : null);
      })
      .catch((agencyError: unknown) => {
        if (!active) return;
        showToast(
          agencyError instanceof Error
            ? agencyError.message
            : 'تعذّر التحقق من وكالة الغرفة.',
          'error'
        );
      });

    return () => {
      active = false;
    };
  }, [room?.hostId, showToast]);

  useEffect(() => {
    let active = true;
    setIsAgencyOwner(false);
    if (!room?.hostId || !user?.id) return;

    void isRoomOrAgencyOwnerFromData({ hostId: room.hostId }, { id: user.id })
      .then((allowed) => {
        if (active) setIsAgencyOwner(allowed);
      })
      .catch((err: unknown) => {
        if (!active) return;
        showToast(
          err instanceof Error ? err.message : 'تعذّر التحقق من صلاحية الوكيل.',
          'error'
        );
      });

    return () => {
      active = false;
    };
  }, [room?.hostId, showToast, user?.id]);

  useEffect(() => {
    let active = true;
    setCanManageAgencyLock(false);
    setAgencyLockRoleChecked(false);
    if (!room?.hostId || !user?.id) {
      setAgencyLockRoleChecked(true);
      return;
    }

    void isRoomAgencyOwnerOrHostFromData(room.hostId, user.id)
      .then((allowed) => {
        if (!active) return;
        setCanManageAgencyLock(allowed);
        setAgencyLockRoleChecked(true);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setAgencyLockRoleChecked(true);
        showToast(
          err instanceof Error
            ? err.message
            : 'تعذّر التحقق من صلاحية قفل الوكالة.',
          'error'
        );
      });

    return () => {
      active = false;
    };
  }, [room?.hostId, showToast, user?.id]);

  useEffect(() => {
    setAgencyLockEntryAllowed(false);
    setAgencyEntryPassword('');
    setAgencyEntryError(null);
  }, [room?.id]);

  const handleAgencyEntryPasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!room || !user?.id) return;
    setAgencyEntryError(null);
    try {
      const currentExtras = await getRoomExtrasFromSupabase(room.id);
      if (!currentExtras.agencyLockEnabled) {
        setAgencyLockEntryAllowed(true);
        return;
      }
      const canBypassLock = await isRoomAgencyOwnerOrHostFromData(room.hostId, user.id);
      if (
        !canBypassLock &&
        agencyEntryPassword !== currentExtras.agencyLockPassword
      ) {
        throw new Error('الرمز السري للوكالة غير صحيح.');
      }
      setAgencyLockEntryAllowed(true);
    } catch (err) {
      setAgencyEntryError(
        err instanceof Error ? err.message : 'تعذّر التحقق من الرمز السري.'
      );
    }
  };

  const handleLeaveLockedAgency = async () => {
    try {
      await leaveActiveRoom();
      navigate('/');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'تعذّر مغادرة الوكالة.',
        'error'
      );
    }
  };

  const registerSeatRef = useCallback((seatIndex: number, el: HTMLDivElement | null) => {
    seatRefs.current[seatIndex] = el;
  }, []);
  const equippedFrameId = user
    ? user.frameId
    : undefined;
  const canApproveMicRequests = canManageRoomActions;
  const canJoinMicWithoutApproval =
    !requireMicPermission ||
    canManage ||
    canApproveMicRequests ||
    isAgencyOwner ||
    Boolean(user?.agencyId && user.agencyId === roomAgencyId);

  useEffect(() => {
    const userIds = new Set<string>();
    if (user?.id) userIds.add(user.id);
    for (const seat of room?.seats || []) {
      if (seat.userId) userIds.add(seat.userId);
    }
    for (const member of presenceMembers) {
      if (member.userId) userIds.add(member.userId);
    }
    for (const message of room?.messages || []) {
      if (message.userId) userIds.add(message.userId);
    }
    if (userIds.size === 0) return;

    let active = true;
    void Promise.all(
      Array.from(userIds).map(async (userId) => {
        try {
          const levels = await getUserGiftLevelsFromSupabase(userId);
          return [userId, levels.sendLevel] as const;
        } catch {
          return [userId, null] as const;
        }
      })
    ).then((entries) => {
      if (!active) return;
      setGiftLevelLookup((current) => {
        const next = { ...current };
        for (const [userId, sendLevel] of entries) {
          if (sendLevel !== null) next[userId] = sendLevel;
        }
        return next;
      });
    });

    return () => {
      active = false;
    };
  }, [presenceMembers, room?.messages, room?.seats, user?.id]);

  const userProfileLookup = useMemo(() => {
    const map = new Map<
      string,
      {
        avatarUrl?: string;
        frameId?: string;
        frameUrl?: string;
        gender?: User['gender'];
        level?: number;
        vipLevel?: VipTierKey;
        displayName?: string;
      }
    >();
    if (Array.isArray(room?.seats)) {
      for (const s of room.seats) {
        if (s?.userId) {
          map.set(s.userId, {
            avatarUrl: (s.avatar || (s as any).avatarUrl || (s.userId === user?.id ? user?.avatar : "")) || undefined,
            frameId: s.frameId || undefined,
            frameUrl: undefined,
            level: s.level ?? undefined,
            vipLevel: s.vipLevel || undefined,
            displayName: s.displayName || undefined,
          });
        }
      }
    }
    for (const p of presenceMembers) {
      const prev = map.get(p.userId);
      map.set(p.userId, {
        avatarUrl: (p.avatarUrl || (p as any).avatar || (p.userId === user?.id ? user?.avatar : "")) || prev?.avatarUrl,
        frameId: p.frameId || prev?.frameId,
        frameUrl: p.frameUrl || prev?.frameUrl,
        gender: p.gender || prev?.gender,
        level: p.level ?? prev?.level,
        vipLevel: p.vipLevel && p.vipLevel !== 'none' ? p.vipLevel : prev?.vipLevel,
        displayName: p.displayName || prev?.displayName,
      });
    }
    if (user?.id) {
      const myVip = getUserVipTierInfo(user).key;
      const prev = map.get(user.id);
      map.set(user.id, {
        avatarUrl: user.avatarUrl || prev?.avatarUrl,
        frameId: prev?.frameId || equippedFrameId,
        frameUrl: prev?.frameUrl,
        gender: user.gender,
        level: user.level,
        vipLevel: myVip !== 'none' ? myVip : prev?.vipLevel,
        displayName: user.displayName || prev?.displayName,
      });
    }
    return map;
  }, [equippedFrameId, presenceMembers, room?.seats, user]);

  const chatBubbleUserIdsKey = useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...(room?.messages || [])
              .filter((message) => message.type === 'chat')
              .map((message) => message.userId),
            ...(room?.seats || []).map((seat) => seat.userId || ''),
            ...presenceMembers.map((member) => member.userId),
          ].filter(Boolean)
        )
      )
        .sort()
        .join('\u001f'),
    [presenceMembers, room?.messages, room?.seats]
  );

  useEffect(() => {
    let active = true;
    const userIds = chatBubbleUserIdsKey ? chatBubbleUserIdsKey.split('\u001f') : [];
    void getEquippedChatBubbles(userIds)
      .then((bubbles) => {
        if (active) setChatBubbleLookup(bubbles);
      })
      .catch((error: unknown) => {
        if (active) {
          showToast(
            error instanceof Error ? error.message : 'تعذّر تحميل فقاعات الدردشة.',
            'error'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [chatBubbleUserIdsKey, showToast]);

  useEffect(() => {
    let active = true;
    setMicReactionItems([]);
    micReactionItemsRef.current = [];
    if (!room?.id) return;
    void getMicReactions(true).then((items) => {
      if (!active) return;
      micReactionItemsRef.current = items;
      setMicReactionItems(items);
    }).catch((error: unknown) => {
      if (active) {
        showToast(
          error instanceof Error ? error.message : 'تعذّر تحميل الإيموجيات التفاعلية.',
          'error'
        );
      }
    });
    return () => {
      active = false;
    };
  }, [room?.id, showToast]);

  useEffect(() => {
    if (!room?.id) return;
    const channel = supabase
      .channel(`sada-room-mic-reactions-${room.id}`, {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'mic-reaction' }, ({ payload }) => {
        const userId = typeof payload?.userId === 'string' ? payload.userId : '';
        const reactionId = typeof payload?.reactionId === 'string' ? payload.reactionId : '';
        const eventId = typeof payload?.eventId === 'string' ? payload.eventId : '';
        if (!userId || !reactionId || !eventId) return;
        const reaction = micReactionItemsRef.current.find(
          (item) => item.id === reactionId && item.isActive
        );
        if (reaction) activateMicReaction(userId, reaction, eventId);
      })
      .subscribe();
    micReactionChannelRef.current = channel;
    return () => {
      if (micReactionChannelRef.current === channel) micReactionChannelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [activateMicReaction, room?.id]);

  useEffect(() => {
    if (!room?.id) return;
    let active = true;
    const channel = supabase
      .channel(`sada-room-mic-reaction-catalog-${room.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_mic_reactions' },
        () => {
          void getMicReactions(true).then((items) => {
            if (!active) return;
            micReactionItemsRef.current = items;
            setMicReactionItems(items);
          }).catch((error: unknown) => {
            if (active) {
              showToast(
                error instanceof Error ? error.message : 'تعذّر تحديث قائمة التفاعلات.',
                'error'
              );
            }
          });
        }
      )
      .subscribe();
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [room?.id, showToast]);

  useEffect(() => {
    setActiveMicReactions({});
    Object.values(micReactionTimersRef.current).forEach((timer) => window.clearTimeout(timer));
    micReactionTimersRef.current = {};
  }, [room?.id]);

  useEffect(
    () => () => {
      Object.values(micReactionTimersRef.current).forEach((timer) => window.clearTimeout(timer));
      micReactionTimersRef.current = {};
    },
    []
  );

  const unifiedPresenceList = useMemo(() => {
    const map = new Map<
      string,
      {
        userId: string;
        displayName: string;
        avatarUrl: string;
        frameId?: string;
        gender?: User['gender'];
        level: number;
        vipLevel: VipTierKey;
      }
    >();
    for (const p of presenceMembers) {
      const existing = map.get(p.userId);
      const fallback = userProfileLookup.get(p.userId);
      map.set(p.userId, {
        userId: p.userId,
        displayName: p.displayName || existing?.displayName || 'عضو',
        avatarUrl: (p.avatarUrl || (p as any).avatar || (p.userId === user?.id ? user?.avatar : "")) || existing?.avatarUrl || 'host_male',
        frameId: p.frameId || existing?.frameId || 'frame_obsidian',
        gender: p.gender || existing?.gender || fallback?.gender,
        level: p.level ?? existing?.level ?? fallback?.level ?? 1,
        vipLevel:
          p.vipLevel && p.vipLevel !== 'none'
            ? p.vipLevel
            : fallback?.vipLevel || existing?.vipLevel || 'none',
      });
    }
    if (user?.id && !map.has(user.id)) {
      const profile = userProfileLookup.get(user.id);
      map.set(user.id, {
        userId: user.id,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        frameId: equippedFrameId,
        gender: profile?.gender ?? user.gender,
        level: profile?.level ?? user.level ?? 1,
        vipLevel: profile?.vipLevel || getUserVipTierInfo(user).key,
      });
    }
    return Array.from(map.values());
  }, [equippedFrameId, presenceMembers, user, userProfileLookup]);

  const supportersLeaderboard = useMemo(
    () =>
      supportAndPlayLeaderboard
        .filter((entry) => entry.supportCoins > 0)
        .sort((a, b) => b.supportCoins - a.supportCoins),
    [supportAndPlayLeaderboard]
  );
  const gameHeroesLeaderboard = useMemo(
    () =>
      supportAndPlayLeaderboard
        .filter((entry) => entry.playCoins > 0)
        .sort((a, b) => b.playCoins - a.playCoins),
    [supportAndPlayLeaderboard]
  );
  const activeLeaderboard =
    leaderboardModalTab === 'supporters'
      ? supportersLeaderboard
      : gameHeroesLeaderboard;

  useEffect(() => {
    if (!user?.id || !room?.id) return;
    getPlatformState()
      .then((state) => {
        const followed = state.settings.userFollowedAgencies?.[user.id] || [];
        setIsFollowingAgency(followed.includes(room.id));
        const ownedBgs = state.settings.userOwnedBackgrounds?.[user.id] || [];
        setOwnedBackgrounds(ownedBgs);
      })
      .catch(() => {});
  }, [user?.id, room?.id]);

  useEffect(() => {
    if (!giftTargetRequest) return;
    window.dispatchEvent(new Event('sada:minimize'));
    navigate(`/messages?to=${encodeURIComponent(giftTargetRequest.userId)}&gift=1`);
    clearGiftTargetRequest();
  }, [giftTargetRequest, clearGiftTargetRequest, navigate]);

  useEffect(() => {
    if (!micApprovedRequest || !user || micApprovedRequest.userId !== user.id || !room) return;
    const free = (Array.isArray(room.seats) ? room.seats : []).find(
      (seat) => !seat.userId && !seat.isLocked
    );
    if (free) {
      void handleSeatClick(free.seatIndex);
      showToast('تمت الموافقة: تم إصعادك إلى المايك');
    } else {
      showToast('جميع المقاعد مشغولة حالياً');
    }
  }, [micApprovedRequest, room, user, handleSeatClick, showToast]);

  const handleSeatInteraction = useCallback(
    async (seat: RoomSeat) => {
      if (!user || !room) return;
      if (seat.isLocked) {
        if (canManage) {
          await handleToggleLock(seat.seatIndex, seat.isLocked);
          showToast(`تم فتح المقعد ${seat.seatIndex + 1}`);
        }
        return;
      }

      if (!seat.userId) {
        if (canJoinMicWithoutApproval) {
          await handleSeatClick(seat.seatIndex);
        } else {
          await handleRequestMicAccess();
          showToast('تم إرسال طلب الصعود إلى المايك بانتظار موافقة الوكيل');
        }
        return;
      }

      if (seat.userId === user.id || canManageSeatActions) {
        setSeatActionTarget(seat);
        return;
      } 

      openMiniProfile(seat.userId, {
        displayName: seat.displayName || undefined,
        avatarUrl: seat.avatarUrl || undefined,
        frameId: seat.frameId || undefined,
        level: seat.level || 1,
        femaleVerifiedBadge: seat.femaleVerifiedBadge || null,
      });
    },
    [
      user,
      room,
      canManageSeatActions,
      handleToggleLock,
      showToast,
      handleSeatClick,
      canJoinMicWithoutApproval,
      handleRequestMicAccess,
      openMiniProfile,
    ]
  );

  const onSeatItemClick = useCallback(
    (seat: RoomSeat) => {
      void handleSeatInteraction(seat);
    },
    [handleSeatInteraction]
  );

  const isMinimizedRef = useRef(isMinimized);
  const activeRoomIdRef = useRef(activeRoomId);
  isMinimizedRef.current = isMinimized;
  activeRoomIdRef.current = activeRoomId;

  useEffect(() => {
    if (!activeRoomId || isMinimized) {
      setExitModalOpen?.(false);
      setSeatActionTarget(null);
      setShowEmojiPicker(false);
    }
  }, [activeRoomId, isMinimized, setExitModalOpen]);

  // Scroll chat smoothly when room is visible
  useEffect(() => {
    if (isMinimized) return;
    const timeout = window.setTimeout(() => {
      const feed = chatFeedRef.current;
      if (feed) {
        feed.scrollTop = feed.scrollHeight;
      }
      
    }, 100);

    return () => window.clearTimeout(timeout);
  }, [isMinimized, room?.messages]);

  // History State Trap: Push { inRoom: true } on enter/restore and intercept hardware Back
  useEffect(() => {
    if (!activeRoomId || isMinimized) return;

    if (!window.history.state?.inRoom) {
      window.history.pushState({ inRoom: true }, '');
    }

    const handlePopState = () => {
      if (isMinimizedRef.current || !activeRoomIdRef.current) return;
      setExitModalOpen(true);
      window.setTimeout(() => {
        if (!isMinimizedRef.current && activeRoomIdRef.current && !window.history.state?.inRoom) {
          window.history.pushState({ inRoom: true }, '');
        }
      }, 0);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [activeRoomId, isMinimized, setExitModalOpen]);

  const topSpeakerSeatIndex = useMemo(() => {
    const seats = Array.isArray(room?.seats) ? room.seats : [];
    if (!seats.length) return -1;
    let bestIdx = -1;
    let bestVal = 0;
    for (const s of seats) {
      if (s?.userId && (s.receivedDiamonds || 0) > bestVal) {
        bestVal = s.receivedDiamonds || 0;
        bestIdx = s.seatIndex;
      }
    }
    if (bestIdx === -1) {
      const firstSeated = seats.find((s) => s?.userId);
      return firstSeated ? firstSeated.seatIndex : -1;
    }
    return bestIdx;
  }, [room?.seats]);

  const handleFollowAgency = async () => {
    if (!room || !user) return;
    try {
      const res = await toggleFollowAgencyInSupabase(user.id, room.id);
      setIsFollowingAgency(res.following);
      showToast(
        res.following
          ? `♥ تمت متابعة "${room.title}" وإضافتها لقسم الخاص بي ✓`
          : `تم إلغاء متابعة ${isAgency ? 'الوكالة' : 'الغرفة'}`
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : `تعذّر تحديث متابعة ${isAgency ? 'الوكالة' : 'الغرفة'}`
      );
    }
  };

  const filteredMessages = useMemo(() => {
    const list = room?.messages || [];
    const seenJoinUserIds = new Set<string>();
    const seenEntryMessages = new Set<string>();
    const deduplicated = list.filter((m) => {
      const isJoinMessage =
        m.type === 'system' && typeof m.text === 'string' && m.text.startsWith('دخل الغرفة');
      if (isJoinMessage) {
        if (seenJoinUserIds.has(m.userId)) return false;
        seenJoinUserIds.add(m.userId);
        return true;
      }
      if (m.type === 'entry') {
        const entryKey = `${m.userId}:${m.text}`;
        if (seenEntryMessages.has(entryKey)) return false;
        seenEntryMessages.add(entryKey);
      }
      return true;
    });
    if (chatFilter === 'chat') {
      return deduplicated.filter((m) => m.type === 'chat' || m.type === 'game');
    }
    return deduplicated;
  }, [chatFilter, room?.messages]);

  const handleChatInputFocus = useCallback(() => {
    window.scrollTo(0, 0);
  }, []);

  const handlePickSeatEmoji = (item: (typeof ROOM_REACTION_EMOJIS)[number]) => {
    setShowEmojiPicker(false);
    sendSeatEmoji({ emoji: item.emoji, label: item.label, isDice: item.isDice });
    if (!mySeat) {
      showToast(`${item.emoji} اصعد على المايك ليظهر التفاعل المتحرك فوق صورتك!`);
    }
  };

  const handlePickMicReaction = async (reaction: MicReaction) => {
    if (!user || !mySeat || !room) return;
    const eventId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = micReactionChannelRef.current;
    if (!channel) {
      showToast('تعذّر الاتصال ببث تفاعلات المايك.', 'error');
      return;
    }
    let status: string;
    try {
      status = await channel.send({
        type: 'broadcast',
        event: 'mic-reaction',
        payload: { userId: user.id, reactionId: reaction.id, eventId },
      });
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'تعذّر إرسال التفاعل. حاول مجدداً.',
        'error'
      );
      return;
    }
    if (status !== 'ok') {
      showToast('تعذّر إرسال التفاعل. حاول مجدداً.', 'error');
      return;
    }
    activateMicReaction(user.id, reaction, eventId);
    setShowMicReactionPicker(false);
  };

  // Resolve exact viewport start & destination coordinates for flying gifts
  const resolveFlyStartPoint = () => {
    return {
      x: typeof window !== 'undefined' ? window.innerWidth * 0.28 : 120,
      y: typeof window !== 'undefined' ? window.innerHeight - 44 : 620,
    };
  };

  const resolveRecipientPoint = (recipientId: string, idx: number) => {
    const seat = Array.isArray(room?.seats)
      ? room.seats.find((s) => s?.userId === recipientId)
      : undefined;
    if (seat) {
      const seatRect = seatRefs.current[seat.seatIndex]?.getBoundingClientRect();
      if (seatRect) {
        return {
          x: seatRect.left + seatRect.width / 2,
          y: seatRect.top + seatRect.height / 2,
        };
      }
    }
    const headerRect = headerAnchorRef.current?.getBoundingClientRect();
    if (headerRect) {
      return {
        x: headerRect.left + headerRect.width / 2,
        y: headerRect.top + headerRect.height / 2,
      };
    }
    return {
      x:
        (typeof window !== 'undefined' ? window.innerWidth / 2 : 180) +
        (idx % 3 - 1) * 36,
      y: 150,
    };
  };

  const micSeats = useMemo(() => (room?.seats || []).slice(0, 24), [room?.seats]);
  const micGridClass =
    micSeats.length === 6
      ? 'grid-cols-3 gap-6'
      : micSeats.length === 12
      ? 'grid-cols-4 gap-x-3 gap-y-1'
      : 'grid-cols-6 gap-x-2.5 gap-y-4';
  const cpSeatPair = useMemo(() => {
    for (const seat of micSeats) {
      if (!seat.userId) continue;
      const partnerId = cpPartnerLookup[seat.userId]?.partnerId;
      const partnerSeat = micSeats.find((candidate) => candidate.userId === partnerId);
      if (partnerSeat?.userId && seat.seatIndex < partnerSeat.seatIndex) {
        return [seat.seatIndex, partnerSeat.seatIndex] as const;
      }
    }
    return null;
  }, [cpPartnerLookup, micSeats]);
  const [cpConnectionLine, setCpConnectionLine] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  useEffect(() => {
    if (isMinimized || !cpSeatPair) {
      setCpConnectionLine(null);
      return;
    }
    const updateLine = () => {
      const first = seatRefs.current[cpSeatPair[0]]?.getBoundingClientRect();
      const second = seatRefs.current[cpSeatPair[1]]?.getBoundingClientRect();
      if (!first || !second) {
        setCpConnectionLine(null);
        return;
      }
      setCpConnectionLine({
        x1: first.left + first.width / 2,
        y1: first.top + first.height / 2,
        x2: second.left + second.width / 2,
        y2: second.top + second.height / 2,
      });
    };
    updateLine();
    window.addEventListener('resize', updateLine);
    return () => window.removeEventListener('resize', updateLine);
  }, [cpSeatPair, isMinimized]);

  const renderMicSeat = (seat: RoomSeat) => {
    const seatLookup = seat.userId ? userProfileLookup.get(seat.userId) : undefined;
    const cpRelation = seat.userId ? cpPartnerLookup[seat.userId] : undefined;
    return (
      <RoomSeatItem
        key={seat.seatIndex}
        backgroundIsLight={backgroundIsLight}
        isMe={seat.userId === user?.id}
        isTop1={Boolean(seat.userId && seat.seatIndex === topSpeakerSeatIndex)}
        isHost={Boolean(seat.userId && seat.userId === room?.hostId)}
        isHero5={false}
        vipLevel={seatLookup?.vipLevel || seat.vipLevel || 'none'}
        sizeClass={micSeats.length === 6 && seat.seatIndex === 0 ? 'w-11 h-11' : 'w-11 h-11'}
        seat={
          seat.userId === user?.id && (seatLookup?.frameId || equippedFrameId)
            ? { ...seat, frameId: seatLookup?.frameId || equippedFrameId || seat.frameId }
            : seat
        }
        frameUrl={seatLookup?.frameUrl}
        seatEmoji={seat.userId ? seatEmojis[seat.userId] : undefined}
        seatGiftReaction={seat.userId ? seatGiftReactions[seat.userId] : undefined}
        micReaction={seat.userId ? activeMicReactions[seat.userId] : undefined}
        seatHaloActive={Boolean(seat.userId && seatHaloEffects[seat.userId])}
        cpLevel={cpRelation ? Math.floor(cpRelation.points / 1000) + 1 : undefined}
        onSeatClick={onSeatItemClick}
        registerSeatRef={registerSeatRef}
      />
    );
  };

  return (
    <>
    <div
      ref={roomContainerRef}
      style={{
        top: '0px',
        height: '100dvh',
      }}
      className={`fixed inset-x-0 z-50 flex flex-col overflow-hidden bg-transparent text-white ${
        fullscreenGift ? 'animate-dragon-shake' : ''
      }`}
    >
      {cpConnectionLine && (
        <svg aria-hidden="true" className="pointer-events-none fixed inset-0 z-[20] h-full w-full overflow-visible">
          <defs>
            <filter id="cp-link-glow">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <line
            x1={cpConnectionLine.x1}
            y1={cpConnectionLine.y1}
            x2={cpConnectionLine.x2}
            y2={cpConnectionLine.y2}
            stroke="#f9a8d4"
            strokeWidth="2"
            strokeDasharray="7 7"
            opacity="0.75"
            filter="url(#cp-link-glow)"
          />
          <text
            x={(cpConnectionLine.x1 + cpConnectionLine.x2) / 2}
            y={(cpConnectionLine.y1 + cpConnectionLine.y2) / 2}
            textAnchor="middle"
            dominantBaseline="middle"
            className="animate-pulse"
            fontSize="22"
          >
            💖
          </text>
        </svg>
      )}
      <style>{'[data-room-keyboard-open="true"] .room-keyboard-hide { display: none !important; }'}</style>
      <canvas
        ref={backgroundBrightnessCanvasRef}
        width={32}
        height={32}
        className="hidden"
        aria-hidden="true"
      />
      {!room ? (
        loading ? (
          <div className="flex-1 flex items-center justify-center p-6 text-center">
            <div className="royal-glass rounded-3xl px-7 py-5 text-sm font-semibold text-[#FCE9A6]">
              جارٍ دخول الغرفة الصوتية...
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
            <p className="text-rose-400 font-semibold text-sm">
              {error || 'تعذّر فتح الغرفة الصوتية.'}
            </p>
            <button
              type="button"
              onClick={() => {
                navigate('/', { replace: true });
                void leaveActiveRoom();
              }}
              className="gold-btn rounded-2xl px-6 py-2.5 text-sm cursor-pointer"
            >
              العودة إلى الوكالات / الرئيسية
            </button>
          </div>
        )
      ) : (
        <>
          {/* Golden Dragon Dark Stage (or selected/uploaded agency backdrop) */}
          <div id="room-stage-backdrop">
            <style>{`
              #room-stage-backdrop > .fixed.inset-0.z-0 > img {
                opacity: 1 !important;
              }
              #room-stage-backdrop > .fixed.inset-0.z-0 > img + .absolute.inset-0 {
                display: none !important;
              }
            `}</style>
            {equippedRoomBackground?.assetUrl ? (
              /\.(mp4|webm)(?:[?#]|$)/i.test(equippedRoomBackground.assetPath) ||
              /\.(mp4|webm)(?:[?#]|$)/i.test(equippedRoomBackground.assetUrl) ? (
                <video
                  src={resolveAsset(equippedRoomBackground.assetUrl)}
                  autoPlay
                  loop
                  muted
                  playsInline
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover z-0"
                />
              ) : (
                <img
                  src={resolveAsset(equippedRoomBackground.assetUrl)}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover z-0"
                />
              )
            ) : (
              /\.(mp4|webm)(?:[?#]|$)/i.test(room.backgroundImage || '') ? (
                <video
                  src={resolveAsset(room.backgroundImage)}
                  autoPlay
                  loop
                  muted
                  playsInline
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover z-0"
                />
              ) : (
                <DragonStageBackdrop coverImage={room.backgroundImage} />
              )
            )}
          </div>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1] bg-gradient-to-b from-black/45 via-black/30 to-black/75"
      />
      <div className="relative z-10 flex flex-1 min-h-0 flex-col gap-1 max-w-2xl w-full mx-auto px-2.5 sm:px-4 pt-0 pb-2">
        {/* 1. ROOM TOP BAR */}
        <header
          className={`relative z-30 shrink-0 py-1.5 px-2.5 flex items-center justify-between gap-1.5 border ${
            backgroundIsLight
              ? 'bg-slate-950/75 border-white/20 text-white'
              : 'bg-white/15 border-white/15 text-white drop-shadow-sm'
          }`}
        >
          {/* Right Side (RTL start): Agency Square Avatar, Title + Follow Button, ID */}
          <div
            ref={headerAnchorRef}
            className="flex items-center gap-1.5 min-w-0 bg-black/15 border border-[#D4AF37]/35 rounded-2xl p-1 pl-2"
          >
            <button
              type="button"
              onClick={() => setShowAgencyInfo(true)}
              className="relative w-8 h-8 rounded-xl overflow-hidden border border-[#F3D37A]/70 shrink-0 cursor-pointer"
              title={`معلومات ${isAgency ? 'الوكالة' : 'الغرفة'}`}
              aria-label={`معلومات ${isAgency ? 'الوكالة' : 'الغرفة'}`}
            >
              <img
                src={resolveAsset(room.hostAvatar)}
                alt={room.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => setShowAgencyInfo(true)}
                  className="min-w-0 max-w-[115px] truncate whitespace-nowrap text-[11px] sm:text-sm font-semibold text-white leading-tight text-right cursor-pointer hover:text-[#FCE9A6]"
                  title={`معلومات ${isAgency ? 'الوكالة' : 'الغرفة'}`}
                >
                  <h1 className="max-w-[115px] truncate whitespace-nowrap text-[11px] sm:text-sm font-semibold text-white leading-tight">
                    <span className="inline-flex max-w-full items-center gap-1">
                      <span className="truncate">{room.title}</span>
                      {extras.agencyLockEnabled && (
                        <Lock
                          className="w-3 h-3 text-amber-300 shrink-0"
                          aria-label={`${isAgency ? 'الوكالة' : 'الغرفة'} مقفلة برمز سري`}
                        />
                      )}
                    </span>
                  </h1>
                </button>
                <button
                  type="button"
                  onClick={() => void handleFollowAgency()}
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition ${
                    isFollowingAgency
                      ? 'bg-rose-600/35 border border-rose-400 text-rose-300'
                      : 'bg-black/45 border border-white/20 text-rose-200 hover:bg-rose-950/50'
                  }`}
                  aria-label={
                    isFollowingAgency
                      ? `إلغاء متابعة ${isAgency ? 'الوكالة' : 'الغرفة'}`
                      : `متابعة ${isAgency ? 'الوكالة' : 'الغرفة'}`
                  }
                  title={
                    isFollowingAgency
                      ? `إلغاء متابعة ${isAgency ? 'الوكالة' : 'الغرفة'}`
                      : `متابعة ${isAgency ? 'الوكالة' : 'الغرفة'}`
                  }
                >
                  <Heart className={`w-3.5 h-3.5 ${isFollowingAgency ? 'fill-rose-400 text-rose-400' : ''}`} />
                </button>
              </div>
              <div className="inline-flex items-center gap-0.5 text-[10px] font-mono-num font-semibold text-white leading-none">
                <span>ID: {AGENCY_ID}</span>
                <button
                  type="button"
                  onClick={() => void handleCopyAgencyId()}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-white hover:bg-white/15 cursor-pointer"
                  aria-label={`نسخ رقم ${isAgency ? 'الوكالة' : 'الغرفة'}`}
                  title={`نسخ رقم ${isAgency ? 'الوكالة' : 'الغرفة'}`}
                >
                  {agencyIdCopied ? (
                    <Check className="w-2.5 h-2.5 text-green-400" />
                  ) : (
                    <Copy className="w-2.5 h-2.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Left Side (RTL end): Top supporters + Live Counter + Heart (♥) + Settings (⚙️) + Minimize */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <div className="flex items-center gap-1">
              {supportersLeaderboard.slice(0, 3).map((gifter, rankIdx) => {
                const badgeBg =
                  rankIdx === 0
                    ? 'bg-gradient-to-r from-amber-400 to-yellow-600 text-[#070913]'
                    : rankIdx === 1
                    ? 'bg-slate-200 text-slate-900'
                    : 'bg-amber-700 text-amber-100';

                const gifterVip =
                  userProfileLookup.get(gifter.userId)?.vipLevel || gifter.vipLevel || 'none';
                return (
                  <button
                    key={gifter.userId}
                    type="button"
                    onClick={() =>
                      openMiniProfile(gifter.userId, {
                        displayName: gifter.displayName,
                        avatarUrl: gifter.avatarUrl,
                        frameId: gifter.frameId,
                        vipLevel: gifterVip,
                      })
                    }
                    className="relative flex flex-col items-center cursor-pointer group"
                    title={`#${rankIdx + 1} ${gifter.displayName}: ${gifter.supportCoins.toLocaleString('en-US')}`}
                    aria-label={`فتح ملف الداعم ${gifter.displayName}، المركز ${rankIdx + 1}`}
                  >
                    <span
                      className={`absolute -top-1 -right-1 z-20 w-3.5 h-3.5 rounded-full text-[8px] font-mono-num font-semibold flex items-center justify-center shadow ${badgeBg}`}
                    >
                      {rankIdx + 1}
                    </span>
                    <AvatarWithFrame
                      src={gifter.avatarUrl}
                      alt={gifter.displayName}
                      frameId={gifter.frameId}
                      vipTier={gifterVip}
                      size="xs"
                    />
                    <span
                      className={`-mt-1.5 relative z-10 px-1 rounded-full text-[8px] font-mono-num font-semibold leading-tight shadow ${badgeBg}`}
                    >
                      {formatCompactMetric(gifter.supportCoins, true)}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setLeaderboardModalTab('presence');
                setShowLeaderboardModal(true);
              }}
              className={`flex items-center gap-0.5 border rounded-full px-1.5 sm:px-2 py-1 text-[10px] sm:text-[11px] font-mono-num font-semibold text-white cursor-pointer ${
                backgroundIsLight
                  ? 'bg-slate-950/75 border-white/20'
                  : 'bg-white/15 border-white/15 drop-shadow-sm'
              }`}
              title="المتواجدون الآن داخل الغرفة"
            >
              <span>{unifiedPresenceList.length}</span>
              <Users className="w-3 h-3 text-white" />
            </button>

            {/* Agency Settings Icon right beside the Heart */}
            {(canManage || canManageAgencyLock) && (
              <button
                type="button"
                onClick={() => {
                  setSettingsInitialTab('agency');
                  setShowSettingsModal(true);
                }}
                className="w-8 h-8 rounded-full bg-black/45 hover:bg-[#D4AF37]/25 border border-[#D4AF37]/50 text-[#FCE9A6] flex items-center justify-center cursor-pointer"
                aria-label="إعدادات الغرفة"
                title="إعدادات وإدارة الغرفة"
              >
                <SettingsIcon className="w-4 h-4" />
              </button>
            )}

            {/* Discreet Minimize / Leave trigger (complements hardware back trap) */}
            <button
              type="button"
              onClick={() => setExitModalOpen(true)}
              className="w-7 h-7 rounded-full bg-black/35 hover:bg-black/60 border border-white/15 text-slate-200 flex items-center justify-center cursor-pointer"
              aria-label="تصغير أو خروج"
              title="تصغير أو خروج"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        {/* SUB-HEADER ROW: Trophy Leaderboard + Mute Room */}
        <div className="flex items-center justify-between gap-1.5 shrink-0 flex-wrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setLeaderboardModalTab('supporters');
                setShowLeaderboardModal(true);
              }}
              className="inline-flex w-7 h-7 sm:w-8 sm:h-8 items-center justify-center rounded-full overflow-hidden border-2 border-amber-300 bg-gradient-to-r from-[#2D2007]/90 to-[#141008]/90 shadow-[0_0_14px_rgba(212,175,55,0.3)] cursor-pointer hover:brightness-110"
              title="قائمة داعمي الغرفة"
              aria-label="قائمة داعمي الغرفة"
            >
              <TrophyIcon className="w-4 h-4 text-[#FDE047]" />
            </button>

            <button
              type="button"
              onClick={() => setShowWheelModal(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-rose-700/80 to-amber-700/80 border border-amber-300/50 px-2 py-1 text-[10px] font-semibold text-white cursor-pointer"
              title="دولاب الإقصاء الجماعي بالكوينز" style={{marginInline:"auto"}}
            >
              <WheelIcon className="w-3 h-3 text-amber-200" />
              <span>دولاب الإقصاء</span>
            </button>

            {/* One-tap Mute Room Audio Toggle */}
            <button
              type="button"
              onClick={() => {
                const next = !roomAudioMuted;
                setRoomAudioMuted(next);
                showToast(
                  next ? '🔇 تم كتم صوت الروم من جهازك' : '🔊 تم تشغيل صوت الروم على جهازك'
                );
              }}
              className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-[10px] font-semibold cursor-pointer transition ${
                roomAudioMuted
                  ? 'bg-rose-600/40 border-rose-400/75 text-rose-100 shadow-[0_0_10px_rgba(244,63,94,0.4)]'
                  : 'bg-black/45 border-white/20 text-slate-200 hover:border-[#D4AF37]/50'
              }`}
              title="كتم جميع أصوات الروم من جهازك"
            >
              {roomAudioMuted ? (
                <VolumeX className="w-3.5 h-3.5 text-rose-300" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-[#FCE9A6]" />
              )}
              <span>{roomAudioMuted ? 'صوت مكتوم' : 'كتم الروم'}</span>
            </button>

            {canClearChat && (
              <button
                type="button"
                disabled={clearingRoomChat}
                onClick={() => void handleClearRoomChat()}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-950/60 border border-rose-400/50 px-2 py-1 text-[10px] font-semibold text-rose-200 hover:bg-rose-900/70 cursor-pointer disabled:opacity-50"
                title="مسح جميع رسائل الدردشة في الغرفة"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-300" />
                <span>{clearingRoomChat ? 'جارٍ المسح...' : 'مسح الدردشة'}</span>
              </button>
            )}
          </div>

        </div>

        {activePkRound ? (
          <section className="shrink-0 rounded-2xl border border-amber-300/35 bg-[#080B14]/90 px-3 py-2 shadow-lg">
            {activePkRound.status === 'active' ? (
              <>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] font-semibold">
                  <span className="truncate text-sky-200">
                    {room.seats.find((seat) => seat.userId === activePkRound.playerAId)?.displayName || 'المتسابق الأول'}
                    {' · '}{activePkRound.scoreA.toLocaleString('en-US')}
                  </span>
                  <span className="shrink-0 rounded-full bg-rose-500/20 px-2 py-0.5 text-rose-200">
                    PK · {Math.floor(Math.max(0, activePkRound.endsAt ? new Date(activePkRound.endsAt).getTime() - pkNow : 0) / 60000)}:
                    {String(Math.floor((Math.max(0, new Date(activePkRound.endsAt).getTime() - pkNow) % 60000) / 1000)).padStart(2, '0')}
                  </span>
                  <span className="truncate text-pink-200">
                    {room.seats.find((seat) => seat.userId === activePkRound.playerBId)?.displayName || 'المتسابق الثاني'}
                    {' · '}{activePkRound.scoreB.toLocaleString('en-US')}
                  </span>
                </div>
                <div className="flex h-2 overflow-hidden rounded-full bg-white/10">
                  {(() => {
                    const total = activePkRound.scoreA + activePkRound.scoreB;
                    const aPercent = total > 0 ? (activePkRound.scoreA / total) * 100 : 50;
                    return (
                      <>
                        <span
                          className="h-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-[width] duration-700"
                          style={{ width: `${aPercent}%` }}
                        />
                        <span
                          className="h-full bg-gradient-to-l from-pink-500 to-rose-300 transition-[width] duration-700"
                          style={{ width: `${100 - aPercent}%` }}
                        />
                      </>
                    );
                  })()}
                </div>
              </>
            ) : (
              <p className="text-center text-xs font-semibold text-amber-100">
                {activePkRound.winnerId
                  ? `🏆 فاز ${room.seats.find((seat) => seat.userId === activePkRound.winnerId)?.displayName || 'المتسابق'} بجولة PK!`
                  : 'انتهت جولة PK بالتعادل'}
              </p>
            )}
          </section>
        ) : room.hostId === user?.id && (room.seats || []).filter((seat) => seat.userId).length >= 2 ? (
          <section className="shrink-0 flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300/25 bg-black/45 p-2">
            <span className="text-[10px] font-semibold text-amber-100">تحدي PK · دقيقتان</span>
            <select
              aria-label="المتسابق الأول"
              value={pkPlayerAId}
              onChange={(event) => setPkPlayerAId(event.target.value)}
              className="min-h-8 min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950 px-2 text-[10px] text-white"
            >
              {(room.seats || []).filter((seat) => seat.userId).map((seat) => (
                <option key={seat.userId!} value={seat.userId!}>{seat.displayName || 'متحدث'}</option>
              ))}
            </select>
            <select
              aria-label="المتسابق الثاني"
              value={pkPlayerBId}
              onChange={(event) => setPkPlayerBId(event.target.value)}
              className="min-h-8 min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950 px-2 text-[10px] text-white"
            >
              {(room.seats || []).filter((seat) => seat.userId && seat.userId !== pkPlayerAId).map((seat) => (
                <option key={seat.userId!} value={seat.userId!}>{seat.displayName || 'متحدث'}</option>
              ))}
            </select>
            <button type="button" disabled={startingPk || !pkPlayerAId || !pkPlayerBId} onClick={() => void handleStartPk()} className="min-h-8 rounded-lg bg-gradient-to-r from-rose-500 to-amber-400 px-3 text-[10px] font-semibold text-slate-950 disabled:opacity-50">
              {startingPk ? 'جارٍ البدء...' : 'ابدأ الجولة'}
            </button>
          </section>
        ) : null}

        <AnimatePresence>
          {activeRoomBanner && new Date(activeRoomBanner.expiresAt).getTime() > pkNow && (
            <motion.div
              key={activeRoomBanner.id}
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              className="pointer-events-none fixed left-3 right-3 top-14 z-[45] mx-auto max-w-2xl rounded-2xl border border-white/30 bg-slate-950/85 px-4 py-2.5 text-center shadow-xl backdrop-blur-md"
              style={{ color: activeRoomBanner.color }}
            >
              <span className="text-[10px] font-semibold opacity-80">{activeRoomBanner.displayName} · رسالة تهنئة</span>
              <p className="mt-0.5 break-words text-sm font-semibold">{activeRoomBanner.message}</p>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 2. TAKA MIC GRID */}
        <section className="shrink-0 relative z-20 shrink-0 flex flex-col justify-start pt-0">
          <div className={`grid w-full content-center justify-items-center px-1.5 grid-cols-6 gap-x-1 gap-y-1.5`}>
            {micSeats.map(renderMicSeat)}
          </div>
        </section>
        <RoomLiveFeatures
          roomId={room.id}
          roomContainerRef={roomContainerRef}
          sendChat={sendChat}
          user={user}
          likesResetVersion={likesResetVersion}
          onOpenMusic={() => setShowMusicModal(true)}
        />

        {/* 3. PUBLIC CHAT (Compact Height + 2 Filter Tabs: All/Gifts vs Chat Only) */}
        <section className="flex-1 min-h-0 flex flex-col justify-between flex-1 min-h-0 overflow-hidden px-3 pb-1 py-1 flex flex-col mt-1">
          {/* Compact Chat Filter Tabs */}
          <div className="room-keyboard-hide flex items-center gap-1.5 px-1 mb-1 shrink-0">
            <button
              type="button"
              onClick={() => setChatFilter('all')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border transition cursor-pointer ${
                chatFilter === 'all'
                  ? 'bg-[#D4AF37]/85 border-[#FCE9A6] text-[#070913]'
                  : 'bg-black/45 border-white/15 text-slate-300 hover:text-white'
              }`}
            >
              <MessageSquareText className="w-3 h-3" />
              <span>الكل / الهدايا</span>
            </button>
            <button
              type="button"
              onClick={() => setChatFilter('chat')}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border transition cursor-pointer ${
                chatFilter === 'chat'
                  ? 'bg-[#D4AF37]/85 border-[#FCE9A6] text-[#070913]'
                  : 'bg-black/45 border-white/15 text-slate-300 hover:text-white'
              }`}
            >
              <InboxIcon className="w-3 h-3" />
              <span>الدردشة فقط</span>
            </button>
          </div>

          <div ref={chatFeedRef} className="flex-1 min-h-0 overflow-y-auto mt-1 no-scrollbar space-y-1.5 px-1 py-0.5">
            {inlineSystemNotices.map((notice) => (
              <div
                key={notice.id}
                className={`w-fit max-w-full rounded-lg px-2 py-0.5 text-[10px] leading-4 ${
                  notice.variant === 'error'
                    ? 'bg-rose-950/35 text-rose-100'
                    : 'bg-emerald-950/30 text-emerald-100'
                }`}
              >
                {notice.text}
              </div>
            ))}

            {chatFilter === 'all' && (
              <div
                className="rounded-2xl border border-white/15 bg-black/60 px-3 py-1.5 text-xs leading-relaxed text-white shadow-sm "
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="font-semibold text-[#FCE9A6]">إعلان الغرفة</span>
                </div>
                <p className="text-[11px] font-semibold text-white whitespace-pre-line">
                  {room.description || 'أهلاً بكم في الغرفة الصوتية · نتمنى لكم أطيب الأوقات!'}
                </p>
              </div>
            )}

            {filteredMessages.length === 0 ? (
              <div className="rounded-xl bg-black/25 px-3 py-4 text-center text-[11px] text-slate-300">
                {chatFilter === 'chat'
                  ? 'لا توجد رسائل دردشة نصية بعد — ابدأ المحادثة!'
                  : 'لا توجد رسائل بعد.'}
              </div>
            ) : (
              filteredMessages.map((m) => {
                const senderInfo = userProfileLookup.get(m.userId);
                return (
                  <RoomChatMessageItem
                    key={m.id}
                    message={m}
                    chatBubble={m.type === 'chat' ? chatBubbleLookup[m.userId] : undefined}
                    senderAvatarUrl={senderInfo?.avatarUrl || m.avatarUrl}
                    senderFrameId={senderInfo?.frameId || m.frameId}
                    senderGender={senderInfo?.gender}
                    senderLevel={
                      giftLevelLookup[m.userId] ??
                      1
                    }
                    senderVipTier={senderInfo?.vipLevel}
                    onOpenMiniProfile={openMiniProfile}
                  />
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>
        </section>

        {/* Interactive Animated Seat Emojis Drawer */}
        <AnimatePresence>
          {showEmojiPicker && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              className="room-keyboard-hide mb-1.5 rounded-2xl bg-black/15 border border-[#F3D37A]/45 p-2.5 shadow-[0_0_24px_rgba(0,0,0,0.7)] shrink-0"
            >
              <div className="flex items-center justify-between px-1 mb-1.5">
                <span className="text-[11px] font-semibold text-[#FCE9A6]">
                  سمايلات الدردشة والمايك
                </span>
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="py-6 text-center text-[11px] font-semibold text-slate-400">تم حذف السمايلات البدائية — هذه القائمة مخصصة لسمايلات GIF / WebP المتحركة من لوحة الإدارة.</div></motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showMicReactionPicker && mySeat && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              className="room-keyboard-hide mb-1.5 rounded-2xl border border-[#F3D37A]/45 bg-[#0B0F20]/95 p-3 shadow-[0_0_24px_rgba(0,0,0,0.7)]"
            >
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-[#FCE9A6]">
                  تفاعلات المايك المتحركة
                </span>
                <button
                  type="button"
                  onClick={() => setShowMicReactionPicker(false)}
                  aria-label="إغلاق تفاعلات المايك"
                  className="text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {micReactionItems.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-slate-400">
                  لا توجد تفاعلات مرفوعة ومفعّلة حالياً.
                </p>
              ) : (
                <div className="flex max-h-36 flex-wrap justify-center gap-2 overflow-y-auto">
                  {micReactionItems.map((reaction) => (
                    <button
                      key={reaction.id}
                      type="button"
                      onClick={() => void handlePickMicReaction(reaction)}
                      title={reaction.name}
                      aria-label={reaction.name}
                      className="grid h-14 w-14 place-items-center rounded-xl border border-white/10 bg-white/5 transition hover:border-[#F3D37A]/60 hover:bg-white/10 active:scale-95"
                    >
                      <img
                        src={reaction.imageUrl}
                        alt=""
                        className="h-11 w-11 object-contain"
                      />
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {micRequest && canApproveMicRequests && (
          <div className="mb-1.5 rounded-2xl border border-[#D4AF37]/50 bg-[#15100A]/95 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-[#FCE9A6] truncate">
                طلب صعود للمايك: {micRequest.displayName}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
              type="button"
              onClick={() => { chatInputRef.current?.blur(); setShowEmojiPicker(false); setShowGiftDrawer(true); }}
              className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FEF08A] via-[#D4AF37] to-[#B45309] border border-[#FFF8DC] text-[#070913] flex items-center justify-center cursor-pointer shrink-0 shadow-[0_0_16px_rgba(212,175,55,0.65)] transition active:scale-95"
              aria-label="صندوق الهدايا"
            >
              <GiftIcon className="w-5 h-5" />
            </button>
            <button
                type="button"
                onClick={() => approveMicRequest(micRequest)}
                className="rounded-xl bg-emerald-600/80 border border-emerald-300/70 px-3 py-1 text-[10px] font-semibold text-white cursor-pointer"
              >
                موافقة
              </button>
              <button
              type="button"
              onClick={() => { chatInputRef.current?.blur(); setShowEmojiPicker(false); setShowGiftDrawer(true); }}
              className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FEF08A] via-[#D4AF37] to-[#B45309] border border-[#FFF8DC] text-[#070913] flex items-center justify-center cursor-pointer shrink-0 shadow-[0_0_16px_rgba(212,175,55,0.65)] transition active:scale-95"
              aria-label="صندوق الهدايا"
            >
              <GiftIcon className="w-5 h-5" />
            </button>
            <button
                type="button"
                onClick={() => denyMicRequest(micRequest)}
                className="rounded-xl bg-rose-950/70 border border-rose-400/50 px-3 py-1 text-[10px] font-semibold text-rose-200 cursor-pointer"
              >
                رفض
              </button>
            </div>
          </div>
        )}

        {/* 4. FIXED SINGLE-ROW BOTTOM ACTION BAR */}
        <footer className="relative z-30 shrink-0 bg-gradient-to-t from-[#070913]/95 via-[#070913]/75 to-transparent backdrop-blur-md px-2.5 py-2 pb-3">
          <div className="flex items-center gap-1.5">
            {/* 1. Public Chat Input Box */}
            <RoomChatInput
              inputRef={chatInputRef}
              roomContainerRef={roomContainerRef}
              insertEmojiRef={insertChatEmojiRef}
              onInputFocus={handleChatInputFocus}
              sendChat={sendChat}
              setShowEmojiPicker={setShowEmojiPicker}
            />

            <button
              type="button"
              onClick={() => setShowBannerComposer(true)}
              className="room-keyboard-hide grid h-9 w-9 shrink-0 place-items-center rounded-full border border-fuchsia-300/45 bg-black/55 text-fuchsia-200"
              aria-label="إرسال رسالة تهنئة عائمة مقابل 100 كوين"
              title="رسالة عائمة · 100 كوين"
            >
              <MessageSquareText className="h-4 w-4" />
            </button>

            <div className="room-keyboard-hide flex items-center gap-1.5">
            {/* 2. Interactive Seat Emojis Button (😊) */}
            <button
              type="button"
              onClick={() => {
                chatInputRef.current?.blur();
                setShowEmojiPicker((v) => !v);
              }}
              className={`w-10 h-10 rounded-full flex items-center justify-center border cursor-pointer shrink-0 transition active:scale-95 ${
                showEmojiPicker
                  ? 'bg-[#D4AF37] border-[#FFF3C4] text-[#070913] shadow-[0_0_14px_rgba(243,211,122,0.7)]'
                  : 'bg-black/60 border-white/20 text-[#FCE9A6] hover:border-[#F3D37A]/60'
              }`}
              aria-label="سمايلات تفاعلية"
              title="السمايلات التفاعلية"
            >
              <Smile className="w-5 h-5" />
            </button>
            {mySeat && (
              <button
                type="button"
                onClick={() => {
                  chatInputRef.current?.blur();
                  setShowEmojiPicker(false);
                  setShowMicReactionPicker((visible) => !visible);
                }}
                className={`w-10 h-10 rounded-full flex items-center justify-center border cursor-pointer shrink-0 transition active:scale-95 ${
                  showMicReactionPicker
                    ? 'bg-[#D4AF37] border-[#FFF3C4] text-[#070913]'
                    : 'bg-black/60 border-white/20 text-[#FCE9A6] hover:border-[#F3D37A]/60'
                }`}
                aria-label="تفاعلات المايك المتحركة"
                title="تفاعلات المايك المتحركة"
              >
                <SmilePlus className="h-5 w-5" />
              </button>
            )}

            {/* External Chats / Inbox Button (صندوق الوارد) without leaving room */}
            <button
              type="button"
              onClick={() => {
                setInboxSessionId((sessionId) => sessionId + 1);
                setShowInboxOverlay(true);
              }}
              className="w-10 h-10 rounded-full bg-black/60 border border-[#D4AF37]/45 text-[#FCE9A6] hover:border-[#FCE9A6] hover:bg-[#D4AF37]/20 flex items-center justify-center cursor-pointer shrink-0 transition active:scale-95"
              aria-label="الدردشات الخارجية"
              title="الدردشات الخارجية / صندوق الوارد"
            >
              <Mail className="w-4 h-4" />
            </button>

            {/* Mic Control Button (🎙️ / 🔇) */}
            <button
              type="button"
              onClick={() => { chatInputRef.current?.blur(); setShowEmojiPicker(false); setShowGiftDrawer(true); }}
              className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FEF08A] via-[#D4AF37] to-[#B45309] border border-[#FFF8DC] text-[#070913] flex items-center justify-center cursor-pointer shrink-0 shadow-[0_0_16px_rgba(212,175,55,0.65)] transition active:scale-95"
              aria-label="صندوق الهدايا"
            >
              <GiftIcon className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (mySeat) {
                  void handleToggleMute?.();
                } else {
                  if (canJoinMicWithoutApproval) {
                    const free = (Array.isArray(room?.seats) ? room.seats : []).find(
                      (seat) => !seat.userId && !seat.isLocked
                    );
                    if (free) void handleSeatClick(free.seatIndex);
                    else showToast('جميع المقاعد مشغولة حالياً');
                  } else {
                    void handleRequestMicAccess();
                    showToast('تم إرسال طلب الصعود إلى المايك بانتظار موافقة الوكيل');
                  }
                }
              }}
              className={`w-10 h-10 rounded-full flex items-center justify-center border cursor-pointer shrink-0 transition active:scale-95 ${
                mySeat
                  ? mySeat.isMuted
                    ? 'bg-rose-600/85 border-rose-400 text-white'
                    : 'bg-emerald-500/85 border-emerald-300 text-white shadow-[0_0_12px_rgba(16,185,129,0.55)]'
                  : 'bg-black/60 border-white/20 text-[#FCE9A6]'
              }`}
              aria-label="التحكم بالمايك"
              title={
                mySeat
                  ? mySeat.isMuted
                    ? 'فتح المايك'
                    : 'كتم المايك'
                  : 'صعود للمايك'
              }
            >
              {mySeat?.isMuted ? (
                <MicOff className="w-4 h-4" />
              ) : (
                <MicIcon className="w-4 h-4" />
              )}
            </button>
            </div>
          </div>

          {mySeat && micDenied && !mySeat.isMuted && (
            <div className="mt-1.5 flex items-center justify-center gap-2">
              <button
              type="button"
              onClick={() => { chatInputRef.current?.blur(); setShowEmojiPicker(false); setShowGiftDrawer(true); }}
              className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FEF08A] via-[#D4AF37] to-[#B45309] border border-[#FFF8DC] text-[#070913] flex items-center justify-center cursor-pointer shrink-0 shadow-[0_0_16px_rgba(212,175,55,0.65)] transition active:scale-95"
              aria-label="صندوق الهدايا"
            >
              <GiftIcon className="w-5 h-5" />
            </button>
            <button
                type="button"
                onClick={() => void handleRequestMicAccess()}
                className="rounded-full bg-[#D4AF37]/25 border border-[#D4AF37]/60 px-3 py-0.5 text-[10px] font-semibold text-[#FCE9A6] cursor-pointer"
              >
                تفعيل إذن المايكروفون
              </button>
              <button
                type="button"
                onClick={() => void handleManualSpeakToggle()}
                className="rounded-full bg-white/10 border border-white/20 px-3 py-0.5 text-[10px] font-semibold text-white cursor-pointer"
              >
                {manualSpeakPulse ? 'إيقاف نبض الصوت' : 'تجربة نبض المتحدث'}
              </button>
            </div>
          )}
        </footer>
      </div>

      {/* FLYING GIFT TRAJECTORIES TOWARD EXACT MIC COORDINATES (Non-blocking) */}
      <div className="fixed inset-0 z-40 pointer-events-none overflow-hidden">
        <AnimatePresence>
          {flyingGifts.map((fly) => {
            const start = resolveFlyStartPoint();
            return fly.recipientIds.map((rid, idx) => {
              const target = resolveRecipientPoint(rid, idx);
              const midX = (start.x + target.x) / 2 + (idx % 2 === 0 ? -24 : 24);
              const midY = Math.min(start.y, target.y) - 42;
              return (
                <React.Fragment key={`${fly.id}_${rid}_${idx}`}>
                  {/* Flying 3D Gift Orb */}
                  <motion.div
                    initial={{
                      x: start.x - 28,
                      y: start.y - 28,
                      scale: 0.45,
                      opacity: 0.95,
                    }}
                    animate={{
                      x: [start.x - 28, midX - 28, target.x - 28],
                      y: [start.y - 28, midY - 28, target.y - 28],
                      scale: [0.55, 1.5, 1.2, 0.75],
                      opacity: [0.95, 1, 1, 0],
                    }}
                    transition={{
                      duration: 1.05,
                      delay: idx * 0.05,
                      ease: 'easeInOut',
                    }}
                    className="fixed top-0 left-0 w-14 h-14 flex items-center justify-center"
                  >
                    <span className="absolute -inset-2 rounded-full bg-gradient-to-tr from-amber-400/65 via-yellow-200/35 to-rose-500/45 blur-md" />
                    <span className="absolute inset-0 rounded-full border border-[#FCE9A6]/75 shadow-[0_0_24px_rgba(251,191,36,0.95)]" />
                    <Fluent3DAsset
                      glyph={fly.gift.glyph}
                      alt={fly.gift.name}
                      priority
                      sizeClass="w-11 h-11"
                      fallbackTextClass="text-4xl"
                      className="drop-shadow-[0_6px_16px_rgba(251,191,36,0.95)]"
                    />
                    {(fly.quantity > 1 || fly.comboCount > 1) && (
                      <span className="absolute -bottom-1 -right-2 rounded-full bg-gradient-to-r from-[#FDE047] to-[#D4AF37] px-1.5 py-[1px] text-[9px] font-mono-num font-semibold text-[#070913] shadow">
                        ×{fly.quantity}
                      </span>
                    )}
                  </motion.div>

                  {/* Arrival Halo Burst on Target Mic */}
                  <motion.div
                    initial={{
                      x: target.x - 28,
                      y: target.y - 28,
                      scale: 0.2,
                      opacity: 0,
                    }}
                    animate={{
                      scale: [0.2, 1.5, 1.9],
                      opacity: [0, 0.95, 0],
                    }}
                    transition={{
                      duration: 0.65,
                      delay: 0.85 + idx * 0.05,
                      ease: 'easeOut',
                    }}
                    className="fixed top-0 left-0 w-14 h-14 rounded-full border-2 border-[#FDE047] bg-amber-400/20 shadow-[0_0_24px_rgba(251,191,36,0.9)]"
                  />
                </React.Fragment>
              );
            });
          })}
        </AnimatePresence>
      </div>

      {/* TIER 1 SIDE COMBO BANNERS & TIER 2 3-SECOND CENTER GLOWING CELEBRATION */}
      <TieredGiftEffectsOverlay
        tier1SideNotices={tier1SideNotices}
        mediumCelebrationGift={mediumCelebrationGift}
        hostName={room.hostName}
      />

      {/* TIER 3 FULLSCREEN 4.5-SECOND ROYAL GIFT CINEMA OVERLAY */}
      <DragonCinemaOverlay
        event={fullscreenGift}
        hostName={room.hostName}
        onVideoStarted={onFullscreenGiftVideoStarted}
        onVideoEnded={dismissFullscreenGift}
      />
      <VipEntranceOverlay
        entry={entryBanner}
        onVideoStarted={onEntryVideoStarted}
        onVideoEnded={dismissEntryBanner}
      />

      {/* SEAT INTERACTION SHEET */}
      <AnimatePresence>
        {seatActionTarget && seatActionTarget.userId && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:p-4"
            onClick={() => setSeatActionTarget(null)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="royal-glass room-modal-panel w-full max-w-md rounded-t-3xl sm:rounded-3xl p-5 pb-4 space-y-4"
            >
              <div className="flex items-center justify-between">
                {(() => {
                  const targetVip =
                    seatActionTarget.vipLevel ||
                    userProfileLookup.get(seatActionTarget.userId!)?.vipLevel ||
                    'none';
                  return (
                    <div className="flex items-center gap-3">
                      <AvatarWithFrame
                        src={seatActionTarget.avatarUrl}
                        alt={seatActionTarget.displayName || 'متحدث'}
                        frameId={seatActionTarget.frameId}
                        vipTier={targetVip}
                        size="md"
                      />
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="text-sm font-semibold text-white">
                            <VipUserName
                              name={seatActionTarget.displayName || 'متحدث'}
                              vipTier={targetVip}
                            />
                          </h4>
                          <VipTierBadge vipTier={targetVip} compact />
                        </div>
                        <p className="text-[11px] text-[#FCE9A6] font-mono-num">
                          مايك {seatActionTarget.seatIndex + 1} · <DiamondIcon className="inline w-3 h-3" />{' '}
                          {(seatActionTarget.receivedDiamonds || 0).toLocaleString('en-US')}
                        </p>
                      </div>
                    </div>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => setSeatActionTarget(null)}
                  className="w-8 h-8 rounded-full bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {seatActionTarget.userId === user?.id ? (
                <div className="grid grid-cols-3 gap-2">
                  <button
              type="button"
              onClick={() => { chatInputRef.current?.blur(); setShowEmojiPicker(false); setShowGiftDrawer(true); }}
              className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FEF08A] via-[#D4AF37] to-[#B45309] border border-[#FFF8DC] text-[#070913] flex items-center justify-center cursor-pointer shrink-0 shadow-[0_0_16px_rgba(212,175,55,0.65)] transition active:scale-95"
              aria-label="صندوق الهدايا"
            >
              <GiftIcon className="w-5 h-5" />
            </button>
            <button
                    type="button"
                    onClick={() => {
                      void handleToggleMute();
                      setSeatActionTarget(null);
                    }}
                    className="min-h-[44px] rounded-2xl bg-[#D4AF37]/20 border border-[#D4AF37]/50 text-[#FCE9A6] text-xs font-semibold flex flex-col items-center justify-center gap-1 cursor-pointer"
                  >
                    {seatActionTarget.isMuted ? (
                      <MicIcon className="w-4 h-4" />
                    ) : (
                      <MicOff className="w-4 h-4" />
                    )}
                    <span>{seatActionTarget.isMuted ? 'فتح المايك' : 'كتم المايك'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSeatActionTarget(null);
                      setShowMusicModal(true);
                    }}
                    className="min-h-[44px] rounded-2xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-xs font-semibold flex flex-col items-center justify-center gap-1 cursor-pointer"
                  >
                    <Music className="w-4 h-4" />
                    <span>موسيقى 🎵</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = seatActionTarget.seatIndex;
                      setSeatActionTarget(null);
                      void handleSeatClick(idx);
                    }}
                    className="min-h-[44px] rounded-2xl bg-rose-600/25 border border-rose-400/50 text-rose-200 text-xs font-semibold flex flex-col items-center justify-center gap-1 cursor-pointer"
                  >
                    <UserMinus className="w-4 h-4" />
                    <span>نزول</span>
                  </button>
                </div>
              ) : canManageSeatActions &&
                seatActionTarget.userId !== room.hostId &&
                seatActionTarget.userId !== roomOwnerId ? (
                <div
                  className={`grid gap-2 ${
                    isRoomOwner ? 'grid-cols-3' : 'grid-cols-2'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const isMuted = !seatActionTarget.isMuted;
                      void runSeatAdminAction(
                        {
                          type: 'mute_user',
                          targetUserId: seatActionTarget.userId!,
                          isMuted,
                        },
                        isMuted ? 'تم كتم المستخدم ومنعه من فتح المايك.' : 'تم فك كتم المستخدم.'
                      );
                      setSeatActionTarget(null);
                    }}
                    className="min-h-[44px] rounded-xl bg-amber-500/20 border border-amber-400/40 text-xs font-semibold text-[#FCE9A6] cursor-pointer"
                  >
                    {seatActionTarget.isMuted ? 'فك الكتم' : 'كتم'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void runSeatAdminAction(
                        {
                          type: 'temporary_kick_room',
                          targetUserId: seatActionTarget.userId!,
                          targetName: seatActionTarget.displayName || undefined,
                        },
                        'تم طرد المستخدم لمدة 3 أيام.'
                      );
                      setSeatActionTarget(null);
                    }}
                    className="min-h-[44px] rounded-xl bg-white/10 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    طرد
                  </button>
                  {isRoomOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        void runSeatAdminAction(
                          {
                            type: 'kick_room',
                            targetUserId: seatActionTarget.userId!,
                            targetName: seatActionTarget.displayName || undefined,
                          },
                          'تم حظر المستخدم نهائياً من الغرفة.'
                        );
                        setSeatActionTarget(null);
                      }}
                      className="min-h-[44px] rounded-xl bg-rose-600/30 border border-rose-400/50 text-xs font-semibold text-rose-200 cursor-pointer flex items-center justify-center gap-1"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      حظر
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const target = seatActionTarget;
                    setSeatActionTarget(null);
                    openMiniProfile(target.userId!, {
                      displayName: target.displayName || undefined,
                      avatarUrl: target.avatarUrl || undefined,
                      frameId: target.frameId || undefined,
                      level: target.level || 1,
                      femaleVerifiedBadge: target.femaleVerifiedBadge || null,
                    });
                  }}
                  className="min-h-[40px] w-full rounded-xl bg-white/10 text-white text-xs font-semibold cursor-pointer"
                >
                  عرض الملف الشخصي
                </button>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FLOATING IN-ROOM INBOX OVERLAY (Read/Reply PMs without leaving voice room!) */}
      <AnimatePresence>
        {showInboxOverlay && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-[#0d111e]"
            onClick={() => setShowInboxOverlay(false)}
          >
            <motion.div
              initial={{ y: 70, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 70, opacity: 0 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-4xl h-[86dvh] rounded-t-[28px] overflow-hidden shadow-2xl border-t border-x border-[#D4AF37]/40 bg-[#0d111e]"
            >
              <MessagesPage
                key={inboxSessionId}
                embedded
                onCloseEmbedded={() => setShowInboxOverlay(false)}
                onRechargeCoins={() => {
                  setShowInboxOverlay(false);
                  window.dispatchEvent(new Event('sada:minimize'));
                  navigate('/wallet');
                }}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showGiftDrawer && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55" onClick={() => setShowGiftDrawer(false)}>
            <motion.div
              initial={{ y: 90, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 90, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl rounded-t-3xl border-t border-[#F3D37A]/50 bg-[#0B0F1D]/95 backdrop-blur-xl p-4 pb-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {[
                    { id: 'gifts', label: 'هدايا 🎁' },
                    { id: 'lucky', label: 'الحظ 🍀' },
                    { id: 'vip', label: 'VIP 👑' },
                    { id: 'cp', label: 'CP 💖' },
                  ].map((t) => (
                    <button key={t.id} type="button" onClick={() => {
                      const next = t.id as 'gifts' | 'lucky' | 'vip' | 'cp';
                      setGiftTab(next);
                      setSelectedGiftId(roomGifts.find((gift) => gift.category === next)?.id || '');
                      if (next === 'cp' && giftRecipientId === 'ALL_SEATED') {
                        const nextRecipient = (room?.seats || []).find(
                          (seat) => seat.userId && seat.userId !== user?.id
                        )?.userId;
                        setGiftRecipientId(nextRecipient || '');
                      }
                    }}
                      className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer ${giftTab === t.id ? 'bg-gradient-to-r from-[#FEF08A] to-[#D4AF37] border-[#FFF8DC] text-[#070913]' : 'bg-white/5 border-white/10 text-slate-300'}`}>
                      {t.label}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => setShowGiftDrawer(false)} className="w-7 h-7 rounded-full bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar py-1">
                <span className="text-[11px] font-semibold text-[#FCE9A6] shrink-0">إلى:</span>
                <button
                  type="button"
                  disabled={giftTab === 'cp'}
                  onClick={() => setGiftRecipientId('ALL_SEATED')}
                  className={`flex flex-col items-center justify-center w-10 h-10 rounded-full border text-[10px] font-semibold shrink-0 cursor-pointer transition ${
                    giftTab === 'cp'
                      ? 'cursor-not-allowed opacity-35'
                      : giftRecipientId === 'ALL_SEATED'
                      ? 'bg-gradient-to-br from-[#FEF08A] to-[#D4AF37] border-[#FFF8DC] text-[#070913] scale-105 shadow-[0_0_12px_rgba(212,175,55,0.6)]'
                      : 'bg-white/10 border-white/15 text-[#FCE9A6]'
                  }`}
                  title={giftTab === 'cp' ? 'هدايا CP تُرسل إلى شخص واحد' : undefined}
                >
                  الكل
                </button>
                {(room?.seats || []).filter((s) => s.userId).map((s) => {
                  const isTarget = giftRecipientId === s.userId;
                  return (
                    <button
                      key={s.seatIndex}
                      type="button"
                      onClick={() => setGiftRecipientId(s.userId!)}
                      title={s.displayName}
                      className={`relative w-10 h-10 rounded-full shrink-0 cursor-pointer transition ${
                        isTarget
                          ? 'ring-2 ring-[#FCE9A6] scale-105 shadow-[0_0_12px_rgba(212,175,55,0.7)]'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {(s.avatar || (s as any).avatarUrl || (s.userId === user?.id ? user?.avatar : "")) ? (
                        <img src={(s.avatar || (s as any).avatarUrl || (s.userId === user?.id ? user?.avatar : ""))} alt={s.displayName} className="w-full h-full rounded-full object-cover" />
                      ) : (
                        <div className="w-full h-full rounded-full bg-slate-800 flex items-center justify-center text-xs font-semibold text-[#FCE9A6]">
                          {(s.displayName || 'U').charAt(0)}
                        </div>
                      )}
                      <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 px-1.5 rounded-full bg-gradient-to-r from-[#FEF08A] to-[#D4AF37] text-[#070913] text-[8px] font-semibold leading-tight">
                        {s.seatIndex + 1}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-4 gap-2 max-h-52 overflow-y-auto no-scrollbar py-1">
                {roomGifts.filter((g) => g.category === giftTab).map((g) => (
                  <button key={g.id} type="button" onClick={() => setSelectedGiftId(g.id)}
                    className={`relative flex flex-col items-center rounded-2xl p-2 border cursor-pointer ${selectedGiftId === g.id ? 'bg-gradient-to-b from-[#D4AF37]/30 to-[#070913] border-[#FCE9A6]' : 'bg-white/5 border-white/10'}`}>
                    {g.category === 'lucky' && <span className="absolute top-1 right-1 rounded-full bg-emerald-500/90 px-1.5 text-[8px] font-semibold text-white">x500</span>}
                    <Fluent3DAsset
                      glyph={g.glyph}
                      imageUrl={g.imageUrl}
                      alt={g.name}
                      sizeClass="w-11 h-11"
                      fallbackTextClass="text-3xl"
                    />
                    <span className="text-[10px] font-semibold text-white truncate w-full text-center">{g.name}</span>
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-num font-semibold text-[#FCE9A6]"><CoinIcon className="w-3 h-3" />{g.coins_cost.toLocaleString('en-US')}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
                <div className="flex items-center gap-1.5 text-xs font-mono-num font-semibold text-[#FCE9A6]"><CoinIcon className="w-4 h-4" /><span>{(user?.coins ?? 0).toLocaleString('en-US')}</span></div>
                <div className="flex items-center gap-1.5">
                  <div className="relative">
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={showGiftQtyOptions}
                      onClick={() => setShowGiftQtyOptions((open) => !open)}
                      className="min-w-[58px] rounded-xl border border-[#FCE9A6]/70 bg-[#D4AF37]/25 px-2.5 py-1.5 text-[11px] font-mono-num font-semibold text-[#FCE9A6] cursor-pointer"
                    >
                      x{giftQty}⌃
                    </button>
                    {showGiftQtyOptions && (
                      <div
                        role="menu"
                        className="absolute bottom-full left-0 mb-2 flex min-w-[68px] flex-col overflow-hidden rounded-xl border border-[#FCE9A6]/50 bg-[#0B0F1D] p-1 shadow-xl"
                      >
                        {[1, 10, 25, 50, 100].map((quantity) => (
                          <button
                            key={quantity}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setGiftQty(quantity);
                              setShowGiftQtyOptions(false);
                            }}
                            className={`rounded-lg px-3 py-1.5 text-left text-[11px] font-mono-num font-semibold cursor-pointer ${
                              giftQty === quantity
                                ? 'bg-[#D4AF37]/35 text-[#FCE9A6]'
                                : 'text-slate-300 hover:bg-white/10'
                            }`}
                          >
                            x{quantity}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button type="button" disabled={sendingGift || !selectedGiftId || !roomGifts.some((gift) => gift.id === selectedGiftId && gift.category === giftTab)}
                    onClick={async () => {
                      const seatedIds = (room?.seats || []).filter((s) => s.userId).map((s) => s.userId!);
                      const targets = giftRecipientId === 'ALL_SEATED' ? seatedIds : [giftRecipientId || room?.hostId].filter(Boolean) as string[];
                      if (targets.length === 0 || !selectedGiftId || !sendGiftBatch) return;
                      setSendingGift(true);
                      try { await sendGiftBatch(selectedGiftId, targets, giftQty, giftQty); setShowGiftDrawer(false); }
                      catch (err) { showToast(err instanceof Error ? err.message : 'تعذّر إرسال الهدية', 'error'); }
                      finally { setSendingGift(false); }
                    }}
                    className="gold-btn px-5 py-2 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50">
                    {sendingGift ? 'جارٍ...' : 'إرسال 🎁'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showBannerComposer && (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
            onClick={() => setShowBannerComposer(false)}
          >
            <motion.form
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.96 }}
              onSubmit={(event) => void handleSendBanner(event)}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-sm space-y-3 rounded-3xl border border-fuchsia-300/35 bg-[#0B1020] p-5 text-white shadow-2xl"
            >
              <div>
                <h2 className="font-semibold text-fuchsia-100">رسالة تهنئة عائمة</h2>
                <p className="mt-1 text-[11px] text-slate-400">تظهر للجميع أعلى الغرفة لمدة 10 ثوانٍ · 100 كوين</p>
              </div>
              <textarea
                autoFocus
                required
                maxLength={120}
                value={bannerText}
                onChange={(event) => setBannerText(event.target.value)}
                placeholder="اكتب تهنئتك..."
                className="min-h-24 w-full resize-none rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white"
              />
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2" aria-label="لون الرسالة">
                  {[
                    ['#FCE9A6', 'ذهبي'],
                    ['#FCA5A5', 'وردي'],
                    ['#93C5FD', 'أزرق'],
                    ['#86EFAC', 'أخضر'],
                    ['#F0ABFC', 'بنفسجي'],
                  ].map(([color, label]) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setBannerColor(color)}
                      title={label}
                      aria-label={label}
                      aria-pressed={bannerColor === color}
                      className={`h-6 w-6 rounded-full border-2 ${bannerColor === color ? 'border-white' : 'border-transparent'}`}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
                <span className="text-[10px] text-slate-400">{bannerText.length}/120</span>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={() => setShowBannerComposer(false)} className="min-h-11 flex-1 rounded-xl border border-white/10 text-xs font-semibold text-slate-300">
                  إلغاء
                </button>
                <button type="submit" disabled={sendingBanner || !bannerText.trim()} className="min-h-11 flex-1 rounded-xl bg-fuchsia-300 text-xs font-semibold text-slate-950 disabled:opacity-50">
                  {sendingBanner ? 'جارٍ الإرسال...' : 'إرسال · 100 كوين'}
                </button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>

      {/* LUCKY WHEEL MODAL */}
      {showWheelModal && (
        <RoomWheelGame
          roomId={room.id}
          userCoins={user?.coins ?? 0}
          members={presenceMembers}
          onPlaySpent={(coins) => void addPlayVolume(coins)}
          onSendChat={sendChat}
          onClose={() => setShowWheelModal(false)}
        />
      )}

      {showGamesOverlay && (
        <div id="room-games-overlay">
          <style>{`
            #room-games-overlay > .fixed.inset-0.z-50 {
              background: transparent !important;
              backdrop-filter: none !important;
              -webkit-backdrop-filter: none !important;
            }
            #room-games-overlay > .fixed.inset-0.z-50 > div {
              opacity: 1 !important;
              transform: none !important;
              transition: none !important;
            }
          `}</style>
          <RoomGamesModal
            roomId={room.id}
            roomTitle={room.title}
            totalVolumeCoins={totalVolumeCoins}
            mySeat={mySeat}
            micActive={micActive}
            userCoins={user?.coins ?? 0}
            onToggleMute={() => void handleToggleMute()}
            onRecharge={() => {
              setShowGamesOverlay(false);
              window.dispatchEvent(new Event('sada:minimize'));
              navigate('/wallet');
            }}
            onOpenAgency={() => {
              setShowGamesOverlay(false);
              window.dispatchEvent(new Event('sada:minimize'));
              navigate('/agency');
            }}
            onPlaySpent={(coins) => void addPlayVolume(coins)}
            onClose={() => setShowGamesOverlay(false)}
          />
        </div>
      )}

      {/* PLAY & SUPPORT LEADERBOARD + ROOM PRESENCE MODAL */}
      <AnimatePresence>
        {showLeaderboardModal && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0d111e] p-0 sm:p-4"
            onClick={() => setShowLeaderboardModal(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="royal-glass room-modal-panel w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-4 space-y-3 max-h-[82vh] flex flex-col"
            >
              <div className="flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#FDE047] to-[#B45309] text-[#070913] flex items-center justify-center shadow">
                    {leaderboardModalTab === 'presence' ? (
                      <Users className="w-5 h-5" />
                    ) : (
                      leaderboardModalTab === 'supporters' ? (
                        <GiftIcon className="w-5 h-5" />
                      ) : (
                        <TrophyIcon className="w-5 h-5" />
                      )
                    )}
                  </div>
                  <div>
                    <h3 className="text-base font-semibold gold-gradient-text">
                      {leaderboardModalTab === 'presence'
                        ? 'المتواجدون في الغرفة'
                        : leaderboardModalTab === 'supporters'
                        ? 'أكبر الداعمين في الغرفة'
                        : 'تصنيف أبطال الألعاب والمسابقات'}
                    </h3>
                    {leaderboardModalTab !== 'presence' && (
                      <p className="text-[11px] text-slate-400">
                        {leaderboardModalTab === 'supporters'
                        ? 'ترتيب الداعمين بحسب قيمة الهدايا المرسلة'
                        : 'ترتيب الأعضاء بحسب نقاط الألعاب والمسابقات'}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowLeaderboardModal(false)}
                  className="w-8 h-8 rounded-full bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {leaderboardModalTab !== 'presence' && (
                <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#070913]/85 border border-[#D4AF37]/20 shrink-0">
                  <button
                    type="button"
                    onClick={() => setLeaderboardModalTab('supporters')}
                    className={`min-h-[38px] rounded-xl px-1 text-[10px] sm:text-xs font-semibold transition cursor-pointer ${
                      leaderboardModalTab === 'supporters'
                        ? 'bg-gradient-to-r from-[#D4AF37] to-[#B58922] text-[#070913]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center justify-center gap-1">
                      <GiftIcon className="w-3.5 h-3.5" />
                      الداعمون
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeaderboardModalTab('heroes')}
                    className={`min-h-[38px] rounded-xl px-1 text-[10px] sm:text-xs font-semibold transition cursor-pointer ${
                      leaderboardModalTab === 'heroes'
                        ? 'bg-gradient-to-r from-[#D4AF37] to-[#B58922] text-[#070913]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center justify-center gap-1">
                      <TrophyIcon className="w-3.5 h-3.5" />
                      الأبطال
                    </span>
                  </button>
                </div>
              )}

              {leaderboardModalTab === 'presence' ? (
                <div className="flex-1 overflow-y-auto no-scrollbar space-y-2">
                  {unifiedPresenceList.length === 0 ? (
                    <div className="rounded-2xl bg-[#070913]/70 border border-white/10 py-10 text-center text-xs text-slate-400">
                      لا يوجد أعضاء ظاهرون في القائمة حالياً.
                    </div>
                  ) : (
                    unifiedPresenceList.map((member) => (
                      <div
                        key={member.userId}
                        className="w-full rounded-2xl border border-white/10 bg-[#070913]/80 p-3 flex items-center gap-3 text-right"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setShowLeaderboardModal(false);
                            openMiniProfile(member.userId, {
                              displayName: member.displayName,
                              avatarUrl: member.avatarUrl,
                              frameId: member.frameId,
                              vipLevel: member.vipLevel,
                            });
                          }}
                          className="shrink-0 rounded-full cursor-pointer"
                          aria-label={`فتح ملف ${member.displayName}`}
                        >
                          <AvatarWithFrame
                            src={member.avatarUrl}
                            alt={member.displayName}
                            frameId={member.frameId}
                            vipTier={member.vipLevel}
                            size="sm"
                          />
                        </button>
                        <VipUserName
                          name={member.displayName}
                          vipTier={member.vipLevel}
                          className="min-w-0 flex-1 truncate text-xs font-semibold text-white"
                        />
                        <GenderBadge gender={member.gender} />
                        <div className="flex shrink-0 items-center gap-1">
                          <span className="rounded-md border border-sky-400/40 bg-sky-500/15 px-1.5 py-[1px] text-[9px] font-semibold leading-tight text-sky-200">
                            Lv.{member.level}
                          </span>
                          <VipTierBadge vipTier={member.vipLevel} compact />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto no-scrollbar space-y-2">
                  {activeLeaderboard.length === 0 ? (
                    <div className="rounded-2xl bg-[#070913]/70 border border-white/10 py-10 text-center text-xs text-slate-400">
                      {leaderboardModalTab === 'supporters'
                        ? 'لم تُسجل هدايا داعمة في الغرفة حتى الآن.'
                        : 'لم تُسجل نقاط ألعاب أو مسابقات في الغرفة حتى الآن.'}
                    </div>
                  ) : (
                    activeLeaderboard.map((entry, idx) => {
                      const entryInfo = userProfileLookup.get(entry.userId);
                      const entryVip = entryInfo?.vipLevel || entry.vipLevel || 'none';
                      return (
                        <div
                          key={entry.userId}
                          className={`rounded-2xl border p-3 flex items-center justify-between gap-2 ${
                            idx === 0
                              ? 'bg-gradient-to-r from-[#3B2607]/85 to-[#17120A]/90 border-[#FDE047]/65'
                              : 'bg-[#070913]/80 border-white/10'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setShowLeaderboardModal(false);
                              openMiniProfile(entry.userId, {
                                displayName: entry.displayName,
                                avatarUrl: entry.avatarUrl,
                                frameId: entry.frameId,
                                vipLevel: entryVip,
                              });
                            }}
                            className="flex items-center gap-2.5 min-w-0 text-right cursor-pointer"
                          >
                            <span
                              className={`min-w-[30px] h-6 px-1 rounded-full flex items-center justify-center text-[10px] font-mono-num font-semibold shrink-0 ${
                                idx === 0
                                  ? 'bg-[#FDE047] text-[#070913]'
                                  : idx === 1
                                  ? 'bg-slate-200 text-slate-900'
                                  : idx === 2
                                  ? 'bg-amber-700 text-white'
                                  : 'bg-white/10 text-slate-300'
                              }`}
                            >
                              #{idx + 1}
                            </span>
                            <AvatarWithFrame
                              src={entry.avatarUrl}
                              alt={entry.displayName}
                              frameId={entry.frameId}
                              vipTier={entryVip}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 flex-wrap">
                                <VipUserName
                                  name={entry.displayName}
                                  vipTier={entryVip}
                                  className="text-xs font-semibold text-white truncate"
                                />
                                <VipTierBadge vipTier={entryVip} compact />
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono-num mt-0.5">
                                {leaderboardModalTab === 'supporters' ? (
                                  <span className="text-amber-300">
                                    <GiftIcon className="inline h-3 w-3" /> دعم: {entry.supportCoins.toLocaleString('en-US')}
                                  </span>
                                ) : (
                                  <span className="text-emerald-300">
                                    🎮 لعب: {entry.playCoins.toLocaleString('en-US')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>

                          <div className="text-left shrink-0">
                            <span className="block text-xs font-mono-num font-semibold text-[#FCE9A6]">
                              {(leaderboardModalTab === 'supporters'
                                ? entry.supportCoins
                                : entry.playCoins
                              ).toLocaleString('en-US')}
                            </span>
                            <span className="block text-[9px] text-slate-400">
                              {leaderboardModalTab === 'supporters' ? 'كوينز' : 'نقطة'}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* AGENCY INFORMATION MODAL */}
      <AnimatePresence>
        {showAgencyInfo && room && (
          <div
            className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
            onClick={() => setShowAgencyInfo(false)}
          >
            <motion.div
              initial={{ y: 32, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 32, opacity: 0 }}
              onClick={(event) => event.stopPropagation()}
              className="royal-glass w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="agency-info-title"
            >
              <div className="flex items-center justify-between">
                <h2 id="agency-info-title" className="text-lg font-semibold gold-gradient-text">
                  معلومات {isAgency ? 'الوكالة' : 'الغرفة'}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowAgencyInfo(false)}
                  className="w-8 h-8 rounded-full bg-white/10 text-slate-300 flex items-center justify-center cursor-pointer"
                  aria-label={`إغلاق معلومات ${isAgency ? 'الوكالة' : 'الغرفة'}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-3">
                <img
                  src={resolveAsset(room.hostAvatar)}
                  alt={room.title}
                  className="w-16 h-16 rounded-2xl object-cover border border-[#F3D37A]/60"
                />
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold text-white">{room.title}</h3>
                  <button
                    type="button"
                    onClick={() => void handleCopyAgencyId()}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-mono-num font-semibold text-amber-100  cursor-pointer hover:bg-white/15"
                  >
                    <span>ID {isAgency ? 'الوكالة' : 'الغرفة'}: {AGENCY_ID}</span>
                    {agencyIdCopied ? (
                      <Check className="w-3.5 h-3.5 text-green-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <div className="space-y-2 rounded-2xl border border-white/10 bg-black/25 p-3 text-sm">
                <div>
                  <p className="text-[10px] font-semibold text-slate-400">الوصف</p>
                  <p className="whitespace-pre-line text-slate-100">
                    {room.description || `لا يوجد وصف لـ${isAgency ? 'الوكالة' : 'الغرفة'}.`}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold text-slate-400">{isAgency ? 'الوكيل' : 'المضيف'}</p>
                  <p className="font-semibold text-[#FCE9A6]">{room.hostName || 'غير محدد'}</p>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* AGENCY SETTINGS MODAL */}
      {showSettingsModal && (canManage || canManageAgencyLock) && (
        <RoomSettingsModal
          room={room}
          extras={roomSettingsExtras}
          presenceMembers={presenceMembers}
          isOwnerOrAdmin={isOwnerOrAdmin}
          isAgency={isAgency}
          isAgencyOwner={isRoomOwner}
          isAgencyLockManager={canManageAgencyLock}
          initialTab={settingsInitialTab}
          ownedBackgrounds={ownedBackgrounds}
          onOpenStore={() => {
            window.dispatchEvent(new Event('sada:minimize'));
            navigate('/store');
          }}
          effectsMuted={effectsMuted}
          onToggleEffectsMuted={(nextMuted) => {
            setEffectsMuted(nextMuted);
            showToast(
              nextMuted
                ? '🔇 تم كتم صوت مؤثرات الهدايا والألعاب'
                : '🔊 تم تشغيل صوت مؤثرات الهدايا والألعاب'
            );
          }}
          onUpdateSettings={handleUpdateRoomSettings}
          
          onAdminAction={runAdminAction}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

          <>
            {/* ROOM MUSIC PLAYER MODAL (Device Audio File Only) */}
            {showMusicModal && (
              <RoomMusicModal
                isOnMic={Boolean(mySeat)}
                musicState={musicState}
                musicVolume={musicVolume}
                musicMutedLocally={musicMutedLocally}
                effectsMuted={effectsMuted}
                onVolumeChange={(v) => {
                  setMusicVolume(v);
                  if (v > 0 && musicMutedLocally) setMusicMutedLocally(false);
                }}
                onToggleLocalMute={() => setMusicMutedLocally(!musicMutedLocally)}
                onToggleEffectsMuted={() => {
                  const nextMuted = !effectsMuted;
                  setEffectsMuted(nextMuted);
                  showToast(
                    nextMuted
                      ? '🔇 تم كتم صوت مؤثرات الهدايا والألعاب'
                      : '🔊 تم تشغيل صوت مؤثرات الهدايا والألعاب'
                  );
                }}
                onPlayUploaded={playUploadedMusic}
                onTogglePlayPause={toggleMusicPlayPause}
                onStopMusic={stopRoomMusic}
                onClimbMic={() => {
                  const free = (Array.isArray(room?.seats) ? room.seats : []).find(
                    (s) => !s?.userId && !s?.isLocked
                  );
                  if (free) void handleSeatInteraction(free);
                }}
                onClose={() => setShowMusicModal(false)}
              />
            )}

            {/* EXIT / KEEP MINIMIZED MODAL (Portaled at z-[999999] with pointer-events-auto) */}
            {exitModalOpen && (
              <RoomExitModal
                roomTitle={room?.title || 'الغرفة'}
                roomAvatar={room?.hostAvatar || ''}
                isOnMic={Boolean(mySeat)}
                isAgency={isAgency}
                onCancel={() => {
                  setExitModalOpen(false);
                  if (!window.history.state?.inRoom) {
                    window.history.pushState({ inRoom: true }, '');
                  }
                }}
              />
            )}
          </>
        </>
      )}
      {shouldBlockAgencyRoom && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/85  p-4">
          <div className="w-full max-w-sm rounded-3xl border border-[#D4AF37]/35 bg-[#10131d] p-6 text-white shadow-2xl">
            {!agencyLockRoleChecked ? (
              <p className="text-center text-sm font-semibold text-amber-100">
                جارٍ التحقق من صلاحيات دخول الوكالة...
              </p>
            ) : (
              <>
                <div className="mb-4 flex items-center gap-2">
                  <Lock className="h-5 w-5 text-amber-300" />
                  <h2 className="text-base font-semibold text-[#FCE9A6]">
                    وكالة محمية برمز سري
                  </h2>
                </div>
                <p className="mb-4 text-xs text-slate-300">{room?.title}</p>
                {agencyEntryError && (
                  <p className="mb-3 rounded-xl border border-rose-400/30 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
                    {agencyEntryError}
                  </p>
                )}
                <form onSubmit={handleAgencyEntryPasswordSubmit} className="space-y-3">
                  <input
                    type="password"
                    inputMode="text"
                    autoComplete="current-password"
                    maxLength={4}
                    required
                    dir="ltr"
                    value={agencyEntryPassword}
                    onChange={(event) =>
                      setAgencyEntryPassword(
                        event.target.value.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 4)
                      )
                    }
                    placeholder="أدخل 4 أرقام أو أحرف"
                    className="w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-3 text-left font-mono-num text-sm text-white focus:border-amber-300 focus:outline-none"
                  />
                  <button
                    type="submit" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    className="w-full rounded-xl bg-amber-400 px-4 py-3 text-sm font-semibold text-slate-950 cursor-pointer"
                  >
                    تحقق ودخول
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => void handleLeaveLockedAgency()}
                  className="mt-3 w-full rounded-xl border border-white/15 px-4 py-2.5 text-xs font-semibold text-slate-300 cursor-pointer"
                >
                  العودة إلى القائمة
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
    </>
  );
};
