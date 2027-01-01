/**
 * Icônes de la barre d'outils — SVG inline 24×24 en trait (currentColor),
 * pour ne pas embarquer une bibliothèque d'icônes pour une dizaine de glyphes.
 */

import type { ReactNode, SVGProps } from 'react';

function Icon({ children, ...props }: SVGProps<SVGSVGElement> & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export const BuildIcon = () => (
  <Icon>
    <path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z" />
    <path d="M4 7.5 12 12l8-4.5M12 12v9" />
  </Icon>
);

/** Relever le terrain : une butte et une flèche vers le haut. */
export const RaiseIcon = () => (
  <Icon>
    <path d="M3 20c3.5 0 4.5-6 9-6s5.5 6 9 6" />
    <path d="M12 10V3M9 6l3-3 3 3" />
  </Icon>
);

/** Style peint : un pinceau et sa touche. */
export const PaintIcon = () => (
  <Icon>
    <path d="M20 3.5c-4 1.8-7.6 5-9.6 8.6l2.5 2.5c3.6-2 6.4-6.6 7.1-11.1Z" />
    <path d="M9.4 13.4c-2.6-.2-3.6 1.6-3.8 3.4-.1 1.4-.9 2.4-2.1 3.1 3.6 1 8 .1 8.4-3.9" />
  </Icon>
);

/** Creuser le terrain : une cuvette et une flèche vers le bas. */
export const LowerIcon = () => (
  <Icon>
    <path d="M3 13c3.5 0 4.5 7 9 7s5.5-7 9-7" />
    <path d="M12 3v8M9 8l3 3 3-3" />
  </Icon>
);

export const DemolishIcon = () => (
  <Icon>
    <path d="M14.5 4.5 19.5 9.5" />
    <path d="m17 7-9.5 9.5" />
    <path d="M13 3.5c2.5-.8 5.3-.2 7.5 1.5-1.2-.2-2.6.1-3.6.8" />
    <path d="m5 19 2.5-2.5" />
    <path d="M3.5 20.5 5 19" />
  </Icon>
);

export const UndoIcon = () => (
  <Icon>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Icon>
);

export const RedoIcon = () => (
  <Icon>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Icon>
);

/** Taille de la grille : un damier de 2 × 2. */
export const GridSizeIcon = () => (
  <Icon>
    <rect x="4" y="4" width="16" height="16" rx="1.5" />
    <path d="M12 4v16M4 12h16" />
  </Icon>
);

export const RoundTownIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="3.5" />
    <path d="M12 3.5v5M12 15.5v5M3.5 12h5M15.5 12h5" />
  </Icon>
);

/** Village au hasard : un dé. */
export const GenerateIcon = () => (
  <Icon>
    <rect x="4" y="4" width="16" height="16" rx="3.5" />
    <path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" strokeWidth="2.6" />
  </Icon>
);

/** Rivière : trois vagues. */
export const RiverIcon = () => (
  <Icon>
    <path d="M3 7c3-2.5 6 2.5 9 0s6-2.5 9 0M3 12.5c3-2.5 6 2.5 9 0s6-2.5 9 0M3 18c3-2.5 6 2.5 9 0s6-2.5 9 0" />
  </Icon>
);

/** Scène animée : le vent. */
export const MotionIcon = () => (
  <Icon>
    <path d="M3 9h11a2.5 2.5 0 1 0-2.4-3.2M3 13h16a2.5 2.5 0 1 1-2.4 3.2M3 17h8a2 2 0 1 1-1.9 2.6" />
  </Icon>
);

export const ClearIcon = () => (
  <Icon>
    <path d="M4 7h16M10 11v6M14 11v6" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </Icon>
);

export const ShareIcon = () => (
  <Icon>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
  </Icon>
);

export const CameraIcon = () => (
  <Icon>
    <path d="M4 8h3l2-3h6l2 3h3v11H4V8Z" />
    <circle cx="12" cy="13" r="3.5" />
  </Icon>
);

export const HelpIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" />
    <path d="M12 17h.01" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon width="16" height="16">
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

/** Sauter : une flèche qui quitte le sol. */
export const JumpIcon = () => (
  <Icon>
    <path d="M12 16V5M7 10l5-5 5 5M6 20h12" />
  </Icon>
);

/** Promenade (vue à la première personne) : un marcheur. */
export const WalkIcon = () => (
  <Icon>
    <circle cx="13" cy="4.5" r="1.8" />
    <path d="M9 21l2.5-6.5L14 17v4" />
    <path d="M11.5 14.5 12.5 9l-3 1.5-1.5 3" />
    <path d="M12.5 9l2 3 3 1" />
  </Icon>
);
