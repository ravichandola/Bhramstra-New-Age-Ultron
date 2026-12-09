import type { AiAvailability, AiJsonRequest, AiProvider } from './types';

/** Minimal shape of Chrome's built-in Prompt API (Gemini Nano). This file is the only place that touches it. */
interface LanguageModelSession {
  prompt(input: string, options?: { responseConstraint?: object; signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface LanguageModelCreateOptions {
  initialPrompts?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  expectedInputs?: Array<{ type: 'text'; languages: string[] }>;
  expectedOutputs?: Array<{ type: 'text'; languages: string[] }>;
  signal?: AbortSignal;
  monitor?: (monitor: EventTarget) => void;
}
interface LanguageModelStatic {
  availability(options?: Pick<LanguageModelCreateOptions, 'expectedInputs' | 'expectedOutputs'>): Promise<string>;
  create(options?: LanguageModelCreateOptions): Promise<LanguageModelSession>;
}

const LANGUAGES = ['en'];
const IO = {
  expectedInputs: [{ type: 'text' as const, languages: LANGUAGES }],
  expectedOutputs: [{ type: 'text' as const, languages: LANGUAGES }],
};

function languageModel(): LanguageModelStatic | undefined {
  return (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
}

function toAvailability(raw: string): AiAvailability {
  return raw === 'available' || raw === 'downloadable' || raw === 'downloading' ? raw : 'unavailable';
}

/** The small model sometimes wraps its answer in ```json fences or adds a sentence around it. Take the object out. */
export function parseModelJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    throw new SyntaxError('The on-device model did not return JSON.');
  }
}

export const chromePromptProvider: AiProvider = {
  async availability() {
    const api = languageModel();
    if (!api) return 'unsupported';
    try {
      return toAvailability(await api.availability(IO));
    } catch {
      return 'unavailable';
    }
  },

  async prepare(onProgress) {
    const api = languageModel();
    if (!api) throw new Error('On-device AI is not supported in this browser.');
    const session = await api.create({
      ...IO,
      monitor(monitor) {
        monitor.addEventListener('downloadprogress', (event) => {
          onProgress?.(Number((event as Event & { loaded?: number }).loaded ?? 0));
        });
      },
    });
    session.destroy();
  },

  async generateJson({ system, prompt, schema, signal }: AiJsonRequest) {
    const api = languageModel();
    if (!api) throw new Error('On-device AI is not supported in this browser.');
    // A fresh session per call keeps requests independent and the small context window from filling up.
    const session = await api.create({ ...IO, initialPrompts: [{ role: 'system', content: system }], signal });
    try {
      const text = await session.prompt(prompt, { responseConstraint: schema, signal });
      return parseModelJson(text);
    } finally {
      session.destroy();
    }
  },
};
