/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Component, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ActiveRoomProvider, useActiveRoom } from './context/ActiveRoomContext';
import { MiniProfileProvider } from './context/MiniProfileContext';
import {
  safeClearKeysMatching,
  safeClearSessionStorage,
  safeRemoveItem,
} from './lib/safeStorage';
import { isSuperAdminUser } from './lib/sadaCatalog';
import { TopBar } from './components/TopBar';
import { BottomNav } from './components/BottomNav';
import { FloatingMinimizedRoom } from './components/FloatingMinimizedRoom';
import { GlobalRoyalGiftTicker } from './components/GlobalRoyalGiftTicker';
import { OfflineIndicator } from './components/PWAInstallButton';
import { UserMiniProfileModal } from './components/UserMiniProfileModal';
import { CpRequestListener } from './components/CpRequestListener';
import { PrivateVoiceCallOverlay } from './components/PrivateVoiceCallOverlay';
import { LoginPage } from './pages/LoginPage';
import { LobbyPage } from './pages/LobbyPage';
import { MeetPage } from './pages/MeetPage';
import { RoomPage } from './pages/RoomPage';
import { CompetitionsPage } from './pages/CompetitionsPage';
import { WalletPage } from './pages/WalletPage';
import { StorePage } from './pages/StorePage';
import { BagPage } from './pages/BagPage';
import { DiamondWalletPage } from './pages/DiamondWalletPage';
import { MyLevelPage } from './pages/MyLevelPage';
import { ProfilePage } from './pages/ProfilePage';
import { PublicProfilePage } from './pages/PublicProfilePage';
import { MessagesPage } from './pages/MessagesPage';
import { AgencyPage } from './pages/AgencyPage';
import { GamesCenterPage } from './pages/GamesCenterPage';
import { AdminPage } from './pages/AdminPage';
import { SvipPage } from './pages/SvipPage';
import { GrandCompetitionPage } from './pages/GrandCompetitionPage';
import { SettingsPage } from './pages/SettingsPage';
import { FamiliesPage } from './pages/FamiliesPage';

const clearPersistedRoomAgencyState = () => {
  const isRoomOrAgencyKey = (key: string) => /room|agency/i.test(key);
  safeClearKeysMatching(isRoomOrAgencyKey);
  if (typeof window === 'undefined') return;
  try {
    const storage = window.sessionStorage;
    const keysToRemove: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && isRoomOrAgencyKey(key)) keysToRemove.push(key);
    }
    keysToRemove.forEach((key) => storage.removeItem(key));
  } catch (error) {
    console.error('Unable to clear persisted room/agency session state:', error);
  }
};

clearPersistedRoomAgencyState();

