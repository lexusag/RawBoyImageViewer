/**
 * Why a host refused or failed:
 * - `notFound`: the file or folder (or the folder it should go into) isn't there.
 * - `exists`: the name is taken, and nothing is overwritten unasked.
 * - `wrongKind`: a file where a folder is needed, or the other way round.
 * - `denied`: no permission, or a place that can only be read.
 * - `busy`: another program has the file open.
 * - `noRecycleBin`: deleting there would be permanent (network drives).
 * - `unsupported`: this host can't do it at all; see `can`.
 * - `invalid`: the arguments make no sense (a relative path, a negative range, a folder copied into itself).
 * - `io`: anything else.
 */
export type HostErrorCode =
  | 'notFound' | 'exists' | 'wrongKind' | 'denied' | 'busy' | 'noRecycleBin' | 'unsupported' | 'invalid' | 'io';

/** What every host method rejects with, so callers decide by [code] whichever host they run on. */
export class HostError extends Error {
  readonly code: HostErrorCode;

  constructor(code: HostErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'HostError';
    this.code = code;
  }
}
