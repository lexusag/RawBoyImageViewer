import { invoke } from '@tauri-apps/api/core';
import { HostError, type HostErrorCode } from '../host/HostError.ts';

/** How Rust says that something failed. */
export interface Failure {
  code: HostErrorCode;
  message: string;
}

/** A way to call the commands of one Tauri plugin. */
export const commandsOf = (plugin: string) =>
  async function call<T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>) {
    try {
      return await invoke<T>(`plugin:${plugin}|${command}`, args, headers && { headers });
    } catch (e) {
      throw hostError(e);
    }
  };

/** Tauri's own refusals (a command the window may not use) are plain text. */
export function hostError(error: unknown): HostError {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const { code, message } = error as Failure;
    return new HostError(code, message);
  }
  return new HostError('io', String(error));
}
