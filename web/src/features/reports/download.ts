import type { ReportRepository } from '../../application/ports';
import type { RunReport } from '../../domain/reports';
import { buildRunHtml } from '../../shared-kernel/runReports';

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** The failure screenshots of a run as data addresses, by their path in the run. */
export async function screenshotsOf({ run }: RunReport, reports: ReportRepository): Promise<Record<string, string>> {
  const screenshots: Record<string, string> = {};
  const paths = run.results.flatMap((r) => r.artifacts.flatMap((a) => (a.kind === 'screenshot' && a.remotePath ? [a] : [])));
  await Promise.all(paths.map(async (a) => {
    try {
      const response = await fetch(await reports.fileLink(a.remotePath!));
      if (response.ok) screenshots[a.path] = await asDataUrl(await response.blob());
    } catch {
      // A picture that was removed is named in the report instead.
    }
  }));
  return screenshots;
}

/** One self-contained HTML file with the failure screenshots inside, to keep or send on. */
export async function downloadReport(data: RunReport, reports: ReportRepository): Promise<void> {
  const { run, suiteName } = data;
  const screenshots = await screenshotsOf(data, reports);
  const url = URL.createObjectURL(new Blob([buildRunHtml({ run, suiteName, screenshots })], { type: 'text/html;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `bhramastra-report-${suiteName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date(run.startedAt).toISOString().slice(0, 10)}.html`;
  link.click();
  URL.revokeObjectURL(url);
}
