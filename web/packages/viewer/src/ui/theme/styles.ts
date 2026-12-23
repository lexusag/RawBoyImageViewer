import { DesignTokens } from '../../kit/index.ts';

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const variables = (prefix: string, values: Record<string, string | number>) =>
  Object.entries(values).map(([name, value]) => `--rbv-${prefix}${kebab(name)}: ${typeof value === 'number' ? `${value}px` : value};`).join(' ');

/** The design tokens as CSS variables: `--rbv-ink-black`, `--rbv-radius-control`, `--rbv-space-md`, `--rbv-font-body`. */
const TOKENS = [
  variables('', DesignTokens.colour), variables('radius-', DesignTokens.radius), variables('space-', DesignTokens.spacing),
  variables('font-', DesignTokens.fontSize),
].join(' ');

/**
 * Every class starts with `rbv-`, for the screens live inside other apps' pages. Colours come from the tokens only; nothing
 * is tinted or blurred around a photo.
 */
const CSS = `
.rbv-root {
  ${TOKENS}
  position: relative; width: 100%; height: 100%; overflow: hidden; box-sizing: border-box;
  background: var(--rbv-ink-black); color: var(--rbv-paper-white);
  font: var(--rbv-font-body)/1.35 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
  user-select: none; -webkit-user-select: none; cursor: default; outline: none;
}
.rbv-root *, .rbv-root *::before, .rbv-root *::after { box-sizing: border-box; }
.rbv-root :where(button, input, select) { font: inherit; color: inherit; margin: 0; }
.rbv-root :where(button) { background: none; border: 0; padding: 0; cursor: default; }
.rbv-root button:disabled { opacity: 0.4; }
.rbv-root :focus-visible { outline: 2px solid var(--rbv-safelight-amber); outline-offset: 1px; }
.rbv-root ::-webkit-scrollbar { width: 14px; }
.rbv-root ::-webkit-scrollbar-thumb {
  background: var(--rbv-ash-muted); background-clip: padding-box; border: 4px solid transparent; border-radius: 7px; min-height: 36px;
}
.rbv-row { display: flex; align-items: center; gap: var(--rbv-space-md); }
.rbv-row.rbv-tight { gap: var(--rbv-space-sm); }
.rbv-column { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.rbv-fill { flex: 1 1 0; min-width: 0; min-height: 0; }
.rbv-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rbv-title { font-size: var(--rbv-font-title); font-weight: 600; }
.rbv-label { font-size: var(--rbv-font-label); color: var(--rbv-ash-muted); }
/* For screen readers only. */
.rbv-spoken { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.rbv-toolbar { padding: 10px var(--rbv-space-md); border-bottom: 1px solid var(--rbv-hairline); }
.rbv-bar { flex: none; background: var(--rbv-graphite-surface); border-top: 1px solid var(--rbv-hairline); padding: 0 var(--rbv-space-md); }

.rbv-button, .rbv-root .rbv-select {
  padding: 6px 12px; border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-control); white-space: nowrap;
  background: var(--rbv-graphite-raised);
}
.rbv-button:active { opacity: 0.8; }
.rbv-button:disabled { opacity: 0.4; }
.rbv-button.rbv-primary { background: var(--rbv-safelight-amber); color: var(--rbv-amber-ink); border-color: transparent; }
.rbv-root .rbv-select { padding: 3px 6px; font-size: var(--rbv-font-label); }
.rbv-icon-button {
  width: 30px; height: 28px; flex: none; display: inline-flex; align-items: center; justify-content: center;
  border-radius: var(--rbv-radius-control);
}
.rbv-icon-button:hover:enabled { background: var(--rbv-graphite-raised); }
.rbv-icon-button[aria-pressed=true] { color: var(--rbv-safelight-amber); }
.rbv-segmented {
  display: inline-flex; flex: none; gap: 2px; padding: 2px; border: 1px solid var(--rbv-hairline); border-radius: 9px;
  background: var(--rbv-graphite-raised);
}
.rbv-segmented button {
  height: 22px; padding: 0 10px; border-radius: var(--rbv-radius-segment); font-size: var(--rbv-font-label);
  font-variant-numeric: tabular-nums; white-space: nowrap;
}
.rbv-segmented button[aria-checked=true] { background: var(--rbv-safelight-amber); color: var(--rbv-amber-ink); font-weight: 600; }
.rbv-search {
  display: flex; align-items: center; gap: 6px; width: 200px; height: 28px; padding: 0 10px; flex: 0 1 auto; min-width: 110px;
  border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-control); background: var(--rbv-graphite-raised);
}
.rbv-search:focus-within { border-color: var(--rbv-safelight-amber); }
.rbv-root .rbv-search input { flex: 1; min-width: 0; border: 0; background: none; outline: none; user-select: text; -webkit-user-select: text; }
.rbv-root .rbv-slider { width: 96px; accent-color: var(--rbv-safelight-amber); }

.rbv-rating { display: flex; align-items: center; gap: 4px; padding: 4px var(--rbv-space-sm); flex: none; }
.rbv-rating.rbv-compact { gap: 2px; padding: 0; }
.rbv-star { flex: 0 1 26px; min-width: 0; width: 26px; height: 28px; display: inline-flex; align-items: center; justify-content: center; color: var(--rbv-ash-muted); }
.rbv-compact .rbv-star { flex: none; width: 22px; }
.rbv-star[data-lit=true] { color: var(--rbv-safelight-amber); }
.rbv-rule { flex: none; width: 1px; height: 18px; margin: 0 4px; background: var(--rbv-hairline); }
.rbv-root .rbv-flag {
  display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 9px; border: 1px solid var(--rbv-hairline);
  border-radius: var(--rbv-radius-chip); background: var(--rbv-graphite-raised); font-size: var(--rbv-font-label);
}
.rbv-root .rbv-compact .rbv-flag { padding: 0 7px; }
.rbv-root .rbv-flag[aria-pressed=true] { background: var(--rbv-safelight-amber); color: var(--rbv-amber-ink); border-color: transparent; }
.rbv-root .rbv-flag[data-flag=reject][aria-pressed=true] { background: var(--rbv-warning-red); }
/* In two rows where it is narrow. */
.rbv-cull-bar { min-height: 44px; flex-wrap: wrap; padding-top: 5px; padding-bottom: 5px; row-gap: 5px; }

.rbv-divider { position: relative; flex: none; width: 1px; background: var(--rbv-hairline); touch-action: none; }
.rbv-divider::before { content: ''; position: absolute; inset: 0 -4px; cursor: col-resize; z-index: 1; }
.rbv-divider:hover, .rbv-divider[data-dragging=true] { background: var(--rbv-safelight-amber); }

.rbv-sidebar { flex: none; background: var(--rbv-graphite-surface); }
.rbv-sidebar-list { overflow-y: auto; scrollbar-gutter: stable; padding: 0 0 var(--rbv-space-sm) var(--rbv-space-sm); }
.rbv-sidebar-list.rbv-pinned { max-height: 264px; flex: none; border-bottom: 1px solid var(--rbv-hairline); }
.rbv-heading {
  display: flex; align-items: center; justify-content: space-between; margin: 0;
  padding: var(--rbv-space-md) var(--rbv-space-sm) 4px; font-size: var(--rbv-font-label); font-weight: 600; letter-spacing: 0.6px;
  text-transform: uppercase; color: var(--rbv-ash-muted);
}
.rbv-heading .rbv-icon-button { width: 18px; height: 18px; }
.rbv-folder {
  position: relative; display: flex; align-items: center; gap: 6px; min-height: 26px; padding: 1px 6px 1px 4px; margin-bottom: 2px;
  border-radius: var(--rbv-radius-chip);
}
.rbv-folder:hover, .rbv-folder[aria-current=true] { background: var(--rbv-graphite-raised); }
.rbv-folder[aria-current=true] { color: var(--rbv-safelight-amber); font-weight: 600; }
.rbv-folder[aria-current=true]::before {
  content: ''; position: absolute; left: 0; top: calc(50% - 8px); width: 3px; height: 16px; border-radius: 2px; background: currentColor;
}
.rbv-folder > svg { flex: none; color: var(--rbv-ash-muted); }
.rbv-folder[aria-current=true] > svg { color: inherit; }
.rbv-chevron { width: 14px; height: 22px; flex: none; color: var(--rbv-ash-muted); display: inline-flex; align-items: center; }
.rbv-chevron[aria-expanded=true] svg { transform: rotate(90deg); }

.rbv-scroller { position: relative; overflow-y: scroll; overflow-x: hidden; }
.rbv-scroller:focus-visible { outline: none; }
.rbv-canvas { position: relative; min-height: 100%; }
.rbv-cell { position: absolute; top: 0; left: 0; }
.rbv-picture {
  position: relative; display: flex; align-items: center; justify-content: center; padding: 6px; border-radius: var(--rbv-radius-control);
  background: var(--rbv-graphite-surface); color: var(--rbv-ash-muted);
}
.rbv-picture::after {
  content: ''; position: absolute; inset: 0; border: 1px solid var(--rbv-hairline); border-radius: inherit; pointer-events: none;
}
.rbv-cell:hover .rbv-picture, .rbv-cell[aria-selected=true] .rbv-picture { background: var(--rbv-graphite-raised); }
.rbv-cell[aria-selected=true] .rbv-picture::after { border: 2px solid var(--rbv-safelight-amber); }
.rbv-picture img, .rbv-list-row img { max-width: 100%; max-height: 100%; object-fit: contain; pointer-events: none; }
.rbv-rejected img { opacity: 0.4; }
.rbv-name { height: 16px; margin-top: 6px; font-size: var(--rbv-font-label); line-height: 16px; color: var(--rbv-ash-muted); text-align: center; }
.rbv-cell[aria-selected=true] .rbv-name { color: var(--rbv-paper-white); }
.rbv-badges { position: absolute; z-index: 1; bottom: 6px; right: 6px; display: flex; gap: 3px; }
.rbv-badges.rbv-start { right: auto; left: 6px; }
.rbv-badge {
  display: inline-flex; align-items: center; gap: 3px; height: 14px; padding: 0 4px; border-radius: 3px; font-size: 9px; font-weight: 600;
  background: var(--rbv-graphite-surface); color: var(--rbv-ash-muted);
}
.rbv-stars { color: var(--rbv-safelight-amber); }
.rbv-reject { color: var(--rbv-warning-red); }
.rbv-marquee { position: absolute; border: 1px solid var(--rbv-safelight-amber); pointer-events: none; z-index: 2; }
.rbv-marquee::before { content: ''; position: absolute; inset: 0; background: var(--rbv-safelight-amber); opacity: 0.12; }

.rbv-list-head, .rbv-list-row { display: flex; align-items: center; }
.rbv-list-head {
  flex: none; height: 27px; padding: 0 calc(var(--rbv-space-md) + 16px) 0 calc(var(--rbv-space-md) + 2px);
  background: var(--rbv-graphite-surface); border-bottom: 1px solid var(--rbv-hairline); font-size: var(--rbv-font-label); color: var(--rbv-ash-muted);
}
.rbv-list-head .rbv-list-column { position: relative; }
.rbv-list-head .rbv-divider { position: absolute; left: 0; top: calc(50% - 7px); height: 14px; }
.rbv-list-row { border: 2px solid transparent; border-radius: var(--rbv-radius-control); color: var(--rbv-ash-muted); }
.rbv-list-row:hover, .rbv-list-row[aria-selected=true] { background: var(--rbv-graphite-raised); }
.rbv-list-row[aria-selected=true] { color: var(--rbv-paper-white); border-color: var(--rbv-safelight-amber); }
.rbv-list-picture { width: 48px; height: 28px; margin-right: var(--rbv-space-sm); flex: none; display: flex; align-items: center; justify-content: center; }
.rbv-list { container-type: inline-size; height: 100%; }
/* Where the list is narrow, columns go before the names do: they are in the preview too. */
@container (max-width: 560px) { .rbv-kindColumn { display: none; } }
@container (max-width: 480px) { .rbv-sizeColumn { display: none; } }
@container (max-width: 400px) { .rbv-dateColumn { display: none; } }
.rbv-list-column { flex: 0 1 auto; min-width: 0; padding: 0 8px; font-size: var(--rbv-font-label); }
.rbv-list-name { flex: 1 1 96px; min-width: 96px; }
.rbv-end { text-align: right; }
.rbv-list-rating { width: 84px; flex: none; display: flex; }

.rbv-empty {
  height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--rbv-space-md);
  padding: var(--rbv-space-xl); text-align: center;
}
.rbv-preview { flex: none; background: var(--rbv-ink-black); }
.rbv-preview-photo { display: flex; align-items: center; justify-content: center; padding: var(--rbv-space-sm); overflow: hidden; }
.rbv-preview-photo canvas { max-width: 100%; max-height: 100%; }
.rbv-preview-facts { padding: var(--rbv-space-md); background: var(--rbv-graphite-surface); }

.rbv-settings { height: auto; padding: var(--rbv-space-lg); }
.rbv-setting { display: flex; align-items: center; gap: var(--rbv-space-md); min-height: 36px; }
.rbv-setting input { accent-color: var(--rbv-safelight-amber); }

.rbv-viewer { position: absolute; inset: 0; z-index: 5; overflow: hidden; background: var(--rbv-ink-black); outline: none; }
.rbv-viewer[data-fills-screen=true] { position: fixed; }
.rbv-viewer canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; }
.rbv-viewer canvas[data-zoomed] { cursor: grab; }
.rbv-viewer canvas[data-holding] { cursor: grabbing; }
.rbv-viewer canvas[data-band=previous] { cursor: var(--rbv-cursor-previous, w-resize); }
.rbv-viewer canvas[data-band=next] { cursor: var(--rbv-cursor-next, e-resize); }
.rbv-viewer > .rbv-fade { pointer-events: none; }
.rbv-crop { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; }
.rbv-crop-outside { fill: rgb(0 0 0 / 0.6); }
.rbv-crop rect { fill: none; stroke: var(--rbv-paper-white); stroke-width: 1; }
.rbv-crop-thirds { fill: none; stroke: var(--rbv-paper-white); stroke-width: 1; opacity: 0.3; }
.rbv-crop-corners { fill: none; stroke: var(--rbv-paper-white); stroke-width: 3; }
/* Its bar wraps where the window is narrow. */
.rbv-tool-dock { position: absolute; left: 12px; right: 12px; bottom: var(--rbv-space-lg); display: flex; justify-content: center; pointer-events: none; }
.rbv-tool-bar {
  display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: var(--rbv-space-sm); padding: var(--rbv-space-sm) var(--rbv-space-md);
  border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-card); background: var(--rbv-graphite-surface); pointer-events: auto;
  transition: opacity 0.15s;
}
.rbv-tool-bar[data-shown=false] { opacity: 0; pointer-events: none; }
.rbv-compare { display: grid; grid-auto-columns: 1fr; grid-auto-flow: column; gap: 2px; }
.rbv-compare[data-count='4'] { grid-template: 1fr 1fr / 1fr 1fr; grid-auto-flow: row; }
.rbv-pane { position: relative; overflow: hidden; min-width: 0; min-height: 0; }
.rbv-pane[aria-current=true]::after { content: ''; position: absolute; inset: 0; border: 2px solid var(--rbv-safelight-amber); pointer-events: none; }
.rbv-pill {
  position: absolute; min-width: 64px; height: 22px; padding: 0 8px; border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-chip);
  background: var(--rbv-graphite-surface); font-size: var(--rbv-font-label); font-weight: 500; line-height: 20px; text-align: center;
  font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; opacity: 1; transition: opacity 0.15s;
}
.rbv-pill[data-shown=false] { opacity: 0; }
.rbv-pill.rbv-rejected { color: var(--rbv-warning-red); }
.rbv-viewer-error { position: absolute; display: flex; align-items: center; justify-content: center; padding: var(--rbv-space-xl); text-align: center; pointer-events: none; color: var(--rbv-warning-red); }
.rbv-spinner {
  position: absolute; right: var(--rbv-space-xl); bottom: var(--rbv-space-xl); width: 18px; height: 18px; border-radius: 50%; pointer-events: none;
  border: 2px solid var(--rbv-hairline); border-top-color: var(--rbv-paper-white); animation: rbv-turn 0.9s linear infinite;
}
@keyframes rbv-turn { to { transform: rotate(1turn); } }
.rbv-panel {
  position: absolute; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--rbv-hairline);
  border-radius: var(--rbv-radius-card); background: var(--rbv-graphite-surface); box-shadow: 0 4px 24px rgb(0 0 0 / 0.5);
  transition: opacity 0.15s ease-out, transform 0.15s ease-out, visibility 0s;
}
.rbv-panel[data-shown=false] { opacity: 0; visibility: hidden; transition-delay: 0s, 0s, 0.15s; }
.rbv-panel[data-edge=left][data-shown=false] { transform: translateX(-16px); }
.rbv-panel[data-edge=right][data-shown=false] { transform: translateX(16px); }
.rbv-panel[data-edge=top][data-shown=false] { transform: translateY(-16px); }
.rbv-panel-head { display: flex; align-items: center; gap: var(--rbv-space-sm); flex: none; padding: 9px var(--rbv-space-md); border-bottom: 1px solid var(--rbv-hairline); }
.rbv-panel-body { overflow-y: auto; padding: var(--rbv-space-sm); }
.rbv-panel-body .rbv-heading { padding-top: var(--rbv-space-sm); }
.rbv-action {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 36px; padding: 0 var(--rbv-space-sm); text-align: left;
  border-radius: var(--rbv-radius-control);
}
.rbv-action:hover { background: var(--rbv-graphite-raised); }
.rbv-action kbd {
  margin-left: auto; padding: 1px 6px; border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-chip); font: inherit;
  font-size: var(--rbv-font-label); color: var(--rbv-ash-muted);
}
.rbv-root .rbv-histogram {
  position: relative; display: block; width: 100%; height: 84px; padding: 3px 2px; overflow: hidden; border: 1px solid var(--rbv-hairline);
  border-radius: var(--rbv-radius-chip); background: var(--rbv-ink-black);
}
.rbv-histogram[aria-pressed=true] { border-color: var(--rbv-safelight-amber); box-shadow: inset 0 0 0 0.5px var(--rbv-safelight-amber); }
.rbv-histogram svg { display: block; width: 100%; height: 100%; isolation: isolate; }
/* RawBoy's channel colours; overlaps add up: red and green read yellow, all three white. */
.rbv-histogram path { mix-blend-mode: plus-lighter; fill-opacity: 0.75; }
.rbv-red { fill: rgb(230 69 61); }
.rbv-green { fill: rgb(69 199 89); }
.rbv-blue { fill: rgb(69 120 240); }
.rbv-clipped {
  position: absolute; top: 5px; display: flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 500; line-height: 12px;
  font-variant-numeric: tabular-nums;
}
.rbv-clipped::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--rbv-ash-muted); opacity: 0.6; }
.rbv-clipped[data-kind=shadows] { left: 5px; }
.rbv-clipped[data-kind=highlights] { right: 5px; flex-direction: row-reverse; }
.rbv-clipped[data-on=true]::before { opacity: 1; background: rgb(255 77 64); }
.rbv-clipped[data-kind=shadows][data-on=true]::before { background: rgb(89 140 255); }
.rbv-exposure { padding: 2px var(--rbv-space-sm); font-variant-numeric: tabular-nums; white-space: pre-wrap; user-select: text; -webkit-user-select: text; }
.rbv-tags { width: auto; margin: 4px var(--rbv-space-sm); }
.rbv-tag-group {
  display: flex; align-items: center; width: 100%; padding-left: 4px; font-size: var(--rbv-font-label); font-weight: 600; color: var(--rbv-ash-muted);
}
.rbv-fact { display: flex; gap: var(--rbv-space-sm); padding: 3px var(--rbv-space-sm); align-items: baseline; user-select: text; -webkit-user-select: text; }
.rbv-fact.rbv-stacked { display: block; }
.rbv-fact dt { width: 104px; flex: none; font-size: var(--rbv-font-label); color: var(--rbv-ash-muted); }
.rbv-fact dd { margin: 0; min-width: 0; overflow-wrap: anywhere; cursor: text; }
.rbv-crumbs { display: flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; justify-content: flex-end; color: var(--rbv-ash-muted); }
.rbv-crumbs > * { flex: none; }
.rbv-crumbs button:hover { color: var(--rbv-paper-white); }
.rbv-crumbs [aria-current] { color: var(--rbv-paper-white); font-weight: 600; }
.rbv-filmstrip { position: relative; flex: 1; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; outline: none; }
.rbv-filmstrip > div { position: relative; height: 72px; }
.rbv-filmstrip .rbv-picture { position: absolute; top: 0; width: 96px; height: 72px; padding: 3px; border-radius: var(--rbv-radius-chip); background: var(--rbv-graphite-raised); }
.rbv-filmstrip .rbv-picture[aria-selected=true]::after { border: 2px solid var(--rbv-safelight-amber); }
.rbv-filmstrip .rbv-badges { bottom: 4px; right: 4px; }
.rbv-filmstrip .rbv-badges.rbv-start { left: 4px; }
@media (prefers-reduced-motion: reduce) {
  .rbv-panel, .rbv-pill, .rbv-tool-bar { transition: none; }
  .rbv-panel { transform: none !important; }
  .rbv-spinner { animation-duration: 3s; }
}

.rbv-dialog {
  width: 420px; max-width: calc(100% - 32px); padding: var(--rbv-space-xl); border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-card);
  background: var(--rbv-graphite-surface); color: var(--rbv-paper-white); font: inherit;
}
.rbv-dialog::backdrop { background: rgb(0 0 0 / 0.5); }
.rbv-dialog p { margin: var(--rbv-space-sm) 0; }
.rbv-dialog > .rbv-title { margin-bottom: var(--rbv-space-md); }
.rbv-help { max-height: min(560px, calc(100vh - 240px)); margin-top: var(--rbv-space-sm); overflow-y: auto; }
.rbv-help dl { margin: 0; }
.rbv-help dl > div { display: flex; gap: var(--rbv-space-md); padding: 3px var(--rbv-space-sm); }
.rbv-help dt { width: 210px; flex: none; font-weight: 500; }
.rbv-help dd { margin: 0; flex: 1; color: var(--rbv-ash-muted); }
.rbv-dialog-end { margin-top: var(--rbv-space-lg); gap: var(--rbv-space-sm); }
.rbv-field { display: flex; align-items: baseline; gap: var(--rbv-space-md); margin: var(--rbv-space-sm) 0; }
.rbv-field > .rbv-label { width: 88px; flex: none; text-align: right; }
.rbv-field > div { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: var(--rbv-space-sm); }
.rbv-dialog .rbv-select { max-width: 260px; }
.rbv-dialog .rbv-button { padding-block: 4px; }
.rbv-root .rbv-field-text {
  min-width: 0; width: 100%; height: 26px; padding: 0 8px; border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-control);
  background: var(--rbv-graphite-raised); outline: none; user-select: text; -webkit-user-select: text;
}
.rbv-field > div > .rbv-field-text { flex: 1; }
.rbv-field > div > .rbv-field-text[style*=width] { flex: none; }
.rbv-root .rbv-field-text:focus { border-color: var(--rbv-safelight-amber); }
.rbv-check { display: flex; align-items: center; gap: var(--rbv-space-sm); }
.rbv-check input { margin: 0; accent-color: var(--rbv-safelight-amber); }
.rbv-keywords { display: flex; flex-wrap: wrap; gap: 4px; margin: var(--rbv-space-md) 0 0; }
.rbv-keywords .rbv-button { padding: 2px 6px; font-size: var(--rbv-font-label); }
.rbv-new-names {
  max-height: 220px; margin: var(--rbv-space-md) 0 0; padding: var(--rbv-space-sm) var(--rbv-space-md); overflow-y: auto; list-style: none;
  border: 1px solid var(--rbv-hairline); border-radius: var(--rbv-radius-control); font-size: var(--rbv-font-label); color: var(--rbv-ash-muted);
}
.rbv-new-names li { display: flex; gap: var(--rbv-space-sm); padding: 2px 0; content-visibility: auto; contain-intrinsic-height: 18px; }
.rbv-new-names li > :first-child { width: 42%; flex: none; }
.rbv-new-names b { color: var(--rbv-paper-white); font-weight: 400; }
.rbv-collage { display: flex; gap: var(--rbv-space-lg); height: min(560px, calc(100vh - 220px)); }
.rbv-collage-area {
  position: relative; flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center; border-radius: var(--rbv-radius-card);
  background: var(--rbv-ink-black); touch-action: none;
}
.rbv-collage-area canvas { display: block; }
.rbv-collage-area svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.rbv-collage-area rect { fill: none; stroke: var(--rbv-safelight-amber); stroke-width: 2; }
.rbv-collage-area circle { fill: var(--rbv-safelight-amber); stroke: var(--rbv-amber-ink); }
.rbv-collage-controls { width: 230px; flex: none; overflow-y: auto; }
.rbv-collage-controls section { margin-bottom: var(--rbv-space-md); }
.rbv-collage-controls section > :not(h2) { margin-top: var(--rbv-space-sm); }
.rbv-collage-controls .rbv-heading { padding-inline: 0; }
.rbv-collage-controls .rbv-slider { width: 100%; }
.rbv-collage-controls .rbv-button { display: block; }
.rbv-root .rbv-swatch { width: 22px; height: 22px; padding: 0; border: 1px solid var(--rbv-hairline); border-radius: 50%; }
.rbv-root .rbv-swatch[aria-pressed=true] { border: 2px solid var(--rbv-safelight-amber); }
.rbv-swatch::-webkit-color-swatch-wrapper { padding: 0; }
.rbv-swatch::-webkit-color-swatch { border: 0; border-radius: 50%; }
.rbv-progress { width: 120px; flex: none; accent-color: var(--rbv-safelight-amber); }
.rbv-drop {
  position: absolute; z-index: 20; display: flex; align-items: flex-end; justify-content: center; pointer-events: none;
  border: 2px solid var(--rbv-safelight-amber); border-radius: var(--rbv-radius-control);
}
.rbv-drop span {
  margin-bottom: -12px; padding: 2px 8px; border-radius: var(--rbv-radius-chip); background: var(--rbv-safelight-amber); color: var(--rbv-amber-ink);
  font-size: var(--rbv-font-label); white-space: nowrap;
}

.rbv-root.rbv-over { display: contents; }
.rbv-root.rbv-notice {
  position: fixed; bottom: 16px; left: 50%; width: max-content; max-width: 90vw; height: auto; transform: translateX(-50%); z-index: 10;
  display: flex; align-items: center; gap: var(--rbv-space-md); padding: 10px 14px; border: 1px solid var(--rbv-hairline);
  border-radius: var(--rbv-radius-card); background: var(--rbv-graphite-surface);
}
.rbv-root.rbv-failed { display: flex; flex-direction: column; align-items: center; justify-content: center; }
.rbv-report {
  max-height: 55vh; margin: 0 0 var(--rbv-space-lg); padding: var(--rbv-space-md); overflow: auto; border: 1px solid var(--rbv-hairline);
  border-radius: var(--rbv-radius-control); background: var(--rbv-ink-black); font: 12px/1.5 Consolas, monospace;
  white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; -webkit-user-select: text;
}
.rbv-menus { position: absolute; inset: 0; z-index: 10; pointer-events: none; }
.rbv-root.rbv-menus { position: fixed; background: none; }
.rbv-menu {
  position: absolute; width: max-content; min-width: 200px; max-width: 320px; padding: 4px; border: 1px solid var(--rbv-hairline);
  border-radius: var(--rbv-radius-control); background: var(--rbv-graphite-surface); pointer-events: auto;
}
.rbv-menu:focus { outline: none; }
.rbv-menu button { display: block; width: 100%; padding: 5px 10px; text-align: left; border-radius: var(--rbv-radius-chip); }
.rbv-menu button:hover, .rbv-menu button:focus, .rbv-menu button[aria-expanded=true] { background: var(--rbv-graphite-raised); outline: none; }
.rbv-root .rbv-menu button[aria-haspopup] { display: flex; justify-content: space-between; align-items: center; }
.rbv-menu hr { margin: 4px 6px; border: 0; border-top: 1px solid var(--rbv-hairline); }

/* Windows' contrast themes: the theme's colours in the tokens' places. Everything else follows, and a choice still stands out. */
@media (forced-colors: active) {
  .rbv-root {
    forced-color-adjust: none;
    --rbv-ink-black: Canvas; --rbv-graphite-surface: Canvas; --rbv-graphite-raised: Canvas; --rbv-hairline: CanvasText; --rbv-paper-white: CanvasText;
    --rbv-ash-muted: CanvasText; --rbv-safelight-amber: Highlight; --rbv-amber-ink: HighlightText; --rbv-warning-red: CanvasText;
  }
  .rbv-action:hover, .rbv-icon-button:hover:enabled, .rbv-menu button:hover, .rbv-root .rbv-menu button:focus, .rbv-folder:hover { outline: 2px solid Highlight; outline-offset: -2px; }
  .rbv-root button:disabled { opacity: 1; color: GrayText; }
}

@media (pointer: coarse) {
  .rbv-folder { min-height: ${DesignTokens.minTouchTarget}px; }
  .rbv-chevron { width: 32px; height: ${DesignTokens.minTouchTarget}px; justify-content: center; }
  .rbv-icon-button, .rbv-heading .rbv-icon-button { width: ${DesignTokens.minTouchTarget}px; height: ${DesignTokens.minTouchTarget}px; }
  .rbv-segmented button, .rbv-search { height: 36px; }
  .rbv-menu button { padding: 12px; }
  .rbv-divider::before { inset: 0 -12px; }
}
`;

let sheet: CSSStyleSheet | null = null;

/** Gives the page the screens' styles, once. A constructed sheet, because apps' content policies refuse inline ones. */
export function installStyles(): void {
  if (sheet) return;
  sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  document.adoptedStyleSheets.push(sheet);
}
