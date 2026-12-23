import type { ShellHost } from '../../host/index.ts';
import { Exporter, type ExportItem, type ExportOptions, type ImagingHosts } from '../../imaging/index.ts';
import { SelectionSummary } from '../../kit/index.ts';
import { Observable } from '../Observable.ts';
import { commonFolder } from '../paths.ts';
import { exportItems, type ExportDestination, type ExportRequest } from './ExportPlan.ts';

const { counted } = SelectionSummary;
/** Names of photos that failed, before "…". */
const MOST_NAMES = 3;

/** One export, a photo after the other, while the browser goes on. */
export class ExportJob extends Observable {
  state: 'searching' | 'running' | 'done' = 'searching';
  total = 0;
  /** The files written, in order. */
  readonly saved: string[] = [];
  /** The names of the photos that couldn't be exported. */
  readonly failed: string[] = [];
  /** Photos in folders that are only in the cloud, and left out. */
  onlineOnly = 0;
  private isStopped = false;

  constructor(private readonly hosts: ImagingHosts & { shell?: ShellHost }) {
    super();
  }

  get isRunning(): boolean {
    return this.state !== 'done';
  }

  /** Stops after the photo that is being written. */
  stop(): void {
    this.isStopped = true;
    this.changed();
  }

  async run(request: ExportRequest, options: ExportOptions, to: ExportDestination): Promise<void> {
    const { files } = this.hosts;
    const { items, onlineOnly } = await exportItems(files, request, to, () => !this.isStopped);
    this.onlineOnly = onlineOnly;
    this.total = items.length;
    this.state = 'running';
    this.changed();
    for (const [i, item] of items.entries()) {
      if (this.isStopped) break;
      this.progress(i / items.length);
      await this.export(item, options);
      this.changed();
    }
    this.state = 'done';
    this.progress(null);
    this.changed();
  }

  private async export(item: ExportItem, options: ExportOptions): Promise<void> {
    try {
      this.saved.push(await Exporter.export(this.hosts, item, options));
    } catch {
      this.failed.push(this.hosts.files.paths.name(item.path));
    }
  }

  private progress(fraction: number | null): void {
    const { shell } = this.hosts;
    if (shell?.can.progress) void shell.setProgress(fraction).catch(() => {});
  }

  private get folders(): string[] {
    const { paths } = this.hosts.files;
    return [...new Set(this.saved.map((path) => paths.parent(path)!))];
  }

  /** What to say about it now. */
  get text(): string {
    const { state, saved, failed, total, onlineOnly } = this;
    if (state === 'searching') return 'Looking for photos…';
    const done = saved.length + failed.length;
    if (state === 'running') return this.isStopped ? 'Stopping…' : `Exporting ${done + 1} of ${total}…`;
    const cloud = onlineOnly === 0 ? '' : `; ${counted(onlineOnly, 'photo')} only in the cloud left out`;
    if (total === 0) return `No photos to export${cloud}`;
    const { folders } = this;
    const { name } = this.hosts.files.paths;
    const where = folders.length === 0 ? '' : ` to ${folders.length === 1 ? name(folders[0]) : counted(folders.length, 'folder')}`;
    const names = failed.slice(0, MOST_NAMES).join(', ') + (failed.length > MOST_NAMES ? '…' : '');
    const refused = failed.length === 0 ? '' : `; couldn’t export ${names}`;
    if (this.isStopped && done < total) return `Export stopped: ${counted(saved.length, 'photo')} saved${where}${refused}${cloud}`;
    return `Exported ${counted(saved.length, 'photo')}${where}${refused}${cloud}`;
  }

  /** What File Explorer shows afterwards: the file, or the folder that has all of them; null when nothing was written. */
  get place(): string | null {
    return this.folders.length === 1 ? this.saved[0] : commonFolder(this.folders, this.hosts.files.paths);
  }
}
