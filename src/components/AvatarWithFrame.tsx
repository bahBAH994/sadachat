import React, { useCallback, useState } from 'react';
import { User } from 'lucide-react';
import { resolveAsset } from '../lib/assets';
import { getVipTierConfig, parseVipTierKey } from '../lib/sadaCatalog';
import type { VipTierKey } from '../types';
import { TransparentAssetImage, TransparentAssetVideo } from './TransparentAssetImage';

const FRAME_CLASSES: Record<string, string> = {
  frame_obsidian: 'ring-2 ring-[#D4AF37]/50 shadow-[0_0_12px_rgba(212,175,55,0.25)]',
  frame_crescent: 'ring-2 ring-[#F3D37A] shadow-[0_0_18px_rgba(243,211,122,0.5)]',
  frame_sapphire: 'ring-[3px] ring-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.55)]',
  frame_imperial: 'ring-[3px] ring-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.75)]',
  frame_silver_7d: 'ring-[3px] ring-slate-200 shadow-[0_0_20px_rgba(226,232,240,0.68)]',
  frame_gold_15d: 'ring-[3px] ring-[#FCE9A6] shadow-[0_0_24px_rgba(243,211,122,0.85)]',
  frame_royal_30d: 'ring-[4px] ring-amber-300 shadow-[0_0_30px_rgba(251,191,36,0.95)]',
  frame_car_luxury: 'ring-[3px] ring-emerald-400 shadow-[0_0_22px_rgba(16,185,129,0.75)]',
  frame_winged_falcon: 'ring-[3px] ring-amber-400 animate-falcon-aura',
  frame_diamond_crown: 'ring-[3px] ring-sky-400 animate-diamond-aura',
  frame_imperial_dragon: 'ring-[4px] ring-amber-300 animate-dragon-aura',
  frame_emerald_aura: 'ring-[3px] ring-emerald-400 animate-falcon-aura',
  frame_royal_phoenix: 'ring-[3px] ring-amber-400 animate-dragon-aura',
  frame_galaxy_sovereign: 'ring-[4px] ring-violet-400 animate-diamond-aura',
  frame_host_gift_7d: 'ring-[3px] ring-rose-400 animate-diamond-aura',
};

const FRAME_3D_BADGE: Record<string, { glyph: string; ringBg: string; topGlyph?: string }> = {
  frame_car_luxury: {
    glyph: '🏎️',
    ringBg: 'conic-gradient(from 0deg, #10b981, #34d399, #fde047, #10b981)',
  },
  frame_winged_falcon: {
    glyph: '🦅',
    ringBg: 'conic-gradient(from 0deg, #f59e0b, #fef08a, #10b981, #f59e0b)',
  },
  frame_diamond_crown: {
    glyph: '👑',
    ringBg: 'conic-gradient(from 0deg, #38bdf8, #a855f7, #e0f2fe, #38bdf8)',
  },
  frame_imperial_dragon: {
    glyph: '🐉',
    ringBg: 'conic-gradient(from 0deg, #ef4444, #f59e0b, #fef08a, #ef4444)',
    topGlyph: '🐉',
  },
  frame_emerald_aura: {
    glyph: '💚',
    ringBg: 'conic-gradient(from 0deg, #10b981, #34d399, #fef08a, #10b981)',
    topGlyph: '👑',
  },
  frame_royal_phoenix: {
    glyph: '🔥',
    ringBg: 'conic-gradient(from 0deg, #f97316, #fbbf24, #ef4444, #f97316)',
    topGlyph: '🔥',
  },
  frame_galaxy_sovereign: {
    glyph: '🌌',
    ringBg: 'conic-gradient(from 0deg, #8b5cf6, #38bdf8, #fde047, #8b5cf6)',
    topGlyph: '✦',
  },
  frame_host_gift_7d: {
    glyph: '🎁',
    ringBg: 'conic-gradient(from 0deg, #f43f5e, #fbbf24, #ec4899, #f43f5e)',
  },
};

interface AvatarWithFrameProps {
  src?: string | null;
  alt: string;
  frameId?: string | null;
  frameUrl?: string | null;
  vipTier?: VipTierKey | string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  customSizeClass?: string;
  isSpeaking?: boolean;
  animateFrame?: boolean;
  onClick?: () => void;
}

const SIZE_MAP = {
  xs: 'w-7 h-7',
  sm: 'w-9 h-9',
  md: 'w-12 h-12',
  lg: 'w-16 h-16',
  xl: 'w-24 h-24',
};

const ORNAMENT_SIZE = {
  md: { crown: '-top-3 text-lg', wing: 'text-xl', dragon: 'text-2xl', tail: 'text-xl' },
  lg: { crown: '-top-5 text-2xl', wing: 'text-2xl', dragon: 'text-3xl', tail: 'text-2xl' },
  xl: { crown: '-top-7 text-3xl', wing: 'text-4xl', dragon: 'text-4xl', tail: 'text-3xl' },
};

export function AvatarWithFrame({
  avatarUrl,
  frameUrl,
  size = "md",
  name,
  className = "",
  isSpeaking = false,
}: AvatarWithFrameProps) {
  const [frameColor, setFrameColor] = useState("#f59e0b");

  const handleFrameColor = useCallback((color: string) => {
    setFrameColor(color);
  }, []);

  const sizeClass =
    size === "xs"
      ? "h-9 w-9"
      : size === "sm"
      ? "h-12 w-12"
      : size === "lg"
      ? "h-20 w-20"
      : size === "xl"
      ? "h-24 w-24"
      : "h-14 w-14";

  const frameScaleClass =
    size === "xs" || size === "sm" || size === "md"
      ? "scale-[1.58]"
      : "scale-[1.78]";

  const initials = (name || "S").trim().charAt(0).toUpperCase();

  return (
    <div className={`relative inline-flex shrink-0 items-center justify-center ${sizeClass} ${className}`}>
      {isSpeaking && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full animate-ping opacity-40"
          style={{ backgroundColor: frameColor }}
        />
      )}

      <div
        className={`relative z-10 h-full w-full overflow-hidden rounded-full bg-slate-800 flex items-center justify-center transition-transform duration-200 ${
          frameUrl ? "scale-[0.78]" : ""
        }`}
      >
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={name || "User"}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="text-sm font-bold text-amber-300">{initials}</span>
        )}
      </div>

      {frameUrl && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-20 flex h-full w-full items-center justify-center ${frameScaleClass}`}
          style={{
            filter: `drop-shadow(0 0 6px ${frameColor}88)`,
          }}
        >
          {/\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(frameUrl) ? (
            <TransparentAssetVideo
              src={frameUrl}
              alt=""
              onDominantColor={handleFrameColor}
              className="h-full w-full object-contain"
            />
          ) : (
            <TransparentAssetImage
              src={frameUrl}
              alt=""
              onDominantColor={handleFrameColor}
              className="h-full w-full object-contain"
            />
          )}
        </div>
      )}
    </div>
  );
}
export default AvatarWithFrame;
