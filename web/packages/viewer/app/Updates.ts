import type { Update } from '@tauri-apps/plugin-updater';
import type { QuitQuestion } from '../src/host/index.ts';
import { Observable } from '../src/ui/Observable.ts';

/** What the page needs of an update that was found. */
export type FoundUpdate = Pick<Update, 'version' | 'download' | 'install'>;

/** The line about updates; an offer has a button. */
export interface UpdateLine {
  readonly text: string;
  readonly action: string | null;
  /** Something is being fetched or installed: the line can't be closed. */
  readonly isBusy: boolean;
}

/** Newer versions of the app: looked for as it starts and from the Help menu, installed only when asked. */
export class Updates extends Observable {
  line: UpdateLine | null = null;
  private found: FoundUpdate | null = null;
  private isDownloaded = false;
  private isLooking = false;

  constructor(
    private readonly check: () => Promise<FoundUpdate | null>,
    /** What installing now would interrupt. */
    private readonly quitQuestion: () => Promise<QuitQuestion | null>,
  ) {
    super();
  }

  /** [isAsked]: from the menu, so there is always an answer. */
  async look(isAsked: boolean): Promise<void> {
    if (this.isLooking || this.line?.isBusy) return;
    this.isLooking = true;
    if (isAsked) this.say('Looking for updates…');
    try {
      this.found ??= await this.check();
      if (this.found) this.offer(`RawBoy Viewer ${this.found.version} is available.`, 'Update and Restart');
      else if (isAsked) this.say('This is the newest version.');
    } catch {
      if (isAsked) this.say('Couldn’t check for updates. Try again later.');
    } finally {
      this.isLooking = false;
    }
  }

  async install(): Promise<void> {
    const { found } = this;
    if (!found || this.line?.isBusy) return;
    try {
      if (!this.isDownloaded) await this.download(found);
      this.isDownloaded = true;
      // The installer closes the app without asking.
      const question = await this.quitQuestion();
      if (question) return this.offer(question.message, 'Try Again');
      this.say(`Installing ${found.version}…`, true);
      await found.install();
    } catch {
      this.offer('The update couldn’t be installed.', 'Try Again');
    }
  }

  close(): void {
    this.line = null;
    this.changed();
  }

  private async download(found: FoundUpdate): Promise<void> {
    let total = 0;
    let read = 0;
    const show = () => this.say(`Downloading ${found.version}${total > 0 ? `: ${Math.min(100, Math.round((read / total) * 100))}%` : '…'}`, true);
    show();
    await found.download((event) => {
      if (event.event === 'Started') total = event.data.contentLength ?? 0;
      else if (event.event === 'Progress') read += event.data.chunkLength;
      show();
    });
  }

  private say(text: string, isBusy = false): void {
    if (this.line?.text === text && this.line.isBusy === isBusy) return;
    this.line = { text, action: null, isBusy };
    this.changed();
  }

  private offer(text: string, action: string): void {
    this.line = { text, action, isBusy: false };
    this.changed();
  }
}
