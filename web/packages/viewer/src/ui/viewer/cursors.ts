import { DesignTokens } from '../../kit/index.ts';

const { graphiteSurface, hairline, paperWhite } = DesignTokens.colour;

/** The bottom band's pointers: a chevron on a small graphite disc, readable on any photo. */
function chevron(path: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="14" fill="${graphiteSurface}" stroke="${hairline}"/>`
    + `<path d="${path}" fill="none" stroke="${paperWhite}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  // Not a `data:` address: apps' content policies refuse those.
  return `url(${URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))}) 16 16`;
}

let cursors: { previous: string; next: string } | null = null;

/** Gives [element] the pointers as the variables its styles read. */
export function installCursors({ style }: HTMLElement): void {
  cursors ??= { previous: chevron('M18.5 9.5L12 16l6.5 6.5'), next: chevron('M13.5 9.5L20 16l-6.5 6.5') };
  style.setProperty('--rbv-cursor-previous', `${cursors.previous}, w-resize`);
  style.setProperty('--rbv-cursor-next', `${cursors.next}, e-resize`);
}
