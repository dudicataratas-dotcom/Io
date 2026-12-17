import React from 'react';
import { HudSnapshot } from '../game/ForestEngine';

interface StatusModalProps {
  hud: HudSnapshot;
  onResume: () => void;
  onContinueExploring: () => void;
  onRestart: () => void;
  onTitle: () => void;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const StatusModal: React.FC<StatusModalProps> = ({
  hud,
  onResume,
  onContinueExploring,
  onRestart,
  onTitle,
}) => {
  const isVictory = hud.phase === 'gameover';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="status-modal-title"
      className="fixed inset-0 z-30 bg-[rgba(12,8,6,0.72)] flex items-center justify-center p-5"
    >
      <div className="w-full max-w-md rounded-xl bg-[#1a120d] border border-[rgba(245,218,186,0.22)] p-6 sm:p-7 shadow-[0_20px_50px_rgba(0,0,0,0.65)]">
        <p className="text-xs font-semibold tracking-widest text-[#e59247]">
          {isVictory ? 'EXPLORAÇÃO COMPLETA' : 'PAUSA'}
        </p>

        <h2
          id="status-modal-title"
          className="font-display text-3xl text-[#fcf4e8] mt-1.5"
        >
          {isVictory ? 'Todos os Marcos Acesos' : 'Floresta em Pausa'}
        </h2>

        <p className="mt-2 text-sm text-[#cbb6a0] leading-relaxed">
          {isVictory
            ? 'Você percorreu os caminhos do entardecer e iluminou os cinco marcos antigos ao redor do lago.'
            : 'Descanse sob o crepúsculo ou retome sua caminhada pela mata.'}
        </p>

        {/* Tabular Stats Strip */}
        <div className="mt-6 grid grid-cols-3 gap-3 border-y border-[rgba(245,218,186,0.14)] py-4">
          <div>
            <p className="text-[11px] font-medium text-[#b59e88]">Marcos</p>
            <p className="font-mono-num text-xl font-semibold text-[#fdf4e7] mt-0.5">
              {hud.discoveredCount}/{hud.totalLandmarks}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium text-[#b59e88]">Distância</p>
            <p className="font-mono-num text-xl font-semibold text-[#fdf4e7] mt-0.5">
              {hud.distanceMeters}m
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium text-[#b59e88]">Tempo</p>
            <p className="font-mono-num text-xl font-semibold text-[#fdf4e7] mt-0.5">
              {formatDuration(hud.elapsedSeconds)}
            </p>
          </div>
        </div>

        {/* Primary & Secondary Actions */}
        <div className="mt-6 flex flex-col gap-2.5">
          {isVictory ? (
            <>
              <button
                type="button"
                data-start="true"
                onClick={onRestart}
                className="w-full min-h-[46px] px-5 py-3 rounded-lg bg-[#e58c44] hover:bg-[#ef9d58] text-[#170f0a] font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Nova Exploração
              </button>
              <button
                type="button"
                onClick={onContinueExploring}
                className="w-full min-h-[44px] px-5 py-2.5 rounded-lg bg-[rgba(245,219,188,0.1)] hover:bg-[rgba(245,219,188,0.16)] text-[#f5e6d3] font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Continuar Explorando Livremente
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onResume}
                className="w-full min-h-[46px] px-5 py-3 rounded-lg bg-[#e58c44] hover:bg-[#ef9d58] text-[#170f0a] font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Continuar
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={onRestart}
                  className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[rgba(245,219,188,0.1)] hover:bg-[rgba(245,219,188,0.16)] text-[#f5e6d3] font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  Reiniciar
                </button>
                <button
                  type="button"
                  onClick={onTitle}
                  className="min-h-[44px] px-4 py-2.5 rounded-lg bg-[rgba(245,219,188,0.06)] hover:bg-[rgba(245,219,188,0.12)] text-[#d9c4ad] font-medium text-sm transition-colors cursor-pointer whitespace-nowrap"
                >
                  Início
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
