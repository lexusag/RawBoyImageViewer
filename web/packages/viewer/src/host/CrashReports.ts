/** What is known when the app or its page stopped by itself. It stays on the computer until the user hands it on. */
export interface CrashReports {
  /** Remembers a step for the next report: "Developing IMG_1.CR3". */
  note(step: string): void;
  /** Writes down something that failed and that nothing caught. */
  error(what: string, detail: string): void;
  /** What stopped last, in one line, unless [markSeen] was called since. */
  unseen(): Promise<string | null>;
  markSeen(): Promise<void>;
  /** The whole report, and the file it is in. */
  report(): Promise<{ path: string; text: string }>;
}
