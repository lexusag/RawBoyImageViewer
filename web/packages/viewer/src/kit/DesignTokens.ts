/**
 * RawBoy's design tokens ("The Darkroom Bench", RawBoy's DESIGN.md), as plain values. The Mac Viewer's
 * `DesignTokens.swift` has the same ones (a test compares them); `tools/check-design-tokens.sh` compares both with a
 * RawBoy checkout.
 */
export const DesignTokens = {
  colour: {
    /** Window and photo background. The photo area stays neutral: nothing tinted touches it. */
    inkBlack: '#121212',
    /** Edge panels, sidebar. */
    graphiteSurface: '#1c1c1e',
    /** Buttons, hovered rows, thumbnail cells. */
    graphiteRaised: '#26262a',
    /** Borders and row dividers. */
    hairline: '#333338',
    /** Text. */
    paperWhite: '#ececec',
    /** Labels and hints. */
    ashMuted: '#9a9aa2',
    /** The one accent: the current choice, the primary action, focus, the pick flag. */
    safelightAmber: '#e8a33d',
    /** Text on amber. */
    amberInk: '#1a1206',
    /** Errors, the reject flag. */
    warningRed: '#ff6b6b',
  },

  /** Corner radii in CSS pixels. */
  radius: { chip: 6, segment: 7, control: 8, card: 12 },

  /** Spacing in CSS pixels. */
  spacing: { xs: 4, sm: 8, md: 16, lg: 20, xl: 24 },

  /** Font sizes in CSS pixels (the system font). */
  fontSize: { display: 26, title: 18, body: 14, label: 12 },

  /** The smallest touch target, in CSS pixels, when the last input was touch. */
  minTouchTarget: 44,
} as const;
