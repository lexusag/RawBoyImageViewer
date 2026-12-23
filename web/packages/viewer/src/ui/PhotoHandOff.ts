import type { AutoImport } from '../kit/index.ts';

/** Where photos go to be edited or developed in a batch: RawBoy Desktop. */
export interface PhotoHandOff {
  /** Whether it is there; what needs it is only offered then. */
  readonly isAvailable: boolean;
  /** Opens the photo at [path] in RawBoy Pro. */
  openInEditor(path: string): Promise<void>;
  /** Adds photos and folders to RawBoy Auto's batch. */
  sendToAuto(paths: readonly string[], as: AutoImport): Promise<void>;
  /** Adds raws, and the raws in folders, to RawBoy Packer's list. Without it, that isn't offered. */
  sendToPacker?(paths: readonly string[]): Promise<void>;
}
