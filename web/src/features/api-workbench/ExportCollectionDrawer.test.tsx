import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ExportCollectionDrawer, exportFileName } from './ExportCollectionDrawer';

describe('ExportCollectionDrawer', () => {
  it('slugifies filenames and exports Postman v2.1 JSON when confirmed', async () => {
    expect(exportFileName('Shop / Orders API', 'postman_v2_1')).toBe('shop-orders-api.postman_collection.json');
    const user = userEvent.setup();
    const onExport = vi.fn();
    render(
      <ExportCollectionDrawer
        folderName="Shop"
        requestCount={2}
        busy={false}
        onExport={onExport}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/Includes 2 requests/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export JSON' }));
    expect(onExport).toHaveBeenCalledWith('postman_v2_1');
  });

  it('disables Export JSON for an empty folder', () => {
    render(
      <ExportCollectionDrawer
        folderName="Empty"
        requestCount={0}
        busy={false}
        onExport={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeDisabled();
  });
});
