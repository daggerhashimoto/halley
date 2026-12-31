const paths = {
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  copy: 'M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM16 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h.5',
  link: 'M9 15l6-6M7.5 10.5l-3 3a4.24 4.24 0 0 0 6 6l3-3M10.5 7.5l3-3a4.24 4.24 0 1 1 6 6l-3 3',
  book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14',
  sliders: 'M3 7h6m5 0h7M3 17h9m5 0h4M9 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0m3 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  terminal: 'M4 6l6 6-6 6m9 0h7',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2M12 20v2M2 12h2M20 12h2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42',
  moon: 'M20.8 14.3A9.25 9.25 0 0 1 9.7 3.2 9.1 9.1 0 1 0 20.8 14.3Z',
  arrow: 'M3.5 12h16M13 5.5l6.5 6.5-6.5 6.5',
  diagonal: 'M5 19 19 5M6 5h13v13',
  chevron: 'm6 9 6 6 6-6',
  right: 'm9 5.5 6.5 6.5L9 18.5',
  check: 'm4 12.5 5 5L20 6',
  close: 'M5 5l14 14M19 5 5 19',
  history: 'M3.5 10a8.75 8.75 0 1 1 2.1 8.1M3.5 5v5h5M12 7v5l3.6 2.1',
  reset: 'M20 10a8.3 8.3 0 1 0-.6 6M20 5v5h-5',
  info: 'M21.5 12a9.5 9.5 0 1 0-19 0 9.5 9.5 0 1 0 19 0M12 16v-5.2M12 7.5v.35',
  Stellar: 'M3.5 11.8A8.5 8.5 0 0 1 18 6M20.5 12.2A8.5 8.5 0 0 1 6 18M1.5 15.2l21-11M1.5 19.8l21-11',
  mint: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8M12 8v8',
  zap: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  redeem: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8',
  wrap: 'M2.6 7 12 2l9.4 5L12 12 2.6 7ZM2.6 12 12 17l9.4-5M2.6 17l9.4 5 9.4-5',
  swap: 'M7 20V4L3 8M7 4l4 4M17 4v16l-4-4m4 4 4-4',
  edit: 'm14 5 5 5M3 21l5-1L21 7a2.8 2.8 0 0 0-4-4L4 16Z',
};
export const Icon = ({ name, size = 18, stroke = 1.65, ...props }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    {...props}
  >
    <path d={paths[name]} />
  </svg>
);
export function Logo() {
  return <img className="logo" src="/halley.svg" width="48" height="48" alt="" draggable={false} />;
}
