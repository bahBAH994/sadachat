import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Coins, Image, ShoppingBag, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getMyStoreItems,
  getStoreItems,
  purchaseStoreItem,
  setStoreItemEquipped,
  type StoreCategory,
  type OwnedStoreItem,
  type StoreItem,
} from '../lib/sadaStoreService';
import { TransparentAssetImage, TransparentAssetVideo } from '../components/TransparentAssetImage';

const STORE_TABS: Array<{ id: StoreCategory; label: string }> = [
  { id: 'frames', label: 'إطارات' },
  { id: 'entrances', label: 'دخوليات' },
  { id: 'backgrounds', label: 'خلفيات متحركة' },
  { id: 'chat_bubble', label: 'فقاعات الدردشة' },
];

export const StorePage: React.FC = () => {
  const { user, updateLocalUser } = useAuth();
  const [viewMode, setViewMode] = useState<'store' | 'inventory'>('store');
  const [activeTab, setActiveTab] = useState<StoreCategory>('frames');
  const [items, setItems] = useState<StoreItem[]>([]);
  const [ownedItems, setOwnedItems] = useState<OwnedStoreItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const loadStore = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setItems([]);
    setOwnedItems([]);
    setFeedback(null);
    try {
      const [storeItems, inventory] = await Promise.all([
        viewMode === 'store' ? getStoreItems(activeTab) : Promise.resolve([]),
        getMyStoreItems(user.id, viewMode === 'store' ? activeTab : undefined),
      ]);
      setItems(storeItems);
      setOwnedItems(inventory);
    } catch (error) {
      setFeedback({
        type: 'err',
        text: error instanceof Error ? error.message : 'تعذّر تحميل بيانات المتجر.',
      });
    } finally {
      setLoading(false);
    }
  }, [user?.id, activeTab, viewMode]);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  if (!user) return null;

  const handlePurchase = async (item: StoreItem) => {
    setBusyId(item.id);
    setFeedback(null);
    try {
      const coins = await purchaseStoreItem(user.id, item.id);
      updateLocalUser({ ...user, coins });
      setOwnedItems((current) => [
        {
          ...item,
          acquiredAt: new Date().toISOString(),
          expiresAt: null,
          source: 'purchase',
          equipped: false,
        },
        ...current,
      ]);
      setFeedback({ type: 'ok', text: `تمت إضافة «${item.name}» إلى حقيبتك.` });
    } catch (error) {
      setFeedback({
        type: 'err',
        text: error instanceof Error ? error.message : 'تعذّر إتمام الشراء.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const toggleBubble = async (item: OwnedStoreItem) => {
    setBusyId(item.id);
    setFeedback(null);
    try {
      await setStoreItemEquipped(user.id, item.id, !item.equipped);
      setOwnedItems((current) =>
        current.map((owned) =>
          owned.category === 'chat_bubble'
            ? { ...owned, equipped: owned.id === item.id ? !item.equipped : false }
            : owned
        )
      );
      setFeedback({
        type: 'ok',
        text: item.equipped ? 'تم إلغاء تفعيل فقاعة الدردشة.' : 'تم تفعيل فقاعة الدردشة.',
      });
    } catch (error) {
      setFeedback({
        type: 'err',
        text: error instanceof Error ? error.message : 'تعذّر تحديث الفقاعة المفعّلة.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-full bg-[#080B14] text-white pb-28">
      <div className="max-w-4xl mx-auto px-4 pt-4 space-y-4">
        <div className="flex items-center justify-between rounded-2xl border border-[#D4AF37]/25 bg-[#141927] px-4 py-3">
          <span className="text-sm font-semibold text-slate-200">رصيد الكوينز المتاح</span>
          <span className="inline-flex items-center gap-2 text-lg font-semibold text-[#FCE9A6]">
            <Coins className="h-5 w-5 text-[#D4AF37]" />
            {user.coins.toLocaleString('en-US')}
          </span>
        </div>

        <Link
          to="/svip"
          className="flex items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-gradient-to-r from-amber-500/15 via-[#141927] to-violet-500/10 p-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-amber-100">باقات VIP وSVIP الشهرية</h2>
            <p className="mt-1 text-[10px] text-slate-300">إطار حصري، دخولية مميزة، وامتيازات العضوية لمدة 30 يوماً</p>
          </div>
          <span className="shrink-0 rounded-xl bg-amber-300 px-3 py-2 text-xs font-semibold text-slate-950">استكشف</span>
        </Link>

        <nav aria-label="المتجر والحقيبة" className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-[#141927] p-1.5">
          {([
            { id: 'store', label: 'المتجر' },
            { id: 'inventory', label: 'الحقيبة' },
          ] as const).map((view) => (
            <button
              key={view.id}
              type="button"
              onClick={() => setViewMode(view.id)}
              aria-pressed={viewMode === view.id}
              className={`min-h-[44px] rounded-xl px-2 text-sm font-semibold transition ${
                viewMode === view.id
                  ? 'bg-[#D4AF37] text-[#111318]'
                  : 'text-slate-300 hover:bg-white/5'
              }`}
            >
              {view.label}
            </button>
          ))}
        </nav>

        {viewMode === 'store' && (
          <nav
            aria-label="أقسام المتجر"
            className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-[#141927] p-1.5 sm:grid-cols-4"
          >
            {STORE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-pressed={activeTab === tab.id}
                className={`min-h-[44px] rounded-xl px-2 text-sm font-semibold transition ${
                  activeTab === tab.id
                    ? 'bg-[#D4AF37] text-[#111318]'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        )}

        {feedback && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-sm font-semibold ${
              feedback.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {[1, 2].map((key) => (
              <div
                key={key}
                className="h-56 animate-pulse rounded-3xl border border-white/10 bg-[#141927]"
              />
            ))}
          </div>
        ) : viewMode === 'inventory' ? (
          ownedItems.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-[#141927] px-5 py-12 text-center text-sm font-semibold text-slate-300">
              حقيبتك فارغة حالياً.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {ownedItems.map((item) => (
                <article key={item.id} className="overflow-hidden rounded-3xl border border-white/10 bg-[#141927]">
                  <div className="flex h-40 items-center justify-center bg-black/25 p-4">
                    {item.category === 'chat_bubble' ? (
                      <div
                        className="flex min-h-20 min-w-48 max-w-full items-center justify-center bg-center bg-no-repeat px-8 py-5 text-center text-sm"
                        style={{
                          backgroundImage: `url("${item.assetUrl}")`,
                          backgroundSize: '100% 100%',
                          color: item.textColor,
                        }}
                      >
                        معاينة رسالة داخل الفقاعة
                      </div>
                    ) : (
                      <img src={item.assetUrl} alt={item.name} className="h-full w-full object-contain" />
                    )}
                  </div>
                  <div className="space-y-3 p-4">
                    <h2 className="truncate text-base font-semibold">{item.name}</h2>
                    <p className="text-xs text-slate-400">
                      {STORE_TABS.find((tab) => tab.id === item.category)?.label || item.category}
                    </p>
                    {item.category === 'chat_bubble' && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void toggleBubble(item)}
                        className={`min-h-[42px] w-full rounded-xl text-sm font-semibold ${
                          item.equipped
                            ? 'border border-amber-300/40 bg-amber-300/10 text-amber-100'
                            : 'bg-[#D4AF37] text-[#111318]'
                        } disabled:opacity-60`}
                      >
                        {busyId === item.id
                          ? 'جارٍ التحديث...'
                          : item.equipped
                            ? 'إلغاء تفعيل الفقاعة'
                            : 'تفعيل الفقاعة'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )
        ) : items.length === 0 ? (
          <div className="rounded-3xl border border-white/10 bg-[#141927] px-5 py-12 text-center text-sm font-semibold text-slate-300">
            لا توجد عناصر مضافة في هذا القسم حالياً
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {items.map((item) => {
              const isOwned = ownedItems.some((owned) => owned.id === item.id);
              const isVideo = /\.(mp4|webm|mov|m4v)$/i.test(item.assetPath);
              const isFrameOrEntrance = item.category !== 'backgrounds';
              const artworkClass = 'h-full w-full object-contain';
              return (
                <article
                  key={item.id}
                  className="overflow-hidden rounded-3xl border border-white/10 bg-[#141927]"
                >
                  <div className="flex h-48 items-center justify-center bg-black/25">
                    {item.category === 'chat_bubble' ? (
                      <div
                        className="flex h-28 min-w-52 max-w-full items-center justify-center bg-center bg-no-repeat px-8 py-5 text-center text-sm"
                        style={{
                          backgroundImage: `url("${item.assetUrl}")`,
                          backgroundSize: '100% 100%',
                          color: item.textColor,
                        }}
                      >
                        هذه رسالة تجريبية داخل الفقاعة
                      </div>
                    ) : isVideo ? (
                      isFrameOrEntrance ? (
                        <TransparentAssetVideo
                          src={item.assetUrl}
                          alt={item.name}
                          className={artworkClass}
                        />
                      ) : (
                        <video
                          src={item.assetUrl}
                          className={artworkClass}
                          autoPlay
                          muted
                          loop
                          playsInline
                        />
                      )
                    ) : (
                      isFrameOrEntrance ? (
                        <TransparentAssetImage
                          src={item.assetUrl}
                          alt={item.name}
                          className={artworkClass}
                        />
                      ) : (
                        <img
                          src={item.assetUrl}
                          alt={item.name}
                          className={artworkClass}
                          loading="lazy"
                        />
                      )
                    )}
                  </div>
                  <div className="space-y-3 p-4">
                    <h2 className="truncate text-base font-semibold">{item.name}</h2>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-400">السعر</span>
                      <span className="inline-flex items-center gap-1 font-semibold text-[#FCE9A6]">
                        {item.priceCoins.toLocaleString('en-US')}
                        <Coins className="h-4 w-4 text-[#D4AF37]" />
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={isOwned || busyId === item.id}
                      onClick={() => void handlePurchase(item)}
                      className={`flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold ${
                        isOwned
                          ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : 'bg-[#D4AF37] text-[#111318] disabled:opacity-60'
                      }`}
                    >
                      {isOwned ? (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          مملوك في الحقيبة
                        </>
                      ) : (
                        <>
                          <ShoppingBag className="h-4 w-4" />
                          {busyId === item.id ? 'جارٍ الشراء...' : 'شراء'}
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="flex justify-center text-xs text-slate-500">
          <span className="inline-flex items-center gap-1">
            <Image className="h-3.5 w-3.5" />
            {viewMode === 'inventory' ? 'محتويات الحقيبة' : 'عناصر المتجر المضافة من الإدارة'}
          </span>
          <Sparkles className="ms-1 h-3.5 w-3.5 text-[#D4AF37]" />
        </div>
      </div>
    </div>
  );
};
