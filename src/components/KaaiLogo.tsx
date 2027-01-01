interface KaaiBrandProps {
  className?: string;
}

export function KaaiBrandLockup({ className = '' }: KaaiBrandProps) {
  return (
    <div
      className={`overflow-hidden rounded-[12px] border border-[#E8E2D8] dark:border-[#24211C] bg-[#F1EDE4] dark:bg-[#000000] shadow-[0_1px_3px_rgba(39,37,31,0.05)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.6)] transition-colors ${className}`}
    >
      <img
        src={`${import.meta.env.BASE_URL}assets/kaai-logo-light.jpg`}
        alt="KAAI – Your Karate Management AI"
        referrerPolicy="no-referrer"
        className="w-full aspect-[3/2] object-cover object-center block dark:hidden"
      />
      <img
        src={`${import.meta.env.BASE_URL}assets/aistudio/FINAL_LOGO_de98994f.png`}
        alt="KAAI – Your Karate Management AI"
        referrerPolicy="no-referrer"
        className="w-full aspect-[3/2] object-cover object-center hidden dark:block"
      />
    </div>
  );
}

export function KaaiEmblem({ className = 'w-8 h-8 rounded-[8px]' }: KaaiBrandProps) {
  return (
    <div
      className={`overflow-hidden border border-[#D8D0C2] dark:border-[#2C2822] bg-[#FFFDF9] dark:bg-[#000000] shrink-0 ${className}`}
    >
      <img
        src={`${import.meta.env.BASE_URL}assets/kaai-emblem-light.jpg`}
        alt="KAAI"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover block dark:hidden"
      />
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 512 512"
        aria-label="KAAI"
        className="w-full h-full hidden dark:block"
      >
        <defs>
          <linearGradient id="kaaiDarkEmblemGold" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#B9954D" />
            <stop offset="50%" stopColor="#E6CA88" />
            <stop offset="100%" stopColor="#C9A45A" />
          </linearGradient>
          <linearGradient id="kaaiDarkEmblemEnso" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#4A4236" />
            <stop offset="100%" stopColor="#221E18" />
          </linearGradient>
        </defs>
        <rect width="512" height="512" fill="#000000" />
        <path
          d="M170 118 A176 176 0 1 1 164 388"
          fill="none"
          stroke="url(#kaaiDarkEmblemEnso)"
          strokeWidth="26"
          strokeLinecap="round"
        />
        <path
          d="M204 102 A186 186 0 0 1 428 290"
          fill="none"
          stroke="#6E5D41"
          strokeWidth="8"
          strokeLinecap="round"
          opacity="0.45"
        />
        <path d="M148 148 H208 V246 L296 148 H364 L222 280 L148 318 Z" fill="url(#kaaiDarkEmblemGold)" />
        <path d="M148 338 L208 306 V364 H148 Z" fill="url(#kaaiDarkEmblemGold)" />
        <path d="M236 290 L282 264 L364 364 H296 Z" fill="url(#kaaiDarkEmblemGold)" />
        <path d="M84 368 Q232 230 426 206 Q244 252 134 342 Z" fill="#F2DCA6" />
      </svg>
    </div>
  );
}
