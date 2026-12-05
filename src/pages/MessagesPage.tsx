import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  Image as ImageIcon,
  Ban,
  MessageCircle,
  MoreVertical,
  Plus,
  Phone,
  Search,
  Send,
  Smile,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useMiniProfile } from '../context/MiniProfileContext';
import {
  formatShortNumericId,
  genId,
  getCachedGiftCatalog,
  getUserVipTierInfo,
  makeConversationId,
} from '../lib/sadaCatalog';
import {
  getFollowStatus,
  getPmOverviewFromSupabase,
  markPrivateMessagesReadInSupabase,
  searchUsersForFriendInSupabase,
  sendPrivateMessageInSupabase,
  toggleFollowUserInSupabase,
} from '../lib/sadaSocialService';
import { supabase } from '../lib/supabase';
import type {
  GiftItem,
  PrivateConversation,
  PrivateConversationPeer,
  PrivateMessage,
  User,
} from '../types';
import { AvatarWithFrame, VipTierBadge, VipUserName } from '../components/AvatarWithFrame';
import { GenderBadge } from '../components/GenderBadge';
import { FemaleVerifiedBadge } from '../components/FemaleVoiceVerificationCard';
import { Fluent3DAsset } from '../components/Fluent3DAsset';
import { CoinIcon, CrownIcon, DiamondIcon, InboxIcon } from '../components/AppIcons';

type InboxFilter = 'كامل' | 'غير مقروء' | 'المجموعات';
interface GroupSummary {
  id: string;
  name: string;
  avatarUrl?: string | null;
  ownerId: string;
}
interface GroupMessage {
  id: string;
  groupId: string;
  senderId: string;
  text: string;
  createdAt: string;
  sender?: User;
}
interface PrivateCallLog {
  id: string;
  caller_id: string;
  receiver_id: string;
  status: 'ringing' | 'accepted' | 'rejected' | 'ended';
  created_at: string;
  accepted_at: string | null;
  ended_at: string | null;
}

const QUANTITIES = [1, 9, 25, 50, 100] as const;
const COMBO_DURATION_MS = 3000;
const BLOCKED_USERS_SETTING = 'userBlockedUsers';

async function getBlockedUserIds(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('sada_platform_state')
    .select('settings')
    .eq('id', 'global')
    .maybeSingle();
  if (error) throw new Error(error.message);

  const settings = data?.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return [];
  const blockedUsers = (settings as Record<string, unknown>)[BLOCKED_USERS_SETTING];
  if (!blockedUsers || typeof blockedUsers !== 'object' || Array.isArray(blockedUsers)) return [];
  const userBlocked = (blockedUsers as Record<string, unknown>)[userId];
  return Array.isArray(userBlocked)
    ? userBlocked.filter((blockedId): blockedId is string => typeof blockedId === 'string')
    : [];
}

async function saveBlockedUserIds(userId: string, blockedIds: string[]): Promise<void> {
  const { data, error: readError } = await supabase
    .from('sada_platform_state')
    .select('settings')
    .eq('id', 'global')
    .maybeSingle();
  if (readError) throw new Error(readError.message);

  const currentSettings = data?.settings;
  const settings =
    currentSettings && typeof currentSettings === 'object' && !Array.isArray(currentSettings)
      ? (currentSettings as Record<string, unknown>)
      : {};
  const currentBlockedUsers = settings[BLOCKED_USERS_SETTING];
  const blockedUsers =
    currentBlockedUsers && typeof currentBlockedUsers === 'object' && !Array.isArray(currentBlockedUsers)
      ? (currentBlockedUsers as Record<string, unknown>)
      : {};
  const nextSettings = {
    ...settings,
    [BLOCKED_USERS_SETTING]: { ...blockedUsers, [userId]: blockedIds },
  };
  const { error: saveError } = data
    ? await supabase.from('sada_platform_state').update({ settings: nextSettings }).eq('id', 'global')
    : await supabase.from('sada_platform_state').upsert({ id: 'global', settings: nextSettings });
  if (saveError) throw new Error(saveError.message);
}

function compressChatImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّرت قراءة الصورة المحددة.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('تعذّر فتح الصورة المحددة.'));
      image.onload = () => {
        const maxSide = 1280;
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('تعذّر تجهيز الصورة للإرسال.'));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.78);
        if (compressed.length > 2_500_000) {
          reject(new Error('حجم الصورة بعد الضغط أكبر من الحد المسموح به.'));
          return;
        }
        resolve(compressed);
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface PmComboSession {
  gift: GiftItem;
  recipientId: string;
  quantity: number;
  comboCount: number;
  expiresAt: number;
}

