/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { PlayingHud } from './components/PlayingHud';
import { StatusModal } from './components/StatusModal';
import { TitleScreen } from './components/TitleScreen';
import { ForestEngine, HudSnapshot } from './game/ForestEngine';
import { LANDMARKS } from './game/worldMath';

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  discoveredCount: 0,
  totalLandmarks: LANDMARKS.length,
  discoveredIds: [],
  nearestUndiscoveredName: LANDMARKS[0].name,
  nearestUndiscoveredDist: 16,
  compass: 'N',
  distanceMeters: 0,
  elapsedSeconds: 0,
  toastTitle: null,
  toastSubtitle: null,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ForestEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [muted, setMuted] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      engineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const engine = new ForestEngine(mountEl, {
      onHudUpdate: (snapshot) => setHud(snapshot),
      onWebglError: (msg) => setWebglError(msg),
    });
    engineRef.current = engine;

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startGame();
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'KeyM' && !e.repeat) {
        handleToggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleMute]);

  const handleJoystickChange = useCallback((x: number, y: number) => {
    engineRef.current?.setJoystickVector(x, y);
  }, []);

  const handleJump = useCallback(() => {
    engineRef.current?.triggerJump();
  }, []);

  const handleStart = useCallback(() => {
    engineRef.current?.startGame();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.setPaused(true);
  }, []);

  const handleResume = useCallback(() => {
    engineRef.current?.setPaused(false);
  }, []);

  const handleContinueExploring = useCallback(() => {
    engineRef.current?.continueExploring();
  }, []);

  const handleRestart = useCallback(() => {
    engineRef.current?.resetRun();
  }, []);

  const handleTitle = useCallback(() => {
    engineRef.current?.returnToTitle();
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#120d0a]">
      {/* Isolated WebGL canvas container (never torn down by React HUD updates) */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 z-0 w-full h-full"
        aria-label="Cena 3D da floresta ao entardecer"
      />

      {webglError && (
        <div
          role="alert"
          className="fixed inset-0 z-40 bg-[#140e0a] flex items-center justify-center p-6 text-center"
        >
          <div className="max-w-sm rounded-xl bg-[#1e1510] border border-[rgba(245,218,186,0.2)] p-6">
            <h1 className="font-display text-2xl text-[#fcf4e8]">
              WebGL Indisponível
            </h1>
            <p className="mt-2 text-sm text-[#cbb6a0]">{webglError}</p>
          </div>
        </div>
      )}

      {!webglError && hud.phase === 'title' && (
        <TitleScreen onStart={handleStart} />
      )}

      {!webglError && hud.phase === 'playing' && (
        <PlayingHud
          hud={hud}
          muted={muted}
          onJoystickChange={handleJoystickChange}
          onJump={handleJump}
          onToggleMute={handleToggleMute}
          onPause={handlePause}
        />
      )}

      {!webglError && (hud.phase === 'paused' || hud.phase === 'gameover') && (
        <StatusModal
          hud={hud}
          onResume={handleResume}
          onContinueExploring={handleContinueExploring}
          onRestart={handleRestart}
          onTitle={handleTitle}
        />
      )}
    </main>
  );
}
