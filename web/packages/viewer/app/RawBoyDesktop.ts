import { invoke } from '@tauri-apps/api/core';
import { hostError } from '../src/host-tauri/commands.ts';
import type { AutoImport } from '../src/kit/index.ts';
import type { PhotoHandOff } from '../src/ui/index.ts';

const call = <T>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args).catch((e: unknown) => { throw hostError(e); });

/** RawBoy Desktop on this computer, by `windows/app/src/hand_off.rs`. */
export class RawBoyDesktop implements PhotoHandOff {
  isAvailable = false;

  /** Looks whether it is installed. */
  async look(): Promise<void> {
    this.isAvailable = await call<boolean>('has_rawboy').catch(() => false);
  }

  openInEditor(path: string): Promise<void> {
    return call('open_in_rawboy', { path });
  }

  sendToAuto(paths: readonly string[], as: AutoImport): Promise<void> {
    return call('send_to_auto', { paths, how: as });
  }
}
