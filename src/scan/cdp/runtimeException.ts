import type { FaultException } from '../checks/faultEvaluator';
import { sanitizeRuntimeErrorClass, sanitizeSourceLocation } from '../redact';

/** The parts of a CDP `Runtime.exceptionThrown` event that are used. */
export interface RuntimeExceptionParams {
  exceptionDetails?: {
    url?: string;
    lineNumber?: number;
    columnNumber?: number;
    exception?: { className?: string; description?: string };
    stackTrace?: { callFrames?: Array<{ url?: string; lineNumber?: number; columnNumber?: number }> };
  };
}

/**
 * Same identity the companion uses (class plus redacted `at /path:line:col`), from a CDP exception
 * event, so exceptions from the two runtimes read alike and baseline and faulted visits compare.
 */
export function describeCdpException(
  params: RuntimeExceptionParams,
  pageOrigin: string | undefined
): FaultException & { key: string } {
  const details = params.exceptionDetails;
  const rawClass = details?.exception?.className ?? /^(\w+):/.exec(details?.exception?.description ?? '')?.[1] ?? '';
  const errorClass = sanitizeRuntimeErrorClass(rawClass);
  const frame = details?.stackTrace?.callFrames?.[0];
  const url = frame?.url || details?.url;
  const line = frame?.lineNumber ?? details?.lineNumber;
  const column = frame?.columnNumber ?? details?.columnNumber;
  // CDP positions are zero-based; the report's are one-based.
  const where =
    url && typeof line === 'number' && typeof column === 'number'
      ? sanitizeSourceLocation({ url, line: line + 1, column: column + 1 }, pageOrigin)
      : undefined;
  return { errorClass, where, key: `${errorClass}|${where ?? ''}` };
}
