import React, { useRef, useState } from 'react';
import { normalizeJoystickInput } from '../game/worldMath';

interface VirtualJoystickProps {
  onChange: (x: number, y: number) => void;
}

const BASE_SIZE = 116;
const MAX_RADIUS = 40;

export const VirtualJoystick: React.FC<VirtualJoystickProps> = ({ onChange }) => {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const activePointerId = useRef<number | null>(null);
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);

  const updateFromClientPoint = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;

    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, MAX_RADIUS);
    const visualX = dist > 0 ? (dx / dist) * clampedDist : 0;
    const visualY = dist > 0 ? (dy / dist) * clampedDist : 0;
    setKnobOffset({ x: visualX, y: visualY });

    const normalized = normalizeJoystickInput(dx, dy, MAX_RADIUS, 0.1);
    onChange(normalized.x, normalized.y);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (activePointerId.current !== null) return;
    activePointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(true);
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== activePointerId.current) return;
    e.stopPropagation();
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const releasePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== activePointerId.current) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    activePointerId.current = null;
    setActive(false);
    setKnobOffset({ x: 0, y: 0 });
    onChange(0, 0);
  };

  return (
    <div
      ref={baseRef}
      data-testid="virtual-joystick"
      role="application"
      aria-label="Joystick virtual de movimento"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={releasePointer}
      onPointerCancel={releasePointer}
      style={{ width: BASE_SIZE, height: BASE_SIZE }}
      className="relative pointer-events-auto touch-none rounded-full flex items-center justify-center cursor-grab active:cursor-grabbing"
    >
      {/* Outer tactile ring (solid rgba surface, no backdrop-filter over WebGL) */}
      <div
        className={`absolute inset-0 rounded-full border transition-colors duration-150 ${
          active
            ? 'bg-[rgba(24,16,11,0.72)] border-[rgba(242,166,90,0.68)]'
            : 'bg-[rgba(20,13,9,0.56)] border-[rgba(245,222,194,0.28)]'
        }`}
      />

      {/* Subtle inner compass ring & cardinal ticks */}
      <svg
        viewBox="0 0 116 116"
        aria-hidden="true"
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        <circle
          cx="58"
          cy="58"
          r="34"
          fill="none"
          stroke="rgba(245, 222, 194, 0.14)"
          strokeWidth="1"
        />
        <path
          d="M58 10 L58 18 M58 98 L58 106 M10 58 L18 58 M98 58 L106 58"
          stroke="rgba(242, 166, 90, 0.45)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>

      {/* Movable tactile thumb nub */}
      <div
        style={{
          transform: `translate3d(${knobOffset.x}px, ${knobOffset.y}px, 0)`,
        }}
        className={`w-12 h-12 rounded-full border shadow-[0_4px_14px_rgba(0,0,0,0.55)] transition-colors duration-100 flex items-center justify-center pointer-events-none ${
          active
            ? 'bg-[#e59247] border-[#ffe3b8]'
            : 'bg-[rgba(229,146,71,0.82)] border-[rgba(255,227,184,0.6)]'
        }`}
      >
        <div className="w-3.5 h-3.5 rounded-full bg-[rgba(30,18,10,0.4)]" />
      </div>
    </div>
  );
};
