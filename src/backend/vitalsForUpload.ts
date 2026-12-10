import type { CoreVitalName, MetricRating, StepVitalsRecord, VitalSample } from '../features/metrics/webVitalsTypes';
import { redactSensitiveText } from '../regression/redact';

/** One Web Vital sent with a shared test case: the page path, never the query or what was typed. */
export interface SharedVital {
  page: string;
  metric: CoreVitalName;
  value: number;
  rating: MetricRating;
}

/** The most a test case sends; the database refuses more. */
export const MAX_SHARED_VITALS = 200;
const KEYS = ['lcp', 'inp', 'cls', 'fcp', 'ttfb'] as const;
const RATINGS: ReadonlySet<string> = new Set(['good', 'needs-improvement', 'poor']);

function pagePath(record: StepVitalsRecord): string {
  let path = record.pagePathname;
  if (!path) {
    try {
      path = new URL(record.pageUrl).pathname;
    } catch {
      path = '/';
    }
  }
  path = path.split(/[?#]/)[0] || '/';
  return redactSensitiveText(path).slice(0, 300) || '/';
}

/** The Web Vitals measured while recording, as the short list the team metrics use. */
export function vitalsForUpload(records: readonly StepVitalsRecord[] | undefined): SharedVital[] {
  const out: SharedVital[] = [];
  for (const record of records ?? []) {
    const page = pagePath(record);
    for (const key of KEYS) {
      const sample = record[key] as VitalSample | null | undefined;
      if (!sample || !Number.isFinite(sample.value) || sample.value < 0 || !RATINGS.has(sample.rating)) continue;
      out.push({ page, metric: key.toUpperCase() as CoreVitalName, value: sample.value, rating: sample.rating });
      if (out.length >= MAX_SHARED_VITALS) return out;
    }
  }
  return out;
}
