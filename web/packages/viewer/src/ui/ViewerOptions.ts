/** How one `AppModel` behaves in its host. The defaults are the standalone Viewer's; read each time something opens. */
export interface ViewerOptions {
  /** The viewer and Compare show inside the host's window; off, they fill the screen. */
  viewerInHostWindow: boolean;
  /** Screen-filling windows open on the display the host's window is on, not the main one. */
  opensOnHostScreen: boolean;
}

export const defaultOptions: ViewerOptions = { viewerInHostWindow: false, opensOnHostScreen: true };
