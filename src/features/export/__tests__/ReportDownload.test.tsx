import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReportDownload } from '../ReportDownload';

const formats = [
  { extension: 'md', label: 'Markdown (.md)', mimeType: 'text/markdown', serialize: () => '# one' },
  { extension: 'json', label: 'JSON (.json)', mimeType: 'application/json', serialize: () => '{}' },
] as const;

describe('ReportDownload test ids', () => {
  it('keeps the export ids by default', () => {
    render(<ReportDownload filenameBase="a" formats={[...formats]} />);
    expect(screen.getByTestId('export-download-btn')).toBeInTheDocument();
    expect(screen.getByTestId('export-format')).toBeInTheDocument();
    expect(screen.getByTestId('export-preview')).toHaveTextContent('# one');
  });

  it('gives a second download on the same screen ids of its own', () => {
    render(
      <>
        <ReportDownload filenameBase="a" formats={[...formats]} />
        <ReportDownload filenameBase="b" formats={[formats[0]]} testIdPrefix="bug-export" />
      </>
    );
    expect(screen.getAllByTestId('export-download-btn')).toHaveLength(1);
    expect(screen.getAllByTestId('export-preview')).toHaveLength(1);
    expect(screen.getByTestId('bug-export-download-btn')).toBeInTheDocument();
    expect(screen.getByTestId('bug-export-preview')).toBeInTheDocument();
  });
});
