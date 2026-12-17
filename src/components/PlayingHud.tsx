import React from 'react';
import { HudSnapshot } from '../game/ForestEngine';
import { LANDMARKS } from '../game/worldMath';
import { VirtualJoystick } from './VirtualJoystick';

interface PlayingHudProps {
  hud: HudSnapshot;
  muted: boolean;
  onJoystickChange: (x: number, y: number) => void;
  onJump: () => void;
  onToggleMute: () => void;
  onPause: () => void;
}

export const PlayingHud: React.FC<PlayingHudProps> = ({
  hud,
  muted,
  onJoystickChange,
  onJump,
  onToggleMute,
  onPause,
}) => {
  const discoveredSet = new Set(hud.discoveredIds);

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-4 sm:p-6">
      {/* Top Perimeter Clusters (Compact, unobstructed center viewport) */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left: Landmark Progress & Compass */}
        <div className="bg-[rgba(19,13,9,0.72)] border border-[rgba(245,219,188,0.18)] rounded-lg px-3.5 py-2.5 shadow-[0_6px_20px_rgba(0,0,0,0.4)]">
          <div className="flex items-baseline gap-3">
            <div className="flex items-baseline gap-1.5">
              <span className="font-mono-num text-2xl font-semibold text-[#fdf3e6] leading-none">
                {hud.discoveredCount}/{hud.totalLandmarks}
              </span>
              <span className="text-[11px] font-semibold tracking-wider text-[#d9b68c]">
                MARCOS
              </span>
            </div>

            <span aria-hidden="true" className="text-[rgba(245,219,188,0.28)]">
              ·
            </span>

            <span
              className="font-mono-num text-sm font-medium text-[#f2be85]"
              aria-label={`Direção ${hud.compass}`}
            >
              {hud.compass}
            </span>
          </div>

          {/* 5 Crafted Lantern Socket Pips */}
          <div className="mt-2 flex items-center gap-1.5" aria-hidden="true">
            {LANDMARKS.map((lm) => {
              const found = discoveredSet.has(lm.id);
              return (
                <svg key={lm.id} viewBox="0 0 16 16" className="w-3.5 h-3.5">
                  <polygon
                    points="8,1 14,8 8,15 2,8"
                    fill={found ? '#f0a250' : 'rgba(255,235,210,0.08)'}
                    stroke={found ? '#ffe7be' : 'rgba(245,219,188,0.34)'}
                    strokeWidth="1.2"
                  />
                </svg>
              );
            })}
          </div>

          {/* Quiet nearest undiscovered landmark cue */}
          {hud.nearestUndiscoveredName && hud.nearestUndiscoveredDist !== null && (
            <p className="mt-1.5 text-xs text-[#ccb69e] whitespace-nowrap">
              {hud.nearestUndiscoveredName} ·{' '}
              <span className="font-mono-num">{hud.nearestUndiscoveredDist}m</span>
            </p>
          )}
        </div>

        {/* Top-Right: Compact Mute & Pause Square Buttons (>= 44px mobile touch targets) */}
        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            tabIndex={-1}
            aria-label={muted ? 'Ativar som' : 'Silenciar som'}
            title={muted ? 'Ativar som (M)' : 'Silenciar som (M)'}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="w-11 h-11 rounded-lg bg-[rgba(19,13,9,0.72)] hover:bg-[rgba(34,23,16,0.85)] border border-[rgba(245,219,188,0.22)] flex items-center justify-center text-[#f7e8d4] transition-colors cursor-pointer"
          >
            {muted ? (
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <line x1="22" y1="9" x2="16" y2="15" />
                <line x1="16" y1="9" x2="22" y2="15" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Pausar jogo"
            title="Pausar (Esc)"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="w-11 h-11 rounded-lg bg-[rgba(19,13,9,0.72)] hover:bg-[rgba(34,23,16,0.85)] border border-[rgba(245,219,188,0.22)] flex items-center justify-center text-[#f7e8d4] transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          </button>
        </div>
      </div>

      {/* Transient Landmark Discovery Notification */}
      {hud.toastTitle && (
        <div className="self-center mt-2 bg-[rgba(20,13,9,0.82)] border border-[rgba(240,162,80,0.48)] rounded-lg px-5 py-3 text-center shadow-[0_10px_28px_rgba(0,0,0,0.5)]">
          <p className="text-[11px] font-semibold tracking-widest text-[#f0a858]">
            MARCO DESCOBERTO
          </p>
          <p className="font-display text-xl text-[#fdf4e7] mt-0.5">{hud.toastTitle}</p>
          {hud.toastSubtitle && (
            <p className="text-xs text-[#d6c2ac] mt-0.5">{hud.toastSubtitle}</p>
          )}
        </div>
      )}

      {/* Bottom Ergonomic Mobile Controls: Left Virtual Joystick + Right Jump Button */}
      <div className="flex items-end justify-between pb-1 sm:pb-2">
        <VirtualJoystick onChange={onJoystickChange} />

        <div className="flex flex-col items-end gap-2">
          <button
            type="button"
            tabIndex={-1}
            aria-label="Pular"
            onPointerDown={(e) => {
              e.stopPropagation();
              onJump();
            }}
            onClick={(e) => e.currentTarget.blur()}
            className="pointer-events-auto touch-none w-14 h-14 rounded-full bg-[rgba(19,13,9,0.68)] active:bg-[rgba(229,146,71,0.85)] active:text-[#170f0a] border border-[rgba(245,219,188,0.3)] flex items-center justify-center text-[#f7e8d4] shadow-[0_6px_18px_rgba(0,0,0,0.45)] transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5" />
              <path d="M5 12l7-7 7 7" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
};