const NetworkStatusBanner: React.FC = () => {
  const [offline, setOffline] = useState(
    () => typeof navigator !== 'undefined' && !navigator.onLine
  );

  useEffect(() => {
    const handleOffline = () => setOffline(true);
    const handleOnline = () => setOffline(false);
    const handleNetworkError = () => setOffline(true);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener('sada:network-error', handleNetworkError);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('sada:network-error', handleNetworkError);
    };
  }, []);

  if (!offline) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[160] flex justify-center px-3 pt-2 pointer-events-none"
      aria-live="polite"
    >
      <div className="rounded-full border border-amber-200/50 bg-slate-950/90 px-4 py-2 text-xs font-extrabold text-amber-100 shadow-lg shadow-black/30 backdrop-blur-md">
        لا يوجد اتصال بالإنترنت
      </div>
    </div>
  );
};

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): { hasError: boolean; error: Error | null } {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown) {
    console.error('SADA Runtime ErrorBoundary caught:', error);
    if (error instanceof Error && !this.state.error) {
      this.setState({ error });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full bg-[#F5F6FA] flex flex-col items-center justify-center p-6 text-center space-y-4">
          <div className="light-card rounded-3xl p-6 max-w-md w-full space-y-3">
            <h2 className="text-base font-extrabold text-slate-900">
              حدث خطأ غير متوقع في العرض
            </h2>
            <p className="text-xs text-slate-600">
              اضغط الزر بالأسفل للعودة السريعة إلى الواجهة الرئيسية دون فقدان بياناتك.
            </p>
            <button
              type="button"
              onClick={() => {
                safeClearSessionStorage();
                try {
                  if ('serviceWorker' in navigator) {
                    void navigator.serviceWorker
                      .getRegistrations()
                      .then((regs) => regs.forEach((r) => void r.unregister()))
                      .catch(() => {});
                  }
                } catch {
                  // ignore sw cleanup errors
                }
                this.setState({ hasError: false, error: null });
                window.location.href = '/';
              }}
              className="emerald-btn w-full min-h-[42px] rounded-2xl text-sm font-extrabold cursor-pointer"
            >
              العودة للرئيسية
            </button>

            <div
              dir="ltr"
              className="rounded-xl bg-rose-50 border border-rose-300 p-3 text-left text-[11px] text-rose-800 max-h-48 overflow-auto select-text"
            >
              <p className="font-bold text-rose-900 break-words">
                {this.state.error?.message || 'Unknown error'}
              </p>
              {this.state.error?.stack && (
                <pre className="mt-1.5 whitespace-pre-wrap break-all font-mono text-[10px] text-rose-700 leading-snug">
                  {this.state.error.stack}
                </pre>
              )}
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const RoomRouteBridge: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { activeRoomId, room, isMinimized, loading, enterRoom, restoreRoom } = useActiveRoom();
  const handledRouteKeyRef = useRef<string | null>(null);
  const hasEnteredRef = useRef(false);
  const activeRoomIdRef = useRef(activeRoomId);
  const roomRef = useRef(room);
  const enterRoomRef = useRef(enterRoom);
  const restoreRoomRef = useRef(restoreRoom);

  activeRoomIdRef.current = activeRoomId;
  roomRef.current = room;
  enterRoomRef.current = enterRoom;
  restoreRoomRef.current = restoreRoom;

  useEffect(() => {
    if (!id || !user?.id) return;
    const routeKey = `${user.id}:${id}`;
    if (handledRouteKeyRef.current === routeKey) return;
    handledRouteKeyRef.current = routeKey;
    hasEnteredRef.current = true;

    if (activeRoomIdRef.current === id && roomRef.current) {
      restoreRoomRef.current();
    } else {
      void enterRoomRef.current(id);
    }
  }, [id, user?.id]);

  if (isMinimized) {
    return <LobbyPage />;
  }

  if (hasEnteredRef.current && !activeRoomId && !loading) {
    return <Navigate to="/" replace />;
  }

  return null;
};

const LoginRoute: React.FC = () => {
  const { user, loading } = useAuth();
  if (user) {
    return <Navigate to={isSuperAdminUser(user) ? '/admin' : '/'} replace />;
  }
  if (loading) {
    return (
      <div className="h-full bg-[#0b0e17] flex items-center justify-center">
        <div className="light-card rounded-2xl px-6 py-4 text-sm font-extrabold text-emerald-700">
          جارٍ التحقق من الجلسة...
        </div>
      </div>
    );
  }
  return <LoginPage />;
};

const AuthenticatedAppShell: React.FC = () => {
  const { user, loading } = useAuth();
  const {
    activeRoomId,
    room,
    loading: roomLoading,
    isMinimized: isRoomMinimized,
    setExitModalOpen,
    minimizeRoom,
    leaveActiveRoom,
  } = useActiveRoom();
  const location = useLocation();
  const navigate = useNavigate();
  const redirectStartupRouteRef = useRef(true);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const currentPathRef = useRef(location.pathname);
  currentPathRef.current = location.pathname;
  const isPrivateChatOpen =
    location.pathname === '/messages' && Boolean(new URLSearchParams(location.search).get('to'));
  const isAgencyPage = location.pathname === '/agency';
  const isFullScreenRoom = Boolean((activeRoomId || roomLoading) && !isRoomMinimized);
  const isDirectHomeReturnPage =
    location.pathname === '/grand-competition' || location.pathname === '/agency';
  const minimizeRoomRef = useRef(minimizeRoom);
  const leaveActiveRoomRef = useRef(leaveActiveRoom);
  const setExitModalOpenRef = useRef(setExitModalOpen);

  minimizeRoomRef.current = minimizeRoom;
  leaveActiveRoomRef.current = leaveActiveRoom;
  setExitModalOpenRef.current = setExitModalOpen;

  useEffect(() => {
    const handleMinimizeEvent = () => {
      setExitModalOpenRef.current(false);
      minimizeRoomRef.current();
    };
    const handleLeaveEvent = () => {
      setExitModalOpenRef.current(false);
      safeRemoveItem('sada_active_room_id');
      void leaveActiveRoomRef.current();
    };
    window.addEventListener('sada:minimize', handleMinimizeEvent);
    window.addEventListener('sada:leave', handleLeaveEvent);
    return () => {
      window.removeEventListener('sada:minimize', handleMinimizeEvent);
      window.removeEventListener('sada:leave', handleLeaveEvent);
    };
  }, []);

  useEffect(() => {
    const handleBackNavigation = () => {
      if (isFullScreenRoom) return;
      if (currentPathRef.current !== '/') {
        setShowExitConfirm(false);
        navigate('/', { replace: true });
        return;
      }
      setShowExitConfirm(true);
      window.history.pushState(
        { ...(window.history.state || {}), sadaHomeBackGuard: true },
        '',
        window.location.href
      );
    };
    window.addEventListener('popstate', handleBackNavigation);
    return () => window.removeEventListener('popstate', handleBackNavigation);
  }, [isFullScreenRoom, navigate]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let active = true;
    let listener: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener('backButton', () => {
      if (isFullScreenRoom) return;
      if (currentPathRef.current !== '/') {
        setShowExitConfirm(false);
        navigate('/', { replace: true });
        return;
      }
      setShowExitConfirm(true);
    })
      .then((handle) => {
        if (active) {
          listener = handle;
        } else {
          void handle.remove().catch((error: unknown) => {
            console.error('Unable to remove the page back button:', error);
          });
        }
      })
      .catch((error: unknown) => {
        console.error('Unable to register the page back button:', error);
      });

    return () => {
      active = false;
      if (listener) {
        void listener.remove().catch((error: unknown) => {
          console.error('Unable to remove the page back button:', error);
        });
      }
    };
  }, [isFullScreenRoom, navigate]);

  useEffect(() => {
    if (location.pathname !== '/') setShowExitConfirm(false);
  }, [location.pathname]);

  useEffect(() => {
    if (location.pathname === '/') {
      window.history.pushState(
        { ...(window.history.state || {}), sadaHomeBackGuard: true },
        '',
        window.location.href
      );
    }
  }, [location.pathname]);

  const handleConfirmAppExit = () => {
    setShowExitConfirm(false);
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.exitApp().catch((error: unknown) => {
        console.error('Unable to exit the app:', error);
      });
    } else {
      window.close();
    }
  };

  if (loading && !user) {
    return (
      <div className="h-full bg-[#0b0e17] flex items-center justify-center">
        <div className="light-card rounded-2xl px-6 py-4 text-sm font-extrabold text-emerald-700">
          جارٍ تجهيز الوكالة الصوتية...
        </div>
      </div>
    );
  }

  if (user && redirectStartupRouteRef.current) {
    redirectStartupRouteRef.current = false;
    return <Navigate to="/" replace />;
  }

  if (location.pathname === '/login') {
    return (
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden">
        <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden touch-pan-y">
          <LoginRoute />
        </main>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  const isFullScreenSvip = location.pathname === '/svip';
  const isPageWithHomeBack = isDirectHomeReturnPage;
  const shouldKeepRoomMounted = Boolean(activeRoomId || room || roomLoading);

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden">
      {!isFullScreenRoom && !isFullScreenSvip && !isPrivateChatOpen && !isPageWithHomeBack && (
        <TopBar />
      )}
      <main
        tabIndex={0}
        className={
          isFullScreenRoom
            ? 'hidden'
            : isFullScreenSvip
            ? 'flex-1 min-h-0 w-full overflow-hidden focus:outline-none'
            : isPrivateChatOpen
            ? 'flex-1 min-h-0 w-full overflow-hidden focus:outline-none'
            : isAgencyPage
            ? 'flex-1 min-h-0 w-full overflow-hidden focus:outline-none'
            : 'flex-1 min-h-0 w-full overflow-hidden pb-[76px] focus:outline-none'
        }
      >
        <div className="h-full min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y">
          <Routes>
            <Route path="/" element={<LobbyPage />} />
            <Route path="/meet" element={<MeetPage />} />
            <Route path="/room/:id" element={<RoomRouteBridge />} />
            <Route path="/competitions" element={<CompetitionsPage />} />
            <Route path="/grand-competition" element={<GrandCompetitionPage />} />
            <Route path="/games" element={<GamesCenterPage />} />
            <Route path="/store" element={<StorePage />} />
            <Route path="/bag" element={<BagPage />} />
            <Route path="/diamond-wallet" element={<DiamondWalletPage />} />
            <Route path="/my-level" element={<MyLevelPage />} />
            <Route path="/wallet" element={<WalletPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/profile/:id" element={<PublicProfilePage />} />
            <Route path="/svip" element={<SvipPage />} />
            <Route path="/families" element={<FamiliesPage />} />
            <Route path="/messages" element={<MessagesPage />} />
            <Route path="/agency" element={<AgencyPage />} />
            <Route
              path="/admin"
              element={
                isSuperAdminUser(user) ? <AdminPage /> : <Navigate to="/" replace />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </main>
      {!isFullScreenRoom && !isFullScreenSvip && !isPrivateChatOpen && !isAgencyPage && (
        <BottomNav />
      )}
      {shouldKeepRoomMounted && (
        <div style={{ display: isRoomMinimized ? 'none' : 'contents' }}>
          <RoomPage />
        </div>
      )}
      <GlobalRoyalGiftTicker />
      <FloatingMinimizedRoom />
      <UserMiniProfileModal />
      <CpRequestListener />
      <PrivateVoiceCallOverlay />
      {showExitConfirm && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-950/60 p-5 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="exit-app-title"
            className="w-full max-w-sm rounded-3xl border border-amber-200 bg-white p-6 text-center shadow-2xl"
          >
            <h2 id="exit-app-title" className="text-lg font-extrabold text-slate-900">
              هل تريد الخروج من التطبيق؟
            </h2>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleConfirmAppExit}
                className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-extrabold text-white hover:bg-rose-700"
              >
                نعم
              </button>
              <button
                type="button"
                onClick={() => setShowExitConfirm(false)}
                className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-extrabold text-white hover:bg-emerald-800"
              >
                لا
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <ActiveRoomProvider>
          <MiniProfileProvider>
            <OfflineIndicator />
            <NetworkStatusBanner />
            <HashRouter>
              <AuthenticatedAppShell />
            </HashRouter>
          </MiniProfileProvider>
        </ActiveRoomProvider>
      </AuthProvider>
    </AppErrorBoundary>
  );
}
