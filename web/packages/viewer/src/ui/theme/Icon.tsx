/** 16 × 16, drawn with a line 1.5 wide. */
const PATHS = {
  arrowUp: 'M8 13V3M4 7l4-4 4 4',
  bin: 'M3 4.5h10M6 4.5v-2h4v2M4.2 4.5l.6 9h6.4l.6-9M6.8 7v4M9.2 7v4',
  check: 'M2.5 2.5h11v11h-11zM5 8l2 2 4-4',
  chevron: 'M6 4l4 4-4 4',
  checkOff: 'M2.5 2.5h11v11h-11z',
  clock: 'M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11M8 5v3.2l2 1.3',
  close: 'M4 4l8 8M12 4l-8 8',
  cloud: 'M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.6 0 3 3 0 0 1-.3 6z',
  compare: 'M2 3h5v10H2zM9 3h5v10H9z',
  copy: 'M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8z',
  copyTo: 'M1.5 13V3.5h4l1.5 2h7.5V13zM8 7.2v4M6 9.2h4',
  crop: 'M4.5 1.5v10h10M1.5 4.5h10v10',
  desktop: 'M2 3h12v8H2zM6 13.5h4',
  download: 'M8 2.5V11M4.5 7.5L8 11l3.5-3.5M3 13.5h10',
  drive: 'M2 9.5h12V13H2zM2 9.5L4 3h8l2 6.5M11 11.3h.5',
  eyeOff: 'M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8M3 13L13 3',
  export: 'M8 10V2M4.8 5.2L8 2l3.2 3.2M4 8H2.5v5.5h11V8H12',
  fill: 'M2 3h12v10H2zM4.5 5.5h7v5h-7z',
  first: 'M4 3.5v9M12.5 3.5L6.5 8l6 4.5z',
  flag: 'M4 14V2.5h8l-2 3 2 3H4',
  folder: 'M1.5 12.5v-9H6l1.5 2h7v7z',
  grid: 'M2.5 2.5H7V7H2.5zM9 2.5h4.5V7H9zM2.5 9H7v4.5H2.5zM9 9h4.5v4.5H9z',
  help: 'M8 2a6 6 0 1 1 0 12A6 6 0 0 1 8 2M6.2 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.8.6-.8 1.2M8 11.2h.01',
  home: 'M2 8l6-5.5L14 8M4 6.5v7h8v-7',
  landscape: 'M1.5 4h13v8h-13z',
  last: 'M12 3.5v9M3.5 3.5l6 4.5-6 4.5z',
  list: 'M5.5 4H14M5.5 8H14M5.5 12H14M2 4h.5M2 8h.5M2 12h.5',
  minus: 'M3 8h10',
  network: 'M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11M2.5 8h11M8 2.5c-3.5 3.5-3.5 7.5 0 11M8 2.5c3.5 3.5 3.5 7.5 0 11',
  moveTo: 'M1.5 13V3.5h4l1.5 2h7.5V13zM5 9.2h6M8.9 7.1L11 9.2l-2.1 2.1',
  newFolder: 'M1.5 13V3.5h4l1.5 2h7.5V13zM8 7.2v4M6 9.2h4',
  picture: 'M2 3h12v10H2zM2 11l3.5-3.5 3 3 2-2L14 12M10.5 6h.5',
  pin: 'M5.5 2.5h5M6.5 2.5V7l-2 2.5h7l-2-2.5V2.5M8 9.5V14',
  play: 'M4.5 2.5v11l9-5.5z',
  plus: 'M3 8h10M8 3v10',
  portrait: 'M4 1.5h8v13H4z',
  preview: 'M2 3h12v10H2zM10 3v10',
  rotateLeft: 'M3 6.5h6a3.5 3.5 0 0 1 0 7H6M5.8 3.5L3 6.5l2.8 3',
  rotateRight: 'M13 6.5H7a3.5 3.5 0 0 0 0 7h3M10.2 3.5L13 6.5l-2.8 3',
  search: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9M10.3 10.3L14 14',
  shrink: 'M13.5 2.5l-4.5 4.5M9 3.5V7h3.5M2.5 13.5L7 9M7 12.5V9H3.5',
  star: 'M8 2l1.8 3.9 4.2.5-3.1 2.9.8 4.2L8 11.4l-3.7 2.1.8-4.2L2 6.4l4.2-.5z',
  undo: 'M3.5 3v3.5H7M3.8 6.3A5 5 0 1 1 3 9',
  unflag: 'M4 14V2.5h8l-2 3 2 3H4M2 2l12 12',
  upFolder: 'M13 13H6V3.5M2.5 7L6 3.5 9.5 7',
  warning: 'M8 2.5L14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1',
  window: 'M2 3h12v10H2zM2 5.8h12',
  zoomIn: 'M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9M10.3 10.3L14 14M5 7h4M7 5v4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round"
      strokeLinejoin="round" fill={filled ? 'currentColor' : 'none'}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
