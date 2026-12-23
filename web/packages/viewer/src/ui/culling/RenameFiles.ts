import type { FileHost } from '../../host/index.ts';

/** One file's old and new name in its folder. */
export interface NewName {
  readonly old: string;
  readonly new: string;
}

let batches = 0;

/**
 * Gives files in [folder] their new names, all of them or none, and never over another file. They go by way of names nobody
 * has, so that two can swap theirs.
 */
export async function renameFiles(host: FileHost, folder: string, names: readonly NewName[]): Promise<void> {
  const { join } = host.paths;
  const batch = `${Date.now().toString(36)}-${batches++}`;
  const steps = names.filter((n) => n.old !== n.new).map((n, i) => ({
    old: join(folder, n.old), between: join(folder, `.rawboy-rename-${batch}-${i}`), new: join(folder, n.new),
  }));
  const done: [from: string, to: string][] = [];
  const move = async (from: string, to: string) => {
    await host.move(from, to);
    done.push([from, to]);
  };
  try {
    for (const step of steps) await move(step.old, step.between);
    for (const step of steps) await move(step.between, step.new);
  } catch (e) {
    for (const [from, to] of done.reverse()) await host.move(to, from).catch(() => {});
    throw e;
  }
}
