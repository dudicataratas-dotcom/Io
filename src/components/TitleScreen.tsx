import React from 'react';

interface TitleScreenProps {
  onStart: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({ onStart }) => {
  return (
    <div className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between">
      {/* Asymmetric calm scrim on left & bottom so sunset forest vista shines on the right */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[rgba(15,10,7,0.82)] via-[rgba(18,12,8,0.44)] to-transparent"
      />
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[rgba(14,9,6,0.82)] to-transparent"
      />

      {/* Main Title Lockup anchored in left negative-space third */}
      <div className="relative z-10 flex-1 flex items-center px-6 sm:px-12 md:px-16">
        <div className="max-w-md pointer-events-auto">
          {/* Custom inline SVG twilight pine & setting sun emblem */}
          <svg
            viewBox="0 0 88 52"
            aria-hidden="true"
            className="w-16 h-10 mb-5"
          >
            <circle cx="44" cy="30" r="14" fill="#e58c44" fillOpacity="0.9" />
            <circle cx="44" cy="30" r="20" fill="none" stroke="#f5c284" strokeOpacity="0.32" strokeWidth="1.2" />
            <path
              d="M14 44 L24 22 L34 44 Z M32 44 L44 12 L56 44 Z M54 44 L64 24 L74 44 Z"
              fill="#17100b"
              stroke="#f0b673"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <line
              x1="6"
              y1="44"
              x2="82"
              y2="44"
              stroke="#f5c284"
              strokeOpacity="0.55"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </svg>

          <h1 className="font-display text-5xl sm:text-6xl font-semibold tracking-tight text-[#fcf4e8] leading-[1.04] hud-text-shadow">
            Crepúsculo
          </h1>

          <p className="mt-3 text-base sm:text-lg text-[#e8d5bf] leading-relaxed max-w-sm hud-text-shadow">
            Explore a floresta densa ao entardecer e acenda os cinco marcos antigos ao redor do lago.
          </p>

          <div className="mt-8 flex items-center gap-4">
            <button
              type="button"
              data-start="true"
              onClick={onStart}
              className="px-7 py-3.5 min-h-[48px] rounded-lg bg-[#e58c44] hover:bg-[#ef9d58] active:scale-[0.98] text-[#170f0a] font-semibold text-base tracking-wide shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-all duration-150 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffd79e]"
            >
              Explorar Floresta
            </button>
          </div>
        </div>
      </div>

      {/* Single flat, borderless control hint line in bottom safe margin */}
      <footer className="relative z-10 px-6 sm:px-12 md:px-16 pb-6 sm:pb-8">
        <p className="text-xs sm:text-sm text-[#d9c4ad] tracking-wide hud-text-shadow">
          Joystick ou WASD Mover <span aria-hidden="true">·</span> Deslize na tela para Olhar{' '}
          <span aria-hidden="true">·</span> Espaço Pular <span aria-hidden="true">·</span> Esc Pausar
        </p>
      </footer>
    </div>
  );
};
