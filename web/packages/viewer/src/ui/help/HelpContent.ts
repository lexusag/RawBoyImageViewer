/** A line of Help: the keys or gestures, and what they do. */
export interface HelpItem {
  readonly keys: string;
  readonly text: string;
}

export interface HelpSection {
  readonly title: string;
  readonly items: readonly HelpItem[];
}

/** What is only there with some hosts. */
export interface HelpAbilities {
  readonly canDevelop: boolean;
  readonly canSendToRawBoy: boolean;
  readonly canFillScreen: boolean;
}

const item = (keys: string, text: string): HelpItem => ({ keys, text });

/** Every key and gesture, by place: the Mac's `HelpContent`. Keep it in step with the controls (`HelpContent.test.ts` compares the keys). */
export function helpSections({ canDevelop, canSendToRawBoy, canFillScreen }: HelpAbilities): HelpSection[] {
  const only = (isThere: boolean, ...items: HelpItem[]) => (isThere ? items : []);
  const editing = canSendToRawBoy ? 'Edit in RawBoy Pro' : 'Open with another program';
  return [
    {
      title: 'Browser',
      items: [
        item('Click · Ctrl+click · Shift+click', 'Select one, add one, select a range'),
        item('Drag on empty space', 'Select what the rectangle touches (Shift adds, Ctrl toggles)'),
        item('Arrows', 'Move'),
        item('Double-click · Enter · Space', 'Open the viewer (or a folder tile)'),
        item('Ctrl+A · Esc', 'Select all · clear'),
        item('Ctrl+C · Ctrl+V', 'Copy the selection · paste files here (File Explorer’s too)'),
        item('Ctrl+F', 'Search names'),
        item('Ctrl+O', 'Open a folder'),
        item('Ctrl+↑ · Backspace', 'Up a folder'),
        item('Ctrl+Shift+N', 'New folder'),
        item('S', 'Slideshow from the selection'),
        item('E', editing),
        item('Drag photos', 'Out to File Explorer or another program, or onto a folder'),
        item('Drop files', 'Copies them into the open folder, or the folder they are dropped on'),
        item('Right-click · Shift+F10', 'Everything for the photo or the selection'),
      ],
    },
    {
      title: 'Rating (browser and viewer)',
      items: [
        item('1 – 5 · 0', 'Stars (the same number again clears them) · no stars'),
        item('P · X · U', 'Pick · Reject (the same key again unflags) · Unflag'),
        item('Ctrl+Z', 'Undo the last rating, turn, rename, new folder or move'),
        item('[ · ]', 'Rotate left · right (kept in the sidecar; the file isn’t changed)'),
        item('Del · Ctrl+Backspace', 'Ask, then move to the Recycle Bin: photos with JPEG and sidecars, and folders'),
        item('F2', 'Rename the selection with one template, or a folder (browser only)'),
        item('Ctrl+Shift+E', 'Export'),
        item('Ctrl+Shift+K', 'Collage of 2 to 12 selected photos (browser only)'),
      ],
    },
    {
      title: 'Viewer',
      items: [
        item('→ ↓ Space PgDn · ← ↑ Backspace PgUp', 'Next · previous photo'),
        item('Home · End', 'First · last photo'),
        item('Bottom of the photo', 'Left half previous, right half next; hold to keep going'),
        item('Wheel · two-finger swipe', 'Previous or next while the photo fits'),
        item('Z', 'Fit or 1:1 at the pointer'),
        item('+ · −', 'Zoom in · out around the centre'),
        item('Press and hold', '1:1 while held; drag to look around'),
        item('Pinch · wheel (zoomed in)', 'Zoom; drag to pan'),
        item('Double-click', 'Back to the browser'),
        item('Ctrl+C · Ctrl+Alt+C', 'Copy the picture · copy the file'),
        item('C', 'Crop (kept in the sidecar the way RawBoy keeps it). [ and ] turn it with the photo, Enter applies, Esc cancels'),
        ...only(canDevelop, item('R', 'Raws developed by RawBoy instead of the camera’s JPEG')),
        item('J', 'Show clipped highlights red, crushed shadows blue'),
        item('S', 'Slideshow (move the pointer for its interval and order; S or Esc stops)'),
        ...only(canFillScreen, item('F · F11', 'Fill the screen, or show in the window')),
        item('E', editing),
        item('Esc · G · Enter', 'Close the panels, then back to the browser'),
      ],
    },
    {
      title: 'Edges of the viewer',
      items: [
        item('Left edge · M', 'Actions'),
        item('Right edge · I', 'Details: histogram, camera and exposure, file, every tag'),
        item('Top edge · B', 'The folder’s filmstrip (the wheel scrolls it)'),
        item('Pin', 'Keep a panel showing; the photo fits beside it'),
        item('Tab', 'Hide every panel, pinned ones too'),
      ],
    },
    {
      title: 'Compare',
      items: [
        item('Click', 'Choose a photo; with two, the next one takes the other place'),
        item('← →', 'Two photos: step the other one through the folder; more: move the choice'),
        item('Zoom · pan · hold', 'All photos together'),
        item('Esc · G · Enter', 'Back to the browser on the chosen photo'),
      ],
    },
    { title: 'Everywhere', items: [item('F1 · ? · Ctrl+/', 'This help')] },
  ];
}
