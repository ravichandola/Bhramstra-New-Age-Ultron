/** Provider-neutral contract for on-device / cloud text models. Features depend on this, never on a vendor API. */

export type AiAvailability =
  | 'unsupported' // the browser has no such API
  | 'unavailable' // API exists but this device cannot run the model
  | 'downloadable' // supported; the model must be downloaded first
  | 'downloading'
  | 'available';

export interface AiJsonRequest {
  system: string;
  prompt: string;
  /** JSON Schema the model output is constrained to. */
  schema: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface AiProvider {
  availability(): Promise<AiAvailability>;
  /** Downloads the model if needed. Must be called from a user gesture. Progress is 0..1. */
  prepare(onProgress?: (fraction: number) => void): Promise<void>;
  /** Returns the parsed JSON the model produced. Throws if the output is not valid JSON. */
  generateJson(request: AiJsonRequest): Promise<unknown>;
}

export const AI_USABLE: ReadonlySet<string> = new Set(['available', 'downloadable', 'downloading']);
