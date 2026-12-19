import type { ReactNode } from 'react';

function Svg({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

type P = { size?: number };

export const IconPlus = (p: P) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
export const IconCheck = (p: P) => <Svg {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>;
export const IconClose = (p: P) => <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>;
export const IconChevronLeft = (p: P) => <Svg {...p}><path d="m14.5 6-6 6 6 6" /></Svg>;
export const IconChevronRight = (p: P) => <Svg {...p}><path d="m9.5 6 6 6-6 6" /></Svg>;
export const IconTarget = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="0.8" fill="currentColor" /></Svg>;
export const IconFlag = (p: P) => <Svg {...p}><path d="M6 21V4M6 4.5h11l-2.5 4 2.5 4H6" /></Svg>;
export const IconCalendar = (p: P) => <Svg {...p}><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></Svg>;
export const IconNotebook = (p: P) => <Svg {...p}><rect x="5" y="3.5" width="14" height="17" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></Svg>;
export const IconBook = (p: P) => <Svg {...p}><path d="M12 6.5c-2-1.3-4.6-1.8-8-1.5v13c3.4-.3 6 .2 8 1.5 2-1.3 4.6-1.8 8-1.5v-13c-3.4-.3-6 .2-8 1.5zM12 6.5v13" /></Svg>;
export const IconGear = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></Svg>;
export const IconTrash = (p: P) => <Svg {...p}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5" /></Svg>;
export const IconArchive = (p: P) => <Svg {...p}><rect x="3.5" y="4.5" width="17" height="4.5" rx="1" /><path d="M5 9v10.5h14V9M10 13h4" /></Svg>;
export const IconDownload = (p: P) => <Svg {...p}><path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" /></Svg>;
export const IconUpload = (p: P) => <Svg {...p}><path d="M12 15.5v-11M7.5 8.5 12 4l4.5 4.5M5 19.5h14" /></Svg>;
export const IconMountain = (p: P) => <Svg {...p}><path d="m3 19 6.5-11 3.5 5.5 2-3L21 19z" /><path d="m7.8 11 1.7 1.5L11 11" /></Svg>;
export const IconSunrise = (p: P) => <Svg {...p}><path d="M4 18h16M7.5 18a4.5 4.5 0 0 1 9 0M12 7v3M5.5 11.5l1.8 1.8M18.5 11.5l-1.8 1.8" /></Svg>;
export const IconEdit = (p: P) => <Svg {...p}><path d="M4.5 19.5 5 16 15.5 5.5l3 3L8 19z" /><path d="m13.5 7.5 3 3" /></Svg>;
export const IconUndo = (p: P) => <Svg {...p}><path d="M8 5 4 9l4 4" /><path d="M4 9h9.5a5.5 5.5 0 0 1 0 11H9" /></Svg>;
