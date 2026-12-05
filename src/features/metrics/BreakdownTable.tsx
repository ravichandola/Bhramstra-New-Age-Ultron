interface BreakdownTableProps {
  clicks: number;
  inputs: number;
  navigations: number;
  checkpointsCount: number;
}

export function BreakdownTable({
  clicks,
  inputs,
  navigations,
  checkpointsCount,
}: BreakdownTableProps) {
  const rows = [
    { label: 'Clicks', value: clicks },
    { label: 'Inputs', value: inputs },
    { label: 'Navigations', value: navigations },
    { label: 'Checkpoints', value: checkpointsCount },
  ];

  return (
    <section
      aria-labelledby="breakdown-heading"
      className="theme-surface overflow-hidden rounded-[var(--radius-card)] border border-line bg-card"
    >
      <div className="border-b border-line px-4 py-2.5">
        <h2
          id="breakdown-heading"
          className="m-0 text-[11.5px] font-semibold uppercase tracking-wider text-muted"
        >
          Breakdown
        </h2>
      </div>

      <table className="w-full border-collapse text-[13px]">
        <caption className="sr-only">Action counts by interaction type</caption>
        <tbody className="divide-y divide-line">
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row" className="px-4 py-2.5 text-left font-normal text-text">
                {row.label}
              </th>
              <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-text">
                {row.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
