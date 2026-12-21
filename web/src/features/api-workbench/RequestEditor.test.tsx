import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RequestEditor } from './RequestEditor';

describe('Workbench request editor', () => {
  it('resolves variables, counts repeated queries and skips disabled headers', async () => {
    const user = userEvent.setup();
    render(<RequestEditor />);

    await user.click(screen.getByLabelText('Request URL'));
    await user.paste('https://{{host}}/items?tag=original');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Add values for the variables used in this request.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add variable' }));
    await user.type(screen.getByLabelText('Variable 1 name'), 'host');
    await user.type(screen.getByLabelText('Variable 1 value'), 'api.example.test');
    await user.click(screen.getByRole('button', { name: 'Add parameter' }));
    await user.type(screen.getByLabelText('Parameter 1 name'), 'tag');
    await user.type(screen.getByLabelText('Parameter 1 value'), 'another tag');
    await user.click(screen.getByRole('button', { name: 'Add header' }));
    await user.click(screen.getByRole('switch', { name: 'Enable Header 1' }));
    await user.click(screen.getByRole('button', { name: 'Validate request' }));

    const preview = within(screen.getByRole('region', { name: 'Request preview' }));
    expect(preview.getByText('https://api.example.test')).toBeInTheDocument();
    expect(preview.getByText('2')).toBeInTheDocument();
    expect(preview.getByText('0')).toBeInTheDocument();
    expect(preview.queryByText('another tag')).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText('Request URL'));
    expect(preview.queryByText('https://api.example.test')).not.toBeInTheDocument();
  });

  it('validates body compatibility and reports size without echoing the body', async () => {
    const user = userEvent.setup();
    render(<RequestEditor />);
    await user.type(screen.getByLabelText('Request URL'), 'https://api.example.test/items');
    await user.selectOptions(screen.getByLabelText('Body'), 'raw');
    await user.type(screen.getByLabelText('Body text'), 'café');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Choose No body for GET and HEAD requests.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Method'), 'POST');
    await user.clear(screen.getByLabelText('Content type'));
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    expect(screen.getByText('Enter a valid content type for the request body.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Content type'), 'text/plain');
    await user.click(screen.getByRole('button', { name: 'Validate request' }));
    const preview = within(screen.getByRole('region', { name: 'Request preview' }));
    expect(preview.getByText('5 bytes')).toBeInTheDocument();
    expect(preview.queryByText('café')).not.toBeInTheDocument();
  });
});