const PrivateChatMessageItem = memo<{
  message: PrivateMessage;
  isMine: boolean;
  isRecipientOnline: boolean;
  isFemaleRecipient: boolean;
  onImageClick: (image: string) => void;
}>(({ message: m, isMine, isRecipientOnline, isFemaleRecipient, onImageClick }) => {
  const isImage = m.text.startsWith('data:image/');
  const displayText = isImage
    ? m.text
    : m.text.replace(/150 كوينز \+\d+ ألماسة/g, '').trim();
  return (
    <div className={`flex flex-col ${isMine ? 'items-start' : 'items-end'}`}>
      <div className="flex items-end gap-1.5">
        {(m.giftId || isImage || displayText) && (
          <div
            className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm border ${
              m.giftId
                ? 'bg-gradient-to-br from-amber-50 to-yellow-50 border-amber-300 text-amber-950'
                : isMine
                ? 'bg-emerald-700 border-emerald-700 text-white'
                : 'bg-slate-100 border-slate-200 text-slate-900'
            }`}
          >
            {m.giftId && (
              <div className="flex items-center gap-2 mb-1.5 text-xs font-semibold text-amber-900">
                <Fluent3DAsset
                  glyph={m.giftGlyph || 'تم مسح الدردشة'}
                  alt={m.giftName || 'هدية'}
                  sizeClass="w-8 h-8"
                  fallbackTextClass="text-xl"
                />
                <span>{m.giftName}</span>
              </div>
            )}
            {isImage ? (
              <button
                type="button"
                onClick={() => onImageClick(m.text)}
                className="block cursor-zoom-in"
                aria-label="تكبير الصورة"
              >
                <img
                  src={m.text}
                  alt="صورة مرسلة في المحادثة"
                  loading="lazy"
                  decoding="async"
                  className="max-h-64 max-w-full rounded-xl object-contain"
                />
              </button>
            ) : displayText ? (
              <p className="leading-relaxed">{displayText}</p>
            ) : null}
          </div>
        )}
        {!isMine && isFemaleRecipient && m.coinsPaid > 0 && m.diamondsAwarded > 0 && (
          <span className="mb-1 inline-flex shrink-0 items-center gap-0.5 rounded-full border border-sky-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 shadow-sm">
            <DiamondIcon className="h-3 w-3" />
            {m.diamondsAwarded.toLocaleString('en-US')}
          </span>
        )}
      </div>
      {isMine && (
        <span
          className={`mr-1 mt-0.5 ${
            m.isRead
              ? 'text-[#38bdf8] drop-shadow-[0_0_5px_rgba(56,189,248,0.8)]'
              : 'text-slate-400'
          }`}
          aria-label={
            m.isRead
              ? 'تمت قراءة الرسالة'
              : isRecipientOnline
              ? 'تم تسليم الرسالة والمستلم متصل'
              : 'تم إرسال الرسالة والمستلم غير متصل'
          }
        >
          {isRecipientOnline || m.isRead ? (
            <CheckCheck className="h-3.5 w-3.5" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
        </span>
      )}
    </div>
  );
});

interface PrivateConversationCardProps {
  conversation: PrivateConversation;
  active: boolean;
  isBlocked: boolean;
  menuOpen: boolean;
  onSelectPeer: (peerId: string) => void;
  onStartLongPress: (conversationId: string) => void;
  onCancelLongPress: () => void;
  onOpenMiniProfile: (userId: string, preview?: Partial<User>) => void;
  setOpenConversationMenuId: React.Dispatch<React.SetStateAction<string | null>>;
  onDeleteConversation: (conversation: PrivateConversation) => void;
  onToggleBlockedPeer: (peerId: string) => void;
}

const PrivateConversationCard = memo<PrivateConversationCardProps>(
  ({
    conversation: conv,
    active,
    isBlocked,
    menuOpen,
    onSelectPeer,
    onStartLongPress,
    onCancelLongPress,
    onOpenMiniProfile,
    setOpenConversationMenuId,
    onDeleteConversation,
    onToggleBlockedPeer,
  }) => {
    const vipTier = getUserVipTierInfo(conv.peer).key;

    return (
      <div
        onClick={() => onSelectPeer(conv.peer.id)}
        onPointerDown={() => onStartLongPress(conv.id)}
        onPointerUp={onCancelLongPress}
        onPointerLeave={onCancelLongPress}
        onPointerCancel={onCancelLongPress}
        onContextMenu={(event) => {
          event.preventDefault();
          onCancelLongPress();
          setOpenConversationMenuId(conv.id);
        }}
        className={`relative p-3.5 flex items-center gap-3 cursor-pointer transition select-none ${
          active ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
        }`}
      >
        <AvatarWithFrame
          src={conv.peer.avatarUrl}
          alt={conv.peer.displayName}
          frameId={conv.peer.frameId}
          vipTier={vipTier}
          size="md"
          onClick={() => onOpenMiniProfile(conv.peer.id, conv.peer)}
        />

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className="text-sm font-semibold text-slate-900 truncate">
                <VipUserName name={conv.peer.displayName} vipTier={vipTier} />
              </span>
              <GenderBadge gender={conv.peer.gender} />
              <VipTierBadge vipTier={vipTier} compact />
              <FemaleVerifiedBadge badge={conv.peer.femaleVerifiedBadge} />
              <span className="rounded-full bg-violet-100 text-violet-700 px-1.5 py-0.5 text-[10px] font-semibold font-mono-num">
                Lv.{conv.peer.level}
              </span>
            </div>
            {conv.pendingDiamondsForMe > 0 && (
              <span className="rounded-full bg-rose-50 text-rose-600 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold font-mono-num shrink-0">
                +{conv.pendingDiamondsForMe} <DiamondIcon className="inline h-3 w-3" />
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 truncate mt-0.5">
            {conv.lastMessage?.text.startsWith('data:image/')
              ? 'تم مسح الدردشة صورة'
              : conv.lastMessage?.text || ''}
          </p>
        </div>
        {isBlocked && (
          <span className="shrink-0 rounded-full bg-orange-50 px-2 py-1 text-[10px] font-semibold text-orange-700">
            محظور
          </span>
        )}
        <button
          type="button"
          aria-label={`خيارات محادثة ${conv.peer.displayName}`}
          aria-expanded={menuOpen}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onCancelLongPress();
            setOpenConversationMenuId((current) => (current === conv.id ? null : conv.id));
          }}
          className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
        >
          <MoreVertical className="w-4 h-4" />
        </button>
        {menuOpen && (
          <div
            className="absolute right-3 top-full z-40 mt-1 flex w-36 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => void onDeleteConversation(conv)}
              className="flex items-center gap-2 px-3 py-2.5 text-right text-xs font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              حذف
            </button>
            <button
              type="button"
              onClick={() => void onToggleBlockedPeer(conv.peer.id)}
              className="flex items-center gap-2 border-t border-slate-100 px-3 py-2.5 text-right text-xs font-semibold text-orange-700 hover:bg-orange-50 cursor-pointer"
            >
              <Ban className="w-4 h-4" />
              {isBlocked ? 'فك الحظر' : 'حظر'}
            </button>
          </div>
        )}
      </div>
    );
  }
);

const PmGiftItem = memo<{
  gift: GiftItem;
  active: boolean;
  onSelect: (giftId: string) => void;
}>(({ gift: g, active, onSelect }) => (
  <button
    type="button"
    onClick={() => onSelect(g.id)}
    className={`shrink-0 w-24 rounded-xl border p-2 text-center flex flex-col items-center gap-1 cursor-pointer transition ${
      active
        ? 'bg-[#362407] border-[#FCE9A6] shadow-[0_0_14px_rgba(243,211,122,0.45)]'
        : 'bg-white/5 border-white/10 hover:border-[#D4AF37]/50'
    }`}
  >
    <div className="relative w-11 h-11 flex items-center justify-center">
      <span
        aria-hidden="true"
        className={`absolute inset-1 rounded-full blur-sm ${
          active ? 'bg-amber-300/45' : 'bg-amber-400/15'
        }`}
      />
      <Fluent3DAsset
        glyph={g.glyph}
        imageUrl={g.imageUrl}
        alt={g.name}
        sizeClass="w-10 h-10"
        fallbackTextClass="text-2xl"
      />
    </div>
    <span className="text-[11px] font-semibold text-white line-clamp-1">{g.name}</span>
    <span className="text-[10px] font-mono-num text-[#FCE9A6] font-semibold inline-flex items-center gap-1">
      <CoinIcon className="w-3 h-3" aria-label="كوينز" />
      <span>{g.coinsCost.toLocaleString('en-US')}</span>
    </span>
  </button>
));

export interface MessagesPageProps {
  embedded?: boolean;
  initialPeerId?: string;
  onCloseEmbedded?: () => void;
  onRechargeCoins?: () => void;
}

export const MessagesPage: React.FC<MessagesPageProps> = ({
  embedded = false,
  initialPeerId,
  onCloseEmbedded,
  onRechargeCoins,
}) => {
  const navigate = useNavigate();
  const { user, updateLocalUser, onlineUserIds } = useAuth();
  const { openMiniProfile } = useMiniProfile();
  const [searchParams, setSearchParams] = useSearchParams();

  const [conversations, setConversations] = useState<PrivateConversation[]>([]);
  const [recipients, setRecipients] = useState<PrivateConversationPeer[]>([]);
  const [gifts, setGifts] = useState<GiftItem[]>(() => getCachedGiftCatalog());
  const [pmCost, setPmCost] = useState(150);
  const [pendingDiamondsTotal, setPendingDiamondsTotal] = useState(0);
  const [userFollows, setUserFollows] = useState<Record<string, string[]>>({});
  const [blockedPeerIds, setBlockedPeerIds] = useState<string[]>([]);
  const [openConversationMenuId, setOpenConversationMenuId] = useState<string | null>(null);
  const [togglingFollow, setTogglingFollow] = useState(false);

  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(initialPeerId || null);
  const selectedPeerIdRef = useRef(selectedPeerId);
  selectedPeerIdRef.current = selectedPeerId;
  const privateMessageInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const [mobileChatOpen, setMobileChatOpen] = useState(Boolean(initialPeerId));
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [isSmallViewport, setIsSmallViewport] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches
  );
  const [visualViewportRect, setVisualViewportRect] = useState(() => ({
    top: typeof window !== 'undefined' ? window.visualViewport?.offsetTop || 0 : 0,
    height: typeof window !== 'undefined' ? window.visualViewport?.height || window.innerHeight : 0,
  }));
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>('كامل');
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Add Friend Modal State
  const [showAddFriendModal, setShowAddFriendModal] = useState(false);
  const [friendQuery, setFriendQuery] = useState('');
  const [friendResults, setFriendResults] = useState<User[]>([]);
  const [friendSearching, setFriendSearching] = useState(false);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);
  const [groupText, setGroupText] = useState('');
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMemberIds, setNewGroupMemberIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  // Full-featured Gift Drawer & Combo State
  const [showGiftDrawer, setShowGiftDrawer] = useState(false);
  const [giftCategory, setGiftCategory] = useState<'fixed' | 'lucky'>('fixed');
  const [selectedGiftId, setSelectedGiftId] = useState<string>('gift_01');
  const [giftQuantity, setGiftQuantity] = useState<number>(1);
  const [comboSession, setComboSession] = useState<PmComboSession | null>(null);
  const [comboRemainingMs, setComboRemainingMs] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [celebration, setCelebration] = useState<{
    title: string;
    subtitle: string;
  } | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const messagesFeedRef = useRef<HTMLDivElement | null>(null);
  const hasLoadedOverviewRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const suppressConversationClickRef = useRef(false);
  const userRef = useRef(user);
  userRef.current = user;
  const queryTarget = !embedded ? searchParams.get('to') : null;
  const wantGift = !embedded && searchParams.get('gift') === '1';

  useEffect(() => {
    if (embedded) return;
    if (queryTarget && queryTarget !== user?.id) {
      setSelectedPeerId(queryTarget);
      setMobileChatOpen(true);
    } else {
      setSelectedPeerId(null);
      setMobileChatOpen(false);
    }
  }, [embedded, queryTarget, user?.id]);

  useEffect(() => {
    const updateViewport = () => {
      const viewport = window.visualViewport;
      window.scrollTo(0, 0);
      setIsSmallViewport(window.matchMedia('(max-width: 1023px)').matches);
      setVisualViewportRect({
        top: viewport?.offsetTop || 0,
        height: viewport?.height || window.innerHeight,
      });
    };
    updateViewport();
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  const loadOverview = useCallback(async () => {
    const currentUser = userRef.current;
    if (!currentUser?.id) return;
    try {
      const data = await getPmOverviewFromSupabase(currentUser);
      const currentBlockedPeerIds = await getBlockedUserIds(currentUser.id);
      setConversations((current) => {
        const currentByPeer = new Map<string, PrivateConversation>();
        for (const conversation of current) {
          currentByPeer.set(conversation.peer.id, conversation);
        }
        const nextPeerIds = new Set<string>();
        const next = data.conversations.map((conversation) => {
          nextPeerIds.add(conversation.peer.id);
          const pendingMessages =
            currentByPeer
              .get(conversation.peer.id)
              ?.messages.filter((message) => message.id.startsWith('pm_pending')) || [];
          const messagesById = new Map<string, PrivateMessage>();
          for (const message of [...conversation.messages, ...pendingMessages]) {
            messagesById.set(message.id, message);
          }
          const messages = Array.from(messagesById.values()).sort(
            (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
          );
          return {
            ...conversation,
            messages,
            lastMessage: messages[messages.length - 1] || null,
          };
        });

        for (const conversation of current) {
          if (nextPeerIds.has(conversation.peer.id)) continue;
          const pendingMessages = conversation.messages.filter((message) =>
            message.id.startsWith('pm_pending')
          );
          if (pendingMessages.length) {
            next.push({
              ...conversation,
              messages: pendingMessages,
              lastMessage: pendingMessages[pendingMessages.length - 1],
            });
          }
        }
        return next;
      });
      setRecipients(data.recipients);
      setBlockedPeerIds(currentBlockedPeerIds);
      setGifts(data.gifts);
      setPmCost(data.pmMessageCost);
      setPendingDiamondsTotal(data.pendingDiamondsTotal);
      setUserFollows(data.userFollows || {});

      if (!embedded) {
        if (queryTarget && queryTarget !== currentUser.id) {
          setSelectedPeerId(queryTarget);
          setMobileChatOpen(true);
          if (wantGift) {
            setShowGiftDrawer(true);
          }
        } else {
          setSelectedPeerId(null);
          setMobileChatOpen(false);
        }
      } else if (initialPeerId && initialPeerId !== currentUser.id) {
        setSelectedPeerId(initialPeerId);
        setMobileChatOpen(true);
      } else if (!hasLoadedOverviewRef.current) {
        setSelectedPeerId(null);
        setMobileChatOpen(false);
      }
      hasLoadedOverviewRef.current = true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل الرسائل الخاصة.');
    } finally {
      setLoading(false);
    }
  }, [embedded, initialPeerId, queryTarget, user?.id, wantGift]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(
    () => () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase
      .channel(`sada-pm-${embedded ? 'emb-' : ''}${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_private_messages' },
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
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [embedded, user?.id, loadOverview]);

  // Combo circular countdown ticker (3.0s)
  useEffect(() => {
    if (!comboSession) {
      setComboRemainingMs(0);
      return;
    }
    const tick = () => {
      const left = comboSession.expiresAt - Date.now();
      if (left <= 0) {
        setComboSession(null);
        setComboRemainingMs(0);
      } else {
        setComboRemainingMs(left);
      }
    };
    tick();
    const timer = window.setInterval(tick, 50);
    return () => window.clearInterval(timer);
  }, [comboSession]);

  // Debounced friend search inside "إضافة صديق" modal
  useEffect(() => {
    if ((!showAddFriendModal && !showCreateGroupModal) || !user?.id) return;
    setFriendSearching(true);
    const timer = window.setTimeout(() => {
      searchUsersForFriendInSupabase(user.id, friendQuery)
        .then((res) => setFriendResults(res))
        .catch(() => setFriendResults([]))
        .finally(() => setFriendSearching(false));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [friendQuery, showAddFriendModal, showCreateGroupModal, user?.id]);

  const loadGroups = useCallback(async () => {
    if (!user?.id) return;
    const memberships = await supabase
      .from('sada_group_members')
      .select('group_id')
      .eq('user_id', user.id);
    if (memberships.error) throw new Error(memberships.error.message);
    const groupIds = (memberships.data || []).map((row) => String(row.group_id));
    if (!groupIds.length) {
      setGroups([]);
      return;
    }
    const { data, error } = await supabase
      .from('sada_groups')
      .select('id, name, owner_id, avatar_url')
      .in('id', groupIds)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    setGroups(
      (data || []).map((row) => ({
        id: String(row.id),
        name: String(row.name),
        ownerId: String(row.owner_id),
        avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
      }))
    );
  }, [user?.id]);

  const loadGroupMessages = useCallback(async (groupId: string) => {
    const { data, error } = await supabase
      .from('sada_group_messages')
      .select('id, group_id, sender_id, text, created_at')
      .eq('group_id', groupId)
      .order('created_at', { ascending: true })
      .limit(300);
    if (error) throw new Error(error.message);
    const senderIds = Array.from(new Set((data || []).map((row) => String(row.sender_id))));
    let senders: User[] = [];
    if (senderIds.length) {
      const { data: users } = await supabase
        .from('sada_users')
        .select('id, display_name, avatar_url, frame_id, vip_level, svip_level, level')
        .in('id', senderIds);
      senders = (users || []).map((row) => ({
        id: String(row.id),
        displayName: String(row.display_name || 'عضو'),
        avatarUrl: String(row.avatar_url || 'host_male'),
        frameId: String(row.frame_id || 'frame_obsidian'),
        vipLevel: row.vip_level ? String(row.vip_level) as User['vipLevel'] : undefined,
        level: Number(row.level || 1),
      } as User));
    }
    const senderMap = new Map(senders.map((sender) => [sender.id, sender]));
    setGroupMessages(
      (data || []).map((row) => ({
        id: String(row.id),
        groupId: String(row.group_id),
        senderId: String(row.sender_id),
        text: String(row.text),
        createdAt: String(row.created_at),
        sender: senderMap.get(String(row.sender_id)),
      }))
    );
  }, []);

  useEffect(() => {
    if (inboxFilter !== 'المجموعات') return;
    void loadGroups().catch(() => setGroups([]));
  }, [inboxFilter, loadGroups]);

  useEffect(() => {
    if (!selectedGroupId) return;
    void loadGroupMessages(selectedGroupId).catch(() => setGroupMessages([]));
    const channel = supabase
      .channel(`sada-group-chat-${selectedGroupId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sada_group_messages', filter: `group_id=eq.${selectedGroupId}` },
        () => void loadGroupMessages(selectedGroupId)
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [selectedGroupId, loadGroupMessages]);

  const handleCreateGroup = async () => {
    if (!user?.id || creatingGroup) return;
    const name = newGroupName.trim();
    if (!name) return;
    setCreatingGroup(true);
    try {
      const groupId = genId('group');
      const { error } = await supabase.from('sada_groups').insert({
        id: groupId,
        name,
        owner_id: user.id,
        avatar_url: user.avatarUrl,
        created_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
      const memberIds = Array.from(new Set([user.id, ...newGroupMemberIds]));
      const { error: membersError } = await supabase
        .from('sada_group_members')
        .insert(memberIds.map((memberId) => ({
          group_id: groupId,
          user_id: memberId,
          role: memberId === user.id ? 'owner' : 'member',
        })));
      if (membersError) throw new Error(membersError.message);
      setShowCreateGroupModal(false);
      setNewGroupName('');
      setNewGroupMemberIds([]);
      setSelectedGroupId(groupId);
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر إنشاء المجموعة.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleSendGroupMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user?.id || !selectedGroupId || !groupText.trim()) return;
    const text = groupText.trim();
    setGroupText('');
    const { error } = await supabase.from('sada_group_messages').insert({
      id: genId('gmsg'),
      group_id: selectedGroupId,
      sender_id: user.id,
      text,
      created_at: new Date().toISOString(),
    });
    if (error) setError(error.message);
  };

  const activeConversation = useMemo(
    () => conversations.find((c) => c.peer.id === selectedPeerId) || null,
    [conversations, selectedPeerId]
  );

  const activePeer = useMemo(() => {
    if (activeConversation) return activeConversation.peer;
    return recipients.find((r) => r.id === selectedPeerId) || null;
  }, [activeConversation, recipients, selectedPeerId]);

  const [privateCallLogs, setPrivateCallLogs] = useState<PrivateCallLog[]>([]);
  useEffect(() => {
    if (!user?.id || !activePeer?.id || inboxFilter === 'المجموعات') {
      setPrivateCallLogs([]);
      return;
    }
    let active = true;
    const loadCallLogs = async () => {
      const { data, error: queryError } = await supabase
        .from('sada_private_calls')
        .select('id, caller_id, receiver_id, status, created_at, accepted_at, ended_at')
        .or(`and(caller_id.eq.${user.id},receiver_id.eq.${activePeer.id}),and(caller_id.eq.${activePeer.id},receiver_id.eq.${user.id})`)
        .order('created_at', { ascending: false })
        .limit(50);
      if (queryError) {
        console.error('Unable to load private call history:', queryError.message);
        return;
      }
      if (active) setPrivateCallLogs((data || []) as PrivateCallLog[]);
    };
    void loadCallLogs();
    const channel = supabase
      .channel(`sada-private-call-history-${user.id}-${activePeer.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sada_private_calls' },
        () => void loadCallLogs()
      )
      .subscribe();
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [activePeer?.id, inboxFilter, user?.id]);

  const conversationTimeline = useMemo(() => {
    const messages = (activeConversation?.messages || []).map((message) => ({
      type: 'message' as const,
      createdAt: message.createdAt,
      message,
    }));
    const calls = privateCallLogs
      .filter((entry) => entry.status === 'rejected' || entry.status === 'ended')
      .map((entry) => ({ type: 'call' as const, createdAt: entry.created_at, call: entry }));
    return [...messages, ...calls].sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    );
  }, [activeConversation?.messages, privateCallLogs]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      const isGroupConversation = 'type' in c && c.type === 'group';
      if (inboxFilter === 'المجموعات' ? !isGroupConversation : isGroupConversation) {
        return false;
      }
      if (
        inboxFilter === 'غير مقروء' &&
        !c.messages.some((m) => m.recipientId === user?.id && !m.isRead)
      ) return false;
      if (q) {
        const numId = formatShortNumericId(c.peer.id).toLowerCase();
        if (
          !c.peer.displayName.toLowerCase().includes(q) &&
          !numId.includes(q)
        ) {
          return false;
        }
      }
      return true;
    }).slice().sort((a, b) =>
      Date.parse(b.lastMessage?.createdAt || '') - Date.parse(a.lastMessage?.createdAt || '')
    );
  }, [conversations, inboxFilter, searchQuery, user?.id]);

  const isPeerOnline = useCallback(
    (peer: PrivateConversationPeer) => {
      if (onlineUserIds.includes(peer.id)) return true;
      if (!peer.lastSeen) return false;
      const ms = new Date(peer.lastSeen).getTime();
      return Number.isFinite(ms) && Date.now() - ms <= 5 * 60 * 1000;
    },
    [onlineUserIds]
  );

  const fixedGifts = useMemo(() => gifts.filter((g) => g.category !== 'lucky'), [gifts]);
  const luckyGifts = useMemo(() => gifts.filter((g) => g.category === 'lucky'), [gifts]);
  const visibleGifts = giftCategory === 'lucky' ? luckyGifts : fixedGifts;
  const selectedGift = useMemo(
    () =>
      gifts.find((g) => g.id === selectedGiftId) ||
      visibleGifts[0] ||
      gifts[0] ||
      null,
    [gifts, selectedGiftId, visibleGifts]
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const feed = messagesFeedRef.current;
      if (feed) {
        feed.scrollTop = feed.scrollHeight;
      }
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);

    return () => window.clearTimeout(timeout);
  }, [activeConversation?.messages, mobileChatOpen, privateCallLogs]);

  useEffect(() => {
    if (!user?.id || !selectedPeerId || !activeConversation) return;
    const hasUnreadIncoming = activeConversation.messages.some(
      (message) => message.recipientId === user.id && !message.isRead
    );
    if (!hasUnreadIncoming) return;

    void markPrivateMessagesReadInSupabase(user.id, activeConversation.id)
      .then(() => loadOverview())
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'تعذّر تحديث حالة قراءة الرسائل.');
      });
  }, [activeConversation, loadOverview, selectedPeerId, user?.id]);

  const handleSelectPeer = useCallback(
    (peerId: string) => {
      setOpenConversationMenuId(null);
      setSelectedPeerId(peerId);
      setMobileChatOpen(true);
      if (!embedded) {
        setSearchParams({ to: peerId });
      }
      setError(null);
    },
    [embedded, setSearchParams]
  );
  const handleConversationCardSelect = useCallback(
    (peerId: string) => {
      if (suppressConversationClickRef.current) {
        suppressConversationClickRef.current = false;
        return;
      }
      handleSelectPeer(peerId);
    },
    [handleSelectPeer]
  );

  const handleRechargeAction = () => {
    setShowGiftDrawer(false);
    if (onRechargeCoins) {
      onRechargeCoins();
    } else {
      navigate('/wallet');
    }
  };

  const handleSend = async (
    e?: React.FormEvent,
    giftId?: string,
    qty = 1,
    comboCount = 1,
    messageText?: string
  ) => {
    if (e) e.preventDefault();
    if (sending || !user || !selectedPeerId) return;
    const outgoingText = messageText ?? text.trim();
    if (!giftId && !outgoingText) return;

    const peer = activePeer;
    const isChargeable = Boolean(
      user.gender === 'male' &&
        peer?.gender === 'female' &&
        !getFollowStatus(userFollows, user.id, peer.id).isMutual
    );
    const optimisticMessageId = !giftId ? genId('pm_pending') : null;
    const conversationId =
      activeConversation?.id || makeConversationId(user.id, selectedPeerId);
    const optimisticMessage: PrivateMessage | null =
      optimisticMessageId && peer
        ? {
            id: optimisticMessageId,
            conversationId,
            senderId: user.id,
            recipientId: selectedPeerId,
            text: outgoingText,
            coinsPaid: isChargeable ? pmCost : 0,
            diamondsPotential: 0,
            diamondsClaimed: false,
            diamondsAwarded: 0,
            isRead: false,
            createdAt: new Date().toISOString(),
            repliedAt: null,
          }
        : null;

    setSending(true);
    setError(null);
    try {
      const recipientBlockedIds = await getBlockedUserIds(selectedPeerId);
      if (recipientBlockedIds.includes(user.id)) {
        throw new Error('لا يمكنك إرسال رسائل إلى هذا المستخدم لأنه قام بحظرك.');
      }
      if (optimisticMessage && peer) {
        setConversations((current) => {
          const existingConversation = current.find(
            (conversation) => conversation.peer.id === selectedPeerId
          );
          if (existingConversation) {
            return current.map((conversation) =>
              conversation.peer.id === selectedPeerId
                ? {
                    ...conversation,
                    messages: [...conversation.messages, optimisticMessage],
                    lastMessage: optimisticMessage,
                  }
                : conversation
            );
          }
          return [
            {
              id: conversationId,
              peer,
              messages: [optimisticMessage],
              pendingDiamondsForMe: 0,
              lastMessage: optimisticMessage,
            },
            ...current,
          ];
        });
      }
      if (!giftId && !messageText) setText('');
      const res = await sendPrivateMessageInSupabase(user, {
        recipientId: selectedPeerId,
        text: giftId ? '' : outgoingText,
        giftId,
        quantity: qty,
        comboCount,
      });

      const { data: savedMessage, error: saveError } = await supabase
        .from('sada_private_messages')
        .select('id, conversation_id, sender_id, recipient_id, text, is_read')
        .eq('id', res.message.id)
        .maybeSingle();
      if (saveError) throw new Error(saveError.message);
      if (
        !savedMessage ||
        savedMessage.conversation_id !== res.message.conversationId ||
        savedMessage.sender_id !== user.id ||
        savedMessage.recipient_id !== selectedPeerId ||
        savedMessage.text !== res.message.text ||
        typeof savedMessage.is_read !== 'boolean'
      ) {
        throw new Error('تعذّر تأكيد حفظ الرسالة في المحادثة.');
      }

      updateLocalUser(res.user);
      if (optimisticMessage) {
        setConversations((current) =>
          current.map((conversation) => {
            if (conversation.peer.id !== selectedPeerId) return conversation;
            const messages = conversation.messages.filter(
              (message) => message.id !== res.message.id
            );
            const pendingIndex = messages.findIndex(
              (message) => message.id === optimisticMessageId
            );
            if (pendingIndex >= 0) {
              messages[pendingIndex] = res.message;
            } else {
              messages.push(res.message);
            }
            messages.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
            return {
              ...conversation,
              messages,
              lastMessage: messages[messages.length - 1] || null,
            };
          })
        );
      }
      if (giftId) {
        setShowGiftDrawer(false);
        const sentGift = gifts.find((g) => g.id === giftId);
        if (sentGift) {
          setComboSession({
            gift: sentGift,
            recipientId: selectedPeerId,
            quantity: qty,
            comboCount,
            expiresAt: Date.now() + COMBO_DURATION_MS,
          });
          setComboRemainingMs(COMBO_DURATION_MS);
        }
      }
      void loadOverview();

      if (res.unlockedReplyDiamonds > 0) {
        setCelebration({
          title: 'تم مسح الدردشة تمت إضافة الألماس لمحفظتك تلقائياً!',
          subtitle: `حصلت على +${res.unlockedReplyDiamonds.toLocaleString('en-US')} ألماسة فور الرد على الرسالة الخاصة.`,
        });
        setTimeout(() => setCelebration(null), 4800);
      } else if (res.luckyMultiplier && res.luckyBonusCoins) {
        setCelebration({
          title: `تم مسح الدردشة مضاعف هدية الحظ ×${res.luckyMultiplier}!`,
          subtitle: `أُضيف +${res.luckyBonusCoins.toLocaleString('en-US')} كوينز لرصيدك و +${res.giftDiamondsAwarded.toLocaleString('en-US')} ألماسة للمستلم.`,
        });
        setTimeout(() => setCelebration(null), 4800);
      } else if (res.giftDiamondsAwarded > 0) {
        setCelebration({
          title: 'تم مسح الدردشة تم إرسال الهدية الخاصة بنجاح!',
          subtitle: `تم تحويل +${res.giftDiamondsAwarded.toLocaleString('en-US')} ألماسة إلى محفظة ${activePeer?.displayName || 'المستلم'} تلقائياً.`,
        });
        setTimeout(() => setCelebration(null), 4200);
      }
    } catch (err) {
      if (optimisticMessageId) {
        setConversations((current) =>
          current.map((conversation) =>
            conversation.peer.id === selectedPeerId
              ? {
                  ...conversation,
                  messages: conversation.messages.filter(
                    (message) => message.id !== optimisticMessageId
                  ),
                  lastMessage:
                    conversation.messages
                      .filter((message) => message.id !== optimisticMessageId)
                      .slice(-1)[0] || null,
                }
              : conversation
          )
        );
      }
      setError(err instanceof Error ? err.message : 'تعذّر إرسال الرسالة الخاصة.');
      setComboSession(null);
    } finally {
      setSending(false);
    }
  };

  const handleComboTap = async () => {
    if (!comboSession || !user) return;
    const batchCost = comboSession.gift.coinsCost * comboSession.quantity;
    if (user.coins < batchCost) {
      setComboSession(null);
      setError('رصيد الكوينز لا يكفي للاستمرار في الـ Combo');
      return;
    }
    const nextCombo = comboSession.comboCount + 1;
    const snap = comboSession;
    setComboSession({
      ...snap,
      comboCount: nextCombo,
      expiresAt: Date.now() + COMBO_DURATION_MS,
    });
    setComboRemainingMs(COMBO_DURATION_MS);
    await handleSend(undefined, snap.gift.id, snap.quantity, nextCombo);
  };

  const handleToggleFollowPeer = async (targetId?: string) => {
    const uid = targetId || activePeer?.id;
    if (!user?.id || !uid) return;
    setTogglingFollow(true);
    try {
      const next = await toggleFollowUserInSupabase(user.id, uid);
      setUserFollows(next.userFollows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحديث المتابعة.');
    } finally {
      setTogglingFollow(false);
    }
  };

  const handleDeleteConversation = useCallback(
    async (conversation: PrivateConversation) => {
      try {
        const { error: deleteError } = await supabase
          .from('sada_private_messages')
          .delete()
          .not('id', 'is', null)
          .eq('conversation_id', conversation.id);
        if (deleteError) throw new Error(deleteError.message);

        setConversations((current) => current.filter((item) => item.id !== conversation.id));
        setOpenConversationMenuId(null);
        if (selectedPeerIdRef.current === conversation.peer.id) {
          setSelectedPeerId(null);
          setMobileChatOpen(false);
          if (!embedded) {
            setSearchParams((current) => {
              const next = new URLSearchParams(current);
              next.delete('to');
              next.delete('gift');
              return next;
            }, { replace: true });
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذّر حذف المحادثة.');
      }
    },
    [embedded, setSearchParams]
  );

  const handleToggleBlockedPeer = useCallback(
    async (peerId: string) => {
      if (!user?.id) return;
      const nextBlockedPeerIds = blockedPeerIds.includes(peerId)
        ? blockedPeerIds.filter((id) => id !== peerId)
        : [...blockedPeerIds, peerId];
      try {
        await saveBlockedUserIds(user.id, nextBlockedPeerIds);
        setBlockedPeerIds(nextBlockedPeerIds);
        setOpenConversationMenuId(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذّر تحديث قائمة الحظر.');
      }
    },
    [blockedPeerIds, user?.id]
  );

  const startConversationLongPress = useCallback((conversationId: string) => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
    }
    suppressConversationClickRef.current = false;
    longPressTimerRef.current = window.setTimeout(() => {
      setOpenConversationMenuId(conversationId);
      suppressConversationClickRef.current = true;
      longPressTimerRef.current = null;
    }, 500);
  }, []);

  const cancelConversationLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const followRel =
    user && activePeer
      ? getFollowStatus(userFollows, user.id, activePeer.id)
      : { iFollowThem: false, theyFollowMe: false, isMutual: false };
  const isMutualFriends = followRel.isMutual;
  const handleImageSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('يرجى اختيار ملف صورة صالح.');
      return;
    }
    try {
      const compressed = await compressChatImage(file);
      await handleSend(undefined, undefined, 1, 1, compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر إرسال الصورة.');
    }
  };

  const giftTotalCost = selectedGift ? selectedGift.coinsCost * giftQuantity : 0;
  const canAffordGift = giftTotalCost <= (user?.coins ?? 0);

  const comboProgress = Math.max(0, Math.min(1, comboRemainingMs / COMBO_DURATION_MS));
  const comboCircleRadius = 29;
  const comboCircumference = 2 * Math.PI * comboCircleRadius;

  return (
    <div className="h-full min-h-0 flex flex-col overflow-hidden bg-[#F5F6FA]">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-100 pt-[max(env(safe-area-inset-top),32px)] shrink-0">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {embedded && onCloseEmbedded && (
              <button
                type="button"
                onClick={onCloseEmbedded}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                aria-label="إغلاق صندوق الوارد"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <h1 className="flex items-center gap-2 text-lg sm:text-xl font-semibold text-slate-900">
              <InboxIcon className="h-6 w-6" />
              صندوق الوارد
            </h1>
          </div>

          <div className="flex items-center gap-2">
            {pendingDiamondsTotal > 0 && (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 font-mono-num">
                +{pendingDiamondsTotal} <DiamondIcon className="inline h-3 w-3" />
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowAddFriendModal(true)}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2.5 h-9 text-xs font-semibold text-emerald-800 cursor-pointer transition"
              title="إضافة صديق بالاسم أو الـ ID"
            >
              <UserPlus className="w-4 h-4" />
              <span className="hidden sm:inline">إضافة صديق</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSearchBar((prev) => !prev)}
              className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
              title="بحث في المحادثات"
            >
              <Search className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showSearchBar && (
          <div className="max-w-5xl mx-auto px-4 pb-3">
            <input
              ref={privateMessageInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث باسم العضو أو الـ ID في صندوق الوارد..."
              className="w-full rounded-2xl bg-slate-100 border border-slate-200 px-4 py-2 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
            />
          </div>
        )}
      </header>

      <div
        className={
          embedded
            ? 'flex-1 min-h-0 overflow-y-auto touch-pan-y px-3 py-3 space-y-3'
            : 'w-full max-w-5xl mx-auto flex-1 min-h-0 overflow-hidden px-3.5 sm:px-5 pt-3 flex flex-col gap-3'
        }
      >

        {/* Celebratory Diamond Banner */}
        <AnimatePresence>
          {celebration && (
            <motion.div
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10 }}
              className="shrink-0 rounded-2xl border border-amber-300 bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-3 text-white shadow-lg flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-sm font-semibold">{celebration.title}</p>
                <p className="text-xs text-emerald-50 mt-0.5">{celebration.subtitle}</p>
              </div>
              <Sparkles className="w-5 h-5 text-amber-200 shrink-0" />
            </motion.div>
          )}
        </AnimatePresence>

        {error && (
          <div className="shrink-0 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-700">
            {error}
          </div>
        )}

        {/* Main Split Layout */}
        <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Inbox List Panel */}
          <aside
            className={`lg:col-span-5 min-h-0 flex flex-col gap-3 ${
              mobileChatOpen ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {!embedded && (
              <button
                type="button"
                onClick={() => setShowRulesModal(true)}
                className="w-full rounded-3xl bg-gradient-to-r from-[#8B5CF6] via-[#9333EA] to-[#6366F1] p-4 text-white text-right shadow-md hover:brightness-105 transition cursor-pointer flex items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold">
                    <Sparkles className="w-3 h-3 text-amber-200" />
                    <span>صَدَى - SADA</span>
                  </div>
                  <h2 className="text-lg font-semibold leading-tight">قواعد المستخدم</h2>
                  <p className="text-[11px] text-purple-100">
                    حافظ على الأجواء الجيدة: نصائح مجتمع صَدَى - SADA
                  </p>
                </div>
                <div className="w-14 h-14 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-3xl shrink-0">
                  تم مسح الدردشة
                </div>
              </button>
            )}

            {/* Horizontal Users Strip (real online dots only) */}
            <div className="light-card rounded-2xl p-3">
              {recipients.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-2">
                  لا يوجد أعضاء مسجلون آخرون بعد.
                </p>
              ) : (
                <div className="flex items-center gap-3 overflow-x-auto touch-pan-x no-scrollbar pb-1">
                  {recipients.map((rec) => {
                    const live = isPeerOnline(rec);
                    return (
                      <div
                        key={rec.id}
                        className="flex flex-col items-center gap-1 shrink-0 w-16"
                      >
                        <div className="relative">
                          <AvatarWithFrame
                            src={rec.avatarUrl}
                            alt={rec.displayName}
                            frameId={rec.frameId}
                            vipTier={getUserVipTierInfo(rec).key}
                            size="md"
                            onClick={() => openMiniProfile(rec.id, rec)}
                          />
                          {live && (
                            <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white z-20" />
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectPeer(rec.id)}
                          className="rounded-full bg-sky-500 text-white px-2 py-0.5 text-[9px] font-semibold cursor-pointer whitespace-nowrap"
                        >
                          تم مسح الدردشة محادثة
                        </button>
                        <span className="inline-flex w-full items-center justify-center gap-1 text-[10px] font-semibold text-slate-700 truncate">
                          {rec.displayName}
                          <GenderBadge gender={rec.gender} />
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Filter Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto touch-pan-x no-scrollbar">
              {(['كامل', 'غير مقروء', 'المجموعات'] as InboxFilter[]).map(
                (tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setInboxFilter(tab)}
                    className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition ${
                      inboxFilter === tab
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-300'
                        : 'bg-white text-slate-500 border border-slate-200/80'
                    }`}
                  >
                    {tab}
                  </button>
                )
              )}
              {inboxFilter === 'المجموعات' && (
                <button
                  type="button"
                  onClick={() => {
                    setFriendQuery('');
                    setFriendResults([]);
                    setShowCreateGroupModal(true);
                  }}
                  className="rounded-xl px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer bg-emerald-700 text-white flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إنشاء مجموعة جديدة
                </button>
              )}
            </div>

            {/* Real Conversations List from Supabase */}
            <div className="light-card flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y rounded-3xl divide-y divide-slate-100">
              {loading ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  جارٍ تحميل المحادثات...
                </div>
              ) : inboxFilter === 'المجموعات' ? (
                groups.length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-xs text-slate-500">أنت غير منضم إلى أي مجموعة بعد.</p>
                    <button
                      type="button"
                      onClick={() => setShowCreateGroupModal(true)}
                      className="rounded-xl bg-emerald-700 text-white px-4 py-2 text-xs font-semibold cursor-pointer"
                    >
                      + إنشاء مجموعة جديدة
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {groups.map((group) => (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => {
                          setSelectedGroupId(group.id);
                          setMobileChatOpen(true);
                        }}
                        className={`w-full p-3 flex items-center gap-3 text-right cursor-pointer ${
                          selectedGroupId === group.id ? 'bg-emerald-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-semibold">
                          {group.name.slice(0, 1)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">{group.name}</p>
                          <p className="text-[10px] text-slate-500">محادثة جماعية</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : filteredConversations.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs text-slate-500">
                    لا توجد محادثات خاصة بعد. اختر أي عضو أو اضغط "إضافة صديق" لبدء المراسلة!
                  </p>
                </div>
              ) : (
                filteredConversations.map((conversation) => (
                  <PrivateConversationCard
                    key={conversation.id}
                    conversation={conversation}
                    active={conversation.peer.id === selectedPeerId}
                    isBlocked={blockedPeerIds.includes(conversation.peer.id)}
                    menuOpen={openConversationMenuId === conversation.id}
                    onSelectPeer={handleConversationCardSelect}
                    onStartLongPress={startConversationLongPress}
                    onCancelLongPress={cancelConversationLongPress}
                    onOpenMiniProfile={openMiniProfile}
                    setOpenConversationMenuId={setOpenConversationMenuId}
                    onDeleteConversation={handleDeleteConversation}
                    onToggleBlockedPeer={handleToggleBlockedPeer}
                  />
                ))
              )}
            </div>
          </aside>

          {/* Active Conversation Window */}
          {(() => {
            if (embedded && !selectedPeerId) return null;
            if (inboxFilter === 'المجموعات' && selectedGroupId) {
              const group = groups.find((item) => item.id === selectedGroupId);
              return (
                <section
                  className={
                    embedded
                      ? 'light-card lg:col-span-7 h-[72dvh] max-h-[580px] min-h-0 overflow-hidden rounded-3xl flex flex-col'
                      : `fixed inset-x-0 z-[9999] flex flex-col bg-slate-50 overflow-hidden ${mobileChatOpen ? 'flex' : 'hidden'}`
                  }
                  style={!embedded ? { top: `${visualViewportRect.top}px`, height: `${visualViewportRect.height}px` } : undefined}
                >
                  <div className="shrink-0 bg-white border-b border-slate-200 px-4 py-3 flex items-center gap-3 pt-[max(env(safe-area-inset-top),32px)]">
                    <button
                      type="button"
                      onClick={() => setSelectedGroupId(null)}
                      className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer lg:hidden"
                      aria-label="رجوع للمجموعات"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-semibold">
                      {group?.name.slice(0, 1) || 'م'}
                    </div>
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">{group?.name || 'المجموعة'}</h2>
                      <p className="text-[10px] text-slate-500">محادثة جماعية فورية</p>
                    </div>
                  </div>
                  <div ref={messagesFeedRef} className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                    {groupMessages.length === 0 ? (
                      <p className="text-center text-xs text-slate-400 py-10">ابدأ المحادثة الجماعية بكتابة أول رسالة.</p>
                    ) : (
                      groupMessages.map((message) => (
                        <div key={message.id} className={`flex ${message.senderId === user?.id ? 'justify-end' : 'justify-start'}`}>
                          <div className="flex items-end gap-2 max-w-[85%]">
                            {message.senderId !== user?.id && (
                              <AvatarWithFrame
                                src={message.sender?.avatarUrl || 'host_male'}
                                alt={message.sender?.displayName || 'عضو'}
                                frameId={message.sender?.frameId}
                                vipTier={getUserVipTierInfo(message.sender || {}).key}
                                size="xs"
                              />
                            )}
                            <div className={`rounded-2xl px-3 py-2 ${message.senderId === user?.id ? 'bg-emerald-700 text-white' : 'bg-white border border-slate-200 text-slate-900'}`}>
                              {message.senderId !== user?.id && (
                                <p className="text-[10px] font-semibold text-emerald-700 mb-1">{message.sender?.displayName || 'عضو'}</p>
                              )}
                              <p className="text-sm break-words">{message.text}</p>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                    <div ref={endRef} />
                  </div>
                  <form onSubmit={handleSendGroupMessage} className="shrink-0 bg-white border-t border-slate-200 p-3 flex gap-2">
                    <input
                      value={groupText}
                      onChange={(event) => setGroupText(event.target.value)}
                      placeholder="اكتب رسالة للمجموعة..."
                      className="flex-1 rounded-2xl bg-slate-100 border border-slate-200 px-3.5 py-2 text-sm text-slate-900"
                    />
                    <button type="submit" disabled={!groupText.trim()} className="rounded-2xl bg-emerald-700 text-white px-4 text-xs font-semibold flex items-center gap-1 disabled:opacity-50">
                      <Send className="w-4 h-4" />
                      إرسال
                    </button>
                  </form>
                </section>
              );
            }
            const chatSection = (
          <section
            className={
              embedded
                ? 'light-card lg:col-span-7 h-[72dvh] max-h-[580px] min-h-0 overflow-hidden rounded-3xl px-3 pt-3 pb-2.5 sm:px-5 sm:pt-4 sm:pb-3 flex flex-col relative'
                : `fixed inset-x-0 z-[9999] flex flex-col bg-slate-50 overflow-hidden ${mobileChatOpen && activePeer ? 'flex' : 'hidden'}`
            }
            style={
              !embedded
                ? {
                    top: `${visualViewportRect.top}px`,
                    height: `${visualViewportRect.height}px`,
                  }
                : undefined
            }
          >
            {activePeer ? (
              <>
                <div className="shrink-0 bg-white border-b border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2 z-20 pt-[max(env(safe-area-inset-top),32px)]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileChatOpen(false);
                        setShowEmojiPicker(false);
                        if (!embedded) {
                          setSearchParams((current) => {
                            const next = new URLSearchParams(current);
                            next.delete('to');
                            next.delete('gift');
                            return next;
                          }, { replace: true });
                        }
                      }}
                      className="lg:hidden w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer shrink-0"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <AvatarWithFrame
                      src={activePeer.avatarUrl}
                      alt={activePeer.displayName}
                      frameId={activePeer.frameId}
                      vipTier={getUserVipTierInfo(activePeer).key}
                      size="sm"
                      onClick={() => openMiniProfile(activePeer.id, activePeer)}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="text-sm font-semibold text-slate-900 truncate">
                          <VipUserName name={activePeer.displayName} vipTier={getUserVipTierInfo(activePeer).key} />
                        </h2>
                        <GenderBadge gender={activePeer.gender} />
                        <VipTierBadge vipTier={getUserVipTierInfo(activePeer).key} compact />
                        <FemaleVerifiedBadge badge={activePeer.femaleVerifiedBadge} />
                        <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                          <CrownIcon className="w-3 h-3" />
                          Lv.{activePeer.level}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={blockedPeerIds.includes(activePeer.id)}
                      onClick={() => {
                        window.dispatchEvent(
                          new CustomEvent('sada:start-private-call', { detail: { peer: activePeer } })
                        );
                      }}
                      className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/10 text-amber-700 hover:bg-[#D4AF37]/20 disabled:opacity-40"
                      aria-label={`اتصال صوتي بـ ${activePeer.displayName}`}
                      title="اتصال صوتي"
                    >
                      <Phone className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={togglingFollow}
                      onClick={() => void handleToggleFollowPeer()}
                      className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border flex items-center gap-1 cursor-pointer transition disabled:opacity-50 ${
                        isMutualFriends
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                          : followRel.iFollowThem
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                      }`}
                    >
                      {isMutualFriends ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>أصدقاء تم مسح الدردشة</span>
                        </>
                      ) : followRel.iFollowThem ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>متابع ✓</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>متابعة</span>
                        </>
                      )}
                    </button>

                  </div>
                </div>

                {/* Messages Feed */}
                <div ref={messagesFeedRef} className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-3 space-y-2">
                  {conversationTimeline.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-center px-6">
                      <p className="text-sm font-semibold text-slate-800">
                        ابدأ محادثة خاصة مع {activePeer.displayName}
                      </p>
                    </div>
                  ) : (
                    conversationTimeline.map((item) => {
                      if (item.type === 'call') {
                        const duration = item.call.accepted_at && item.call.ended_at
                          ? Math.max(0, Math.floor((Date.parse(item.call.ended_at) - Date.parse(item.call.accepted_at)) / 1000))
                          : 0;
                        const time = `${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(duration % 60).padStart(2, '0')}`;
                        const missed = !item.call.accepted_at;
                        return (
                          <div key={item.call.id} className="flex justify-center py-1">
                            <div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
                              <Phone className="h-3.5 w-3.5" />
                              {missed ? 'مكالمة فائتة' : `مكالمة صوتية • المدة ${time}`}
                            </div>
                          </div>
                        );
                      }
                      return (
                        <PrivateChatMessageItem
                          key={item.message.id}
                          message={item.message}
                          isMine={item.message.senderId === user?.id}
                          isRecipientOnline={Boolean(
                            activePeer && onlineUserIds.includes(activePeer.id)
                          )}
                          isFemaleRecipient={user?.gender === 'female'}
                          onImageClick={setZoomedImage}
                        />
                      );
                    })
                  )}
                  <div ref={endRef} />
                </div>

                {/* Full-Featured Private Gift Drawer (with Quantities, Bottom-Left Balance + Recharge, & Combo) */}
                <AnimatePresence>
                  {showGiftDrawer && (
                    <motion.div
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 14 }}
                      className="mt-2 rounded-2xl border border-[#D4AF37]/45 bg-[#120E08] text-white p-3 space-y-2.5 shadow-xl shrink-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setGiftCategory('fixed');
                              if (fixedGifts[0]) setSelectedGiftId(fixedGifts[0].id);
                            }}
                            className={`rounded-xl px-3 py-1 text-[11px] font-semibold cursor-pointer transition ${
                              giftCategory === 'fixed'
                                ? 'bg-gradient-to-r from-[#FCE9A6] to-[#D4AF37] text-[#070913]'
                                : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            هدايا 3D ({fixedGifts.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setGiftCategory('lucky');
                              if (luckyGifts[0]) setSelectedGiftId(luckyGifts[0].id);
                            }}
                            className={`rounded-xl px-3 py-1 text-[11px] font-semibold cursor-pointer transition ${
                              giftCategory === 'lucky'
                                ? 'bg-gradient-to-r from-[#FCE9A6] to-[#D4AF37] text-[#070913]'
                                : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            هدايا الحظ تم مسح الدردشة ({luckyGifts.length})
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowGiftDrawer(false)}
                          className="w-7 h-7 rounded-full bg-white/10 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2 overflow-x-auto touch-pan-x no-scrollbar pb-1">
                        {visibleGifts.map((g) => (
                          <PmGiftItem
                            key={g.id}
                            gift={g}
                            active={selectedGift?.id === g.id}
                            onSelect={setSelectedGiftId}
                          />
                        ))}
                      </div>

                      {selectedGift && (
                        <div className="pt-2 border-t border-white/10 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1 overflow-x-auto touch-pan-x no-scrollbar">
                              {QUANTITIES.map((qty) => (
                                <button
                                  key={qty}
                                  type="button"
                                  onClick={() => setGiftQuantity(qty)}
                                  className={`min-w-[40px] h-7 px-2 rounded-full text-[11px] font-mono-num font-semibold cursor-pointer shrink-0 ${
                                    giftQuantity === qty
                                      ? 'bg-gradient-to-r from-[#FCE9A6] to-[#D4AF37] text-[#070913]'
                                      : 'bg-white/10 text-slate-200 border border-white/10'
                                  }`}
                                >
                                  ×{qty}
                                </button>
                              ))}
                            </div>
                            <span
                              className={`text-xs font-mono-num font-semibold shrink-0 inline-flex items-center gap-1 ${
                                canAffordGift ? 'text-[#FCE9A6]' : 'text-rose-400'
                              }`}
                            >
                              <span>الإجمالي:</span>
                              <CoinIcon className="w-3.5 h-3.5" aria-label="كوينز" />
                              <span>{giftTotalCost.toLocaleString('en-US')}</span>
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              disabled={sending || !canAffordGift}
                              onClick={() =>
                                void handleSend(undefined, selectedGift.id, giftQuantity, 1)
                              }
                              className={`flex-1 min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 px-3 cursor-pointer transition ${
                                canAffordGift
                                  ? 'bg-gradient-to-r from-[#FDE047] via-[#D4AF37] to-[#B45309] text-[#070913] shadow-[0_0_16px_rgba(243,211,122,0.5)]'
                                  : 'bg-rose-950/70 border border-rose-400/40 text-rose-200 cursor-not-allowed'
                              }`}
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              {canAffordGift && !sending && (
                                <Fluent3DAsset
                                  glyph={selectedGift.glyph}
                                  imageUrl={selectedGift.imageUrl}
                                  alt={selectedGift.name}
                                  sizeClass="w-5 h-5"
                                  priority
                                />
                              )}
                              <span className="truncate">
                                {sending
                                  ? 'جارٍ الإرسال...'
                                  : !canAffordGift
                                  ? 'رصيد الكوينز غير كافٍ'
                                  : `إرسال ${selectedGift.name} ×${giftQuantity}`}
                              </span>
                            </button>

                            {/* Bottom-Left Real Coins Balance + (+) Quick Recharge */}
                            <button
                              type="button"
                              onClick={handleRechargeAction}
                              className="flex items-center gap-1.5 rounded-xl bg-black/70 border border-[#F3D37A]/50 px-2.5 py-1.5 shrink-0 cursor-pointer hover:border-[#FCE9A6]"
                              title="رصيدك الحالي · اضغط للشحن السريع"
                            >
                              <CoinIcon className="w-3.5 h-3.5" aria-label="كوينز" />
                              <span className="text-xs font-mono-num font-semibold text-[#FCE9A6]">
                                {(user?.coins ?? 0).toLocaleString('en-US')}
                              </span>
                              <span className="w-5 h-5 rounded-full bg-gradient-to-br from-[#FDE047] to-[#D4AF37] text-[#070913] flex items-center justify-center">
                                <Plus className="w-3 h-3 stroke-[3]" />
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="shrink-0 bg-white border-t border-slate-200 p-2.5 pb-4">
                  {showEmojiPicker && (
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2">
                      {['تم مسح الدردشة', 'تم مسح الدردشة', 'تم مسح الدردشة', 'تم مسح الدردشة', 'تم مسح الدردشة', 'تم مسح الدردشة', '❤تم مسح الدردشة', 'تم مسح الدردشة'].map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setText((current) => `${current}${emoji}`)}
                          className="w-9 h-9 rounded-xl hover:bg-slate-100 text-xl cursor-pointer shrink-0"
                          aria-label={`إضافة ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                  <form
                    onSubmit={(e) => handleSend(e)}
                    className="flex items-center gap-2"
                  >
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) => void handleImageSelection(event)}
                    />
                    <button
                      type="submit"
                      disabled={sending || !text.trim()}
                      className="min-h-[40px] rounded-2xl bg-emerald-800 hover:bg-emerald-900 border border-emerald-700 text-white px-3 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 shadow-sm transition"
                    >
                      <Send className="w-4 h-4" />
                      <span>إرسال</span>
                    </button>
                    <input
                      type="text"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onFocus={() => {
                        setShowEmojiPicker(false);
                        window.scrollTo(0, 0);
                        const viewport = window.visualViewport;
                        setVisualViewportRect({
                          top: viewport?.offsetTop || 0,
                          height: viewport?.height || window.innerHeight,
                        });
                      }}
                      placeholder="اكتب رسالة..."
                      className="flex-1 min-w-0 rounded-2xl bg-slate-100 border border-slate-200 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-700"
                    />
                    <div className="flex items-center gap-2 shrink-0" dir="rtl">
                      <button
                        type="button"
                        onClick={() => {
                          privateMessageInputRef.current?.blur();
                          setShowEmojiPicker((current) => !current);
                        }}
                        className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer shrink-0 ${
                          showEmojiPicker ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
                        }`}
                        aria-label="اختيار سمايل"
                        aria-expanded={showEmojiPicker}
                      >
                        <Smile className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => imageInputRef.current?.click()}
                        className="w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer shrink-0 bg-slate-100 text-slate-600 disabled:opacity-50"
                        aria-label="رفع صورة من الاستوديو"
                      >
                        <ImageIcon className="w-5 h-5" />
                      </button>
                    </div>
                  </form>
                </div>

                {/* 3.0s Circular Combo Button inside Private Chat */}
                <AnimatePresence>
                  {comboSession &&
                    comboSession.recipientId === activePeer.id &&
                    comboRemainingMs > 0 && (
                      <motion.button
                        type="button"
                        initial={{ scale: 0.3, opacity: 0 }}
                        animate={{ scale: [1, 1.06, 1], opacity: 1 }}
                        exit={{ scale: 0.4, opacity: 0 }}
                        transition={{ scale: { repeat: Infinity, duration: 1.0 } }}
                        onClick={() => void handleComboTap()}
                        className="absolute left-4 bottom-[66px] z-20 w-[68px] h-[68px] rounded-full flex items-center justify-center cursor-pointer active:scale-90 select-none"
                        title="اضغط للاستمرار في إرسال الهدية (Combo)"
                      >
                        <svg
                          width={68}
                          height={68}
                          className="absolute inset-0 w-full h-full -rotate-90 drop-shadow-[0_0_12px_rgba(251,191,36,0.85)]"
                          viewBox="0 0 68 68"
                        >
                          <circle
                            cx="34"
                            cy="34"
                            r={comboCircleRadius}
                            fill="rgba(22, 16, 8, 0.92)"
                            stroke="rgba(255,255,255,0.2)"
                            strokeWidth="4.5"
                          />
                          <circle
                            cx="34"
                            cy="34"
                            r={comboCircleRadius}
                            fill="none"
                            stroke="#FDE047"
                            strokeWidth="4.5"
                            strokeLinecap="round"
                            strokeDasharray={comboCircumference}
                            strokeDashoffset={comboCircumference * (1 - comboProgress)}
                          />
                        </svg>
                        <div className="relative flex flex-col items-center justify-center text-center leading-none">
                          <Fluent3DAsset
                            glyph={comboSession.gift.glyph}
                            imageUrl={comboSession.gift.imageUrl}
                            alt={comboSession.gift.name}
                            sizeClass="w-6 h-6"
                            priority
                          />
                          <span className="mt-0.5 text-[9px] font-mono-num font-semibold text-[#FDE047]">
                            Combo ×{comboSession.comboCount}
                          </span>
                          <span className="text-[8px] font-mono-num text-amber-200/85">
                            {(comboRemainingMs / 1000).toFixed(1)}s
                          </span>
                        </div>
                      </motion.button>
                    )}
                </AnimatePresence>
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-sm text-slate-400 gap-2">
                <DiamondIcon className="w-10 h-10" />
                <span>اختر محادثة أو عضواً لبدء المراسلة الخاصة</span>
              </div>
            )}
          </section>
            );
            return !embedded && mobileChatOpen && activePeer
              ? createPortal(chatSection, document.body)
              : chatSection;
          })()}
        </div>
      </div>

      <AnimatePresence>
        {zoomedImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/90 p-4"
            onClick={() => setZoomedImage(null)}
          >
            <button
              type="button"
              onClick={() => setZoomedImage(null)}
              className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white"
              aria-label="إغلاق الصورة"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={zoomedImage}
              alt="صورة المحادثة مكبرة"
              loading="lazy"
              decoding="async"
              className="max-h-full max-w-full rounded-xl object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create Group Modal */}
      <AnimatePresence>
        {showCreateGroupModal && (
          <div
            className="fixed inset-0 z-[76] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setShowCreateGroupModal(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              onClick={(event) => event.stopPropagation()}
              className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white border border-slate-200 p-5 space-y-4 shadow-2xl text-slate-900 max-h-[82dvh] flex flex-col"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">إنشاء مجموعة جديدة</h3>
                <button type="button" onClick={() => setShowCreateGroupModal(false)} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center" aria-label="إغلاق">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                value={newGroupName}
                onChange={(event) => setNewGroupName(event.target.value)}
                placeholder="اسم المجموعة..."
                className="w-full rounded-2xl bg-slate-100 border border-slate-200 px-4 py-2.5 text-sm"
              />
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={friendQuery}
                  onChange={(event) => setFriendQuery(event.target.value)}
                  placeholder="ابحث عن الأصدقاء لإضافتهم..."
                  className="w-full rounded-2xl bg-slate-100 border border-slate-200 pr-10 pl-4 py-2.5 text-sm"
                />
              </div>
              <div className="flex-1 min-h-32 overflow-y-auto space-y-2">
                {friendResults.map((member) => {
                  const selected = newGroupMemberIds.includes(member.id);
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => setNewGroupMemberIds((current) =>
                        selected ? current.filter((id) => id !== member.id) : [...current, member.id]
                      )}
                      className={`w-full rounded-2xl border p-3 flex items-center justify-between ${selected ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}
                    >
                      <div className="flex items-center gap-2">
                        <AvatarWithFrame src={member.avatarUrl} alt={member.displayName} frameId={member.frameId} vipTier={getUserVipTierInfo(member).key} size="xs" />
                        <span className="text-sm font-semibold">{member.displayName}</span>
                      </div>
                      {selected && <Check className="w-4 h-4 text-emerald-700" />}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={creatingGroup || !newGroupName.trim()}
                onClick={() => void handleCreateGroup()}
                className="min-h-[44px] rounded-2xl bg-emerald-700 text-white text-sm font-semibold disabled:opacity-50"
              >
                {creatingGroup ? 'جارٍ الحفظ...' : `حفظ المجموعة${newGroupMemberIds.length ? ` (${newGroupMemberIds.length + 1} أعضاء)` : ''}`}
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Add Friend Search Modal (Search Supabase Users by Name or Numeric ID) */}
      <AnimatePresence>
        {showAddFriendModal && (
          <div
            className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setShowAddFriendModal(false)}
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white border border-slate-200 p-5 space-y-4 shadow-2xl text-slate-900 max-h-[82dvh] flex flex-col"
            >
              <div className="flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <div className="w-9 h-9 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                    <UserPlus className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">إضافة صديق جديد</h3>
                    <p className="text-[11px] text-slate-500">
                      ابحث بالاسم أو رقم الـ ID لإرسال متابعة أو بدء محادثة
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddFriendModal(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="relative shrink-0">
                <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={friendQuery}
                  onChange={(e) => setFriendQuery(e.target.value)}
                  placeholder="اكتب الاسم أو رقم الـ ID..."
                  className="w-full rounded-2xl bg-slate-100 border border-slate-200 pr-10 pl-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:border-emerald-600"
                />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-2">
                {friendSearching ? (
                  <p className="text-xs text-slate-400 text-center py-8">
                    جارٍ البحث في قاعدة الأعضاء...
                  </p>
                ) : friendResults.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-8">
                    لم يتم العثور على أعضاء مطابقين لبحثك.
                  </p>
                ) : (
                  friendResults.map((u) => {
                    const rel = user
                      ? getFollowStatus(userFollows, user.id, u.id)
                      : { iFollowThem: false, theyFollowMe: false, isMutual: false };
                    return (
                      <div
                        key={u.id}
                        className="rounded-2xl border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AvatarWithFrame
                            src={u.avatarUrl}
                            alt={u.displayName}
                            frameId={u.frameId}
                            vipTier={getUserVipTierInfo(u).key}
                            size="sm"
                            onClick={() => openMiniProfile(u.id, u)}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                                <VipUserName name={u.displayName} vipTier={getUserVipTierInfo(u).key} />
                              </span>
                              <GenderBadge gender={u.gender} />
                              <VipTierBadge vipTier={getUserVipTierInfo(u).key} compact />
                              <FemaleVerifiedBadge badge={u.femaleVerifiedBadge} />
                            </div>
                            <p className="text-[10px] font-mono-num text-slate-500">
                              ID: {formatShortNumericId(u.id)} · Lv.{u.level}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={togglingFollow}
                            onClick={() => void handleToggleFollowPeer(u.id)}
                            className={`min-h-[34px] rounded-xl px-2.5 text-[11px] font-semibold border cursor-pointer ${
                              rel.isMutual
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                                : rel.iFollowThem
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-400'
                            }`}
                          >
                            {rel.isMutual
                              ? 'أصدقاء تم مسح الدردشة'
                              : rel.iFollowThem
                              ? 'متابَع ✓'
                              : '+ إضافة'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setShowAddFriendModal(false);
                              handleSelectPeer(u.id);
                            }}
                            className="min-h-[34px] rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white px-2.5 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>دردشة</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Community Rules Modal */}
      {!embedded && showRulesModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          onClick={() => setShowRulesModal(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-6 space-y-4 shadow-2xl text-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <span>قواعد مجتمع صَدَى - SADA</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
              <li>1. الالتزام بالاحترام المتبادل داخل جميع الوكالات الصوتية والرسائل الخاصة.</li>
              <li>2. يُمنع نشر الروابط الخارجية أو انتحال صفة المضيفين أو الإدارة.</li>
              <li>3. التوثيق الصوتي للحسابات النسائية يحمي الجميع ويُفعّل الألماس تلقائياً.</li>
              <li>4. جميع معاملات الشحن والسحب محمية عبر شبكة USDT TRC20 وإدارة صَدَى.</li>
            </ul>
            <button
              type="button"
              onClick={() => setShowRulesModal(false)}
              className="emerald-btn w-full min-h-[42px] rounded-2xl text-xs font-semibold cursor-pointer"
            >
              فهمت، الحفاظ على الأجواء الجميلة
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
