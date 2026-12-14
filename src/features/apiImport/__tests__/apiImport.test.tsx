import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../../storage/db';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { ReviewTab } from '../../review/ReviewTab';

const fixtures = join(process.cwd(), 'src/apiImport/__tests__/fixtures');
/** jsdom's File has no `text()`, which every browser has. */
const fileOf = (content: string, name: string) => Object.assign(new File([content], name), { text: async () => content });
const file = (name: string) => fileOf(readFileSync(join(fixtures, name), 'utf8'), name);

const network = vi.fn(() => Promise.reject(new Error('no network during import')));

beforeEach(async () => {
  vi.stubGlobal('fetch', network);
  vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(network as never);
  await db.testCases.clear();
  useTestCaseStore.getState().reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function importAndSave(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByTestId('api-import-open'));
  await user.upload(screen.getByTestId('api-file'), file(name));
  await user.click(await screen.findByLabelText('Select all operations'));
  await user.click(screen.getByTestId('api-generate'));
  await user.click(screen.getByTestId('api-save'));
  await screen.findByTestId('api-saved');
  return user;
}

describe('import from the Review tab', () => {
  it.each(['payments.openapi.yaml', 'shop.postman.json'])('saves drafts from %s once, without any request', async (name) => {
    render(<ReviewTab />);
    const user = await importAndSave(name);
    const saved = await db.testCases.count();
    expect(saved).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Open Review' }));
    expect(screen.getByTestId('tc-section')).toBeTruthy();

    // An edit made in Review survives importing the same file again.
    const first = (await db.testCases.toArray())[0]!;
    await useTestCaseStore.getState().updateMeta(first.id, { title: 'Edited by me' });
    await importAndSave(name);
    expect(screen.getByTestId('api-saved').textContent).toContain('0 drafts saved');
    expect(await db.testCases.count()).toBe(saved);
    expect((await db.testCases.get(first.id))!.title).toBe('Edited by me');
    expect(network).not.toHaveBeenCalled();
  }, 60_000);

  it('accepts a file dropped onto the picker', async () => {
    render(<ReviewTab />);
    await userEvent.setup().click(screen.getByTestId('api-import-open'));
    fireEvent.drop(screen.getByTestId('api-drop'), { dataTransfer: { types: ['Files'], files: [file('shop.postman.json')] } });
    expect((await screen.findByTestId('api-summary')).textContent).toContain('Shop');
  });

  it('shows what is wrong with a broken file', async () => {
    render(<ReviewTab />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('api-import-open'));
    await user.upload(screen.getByTestId('api-file'), fileOf('openapi: [', 'broken.yaml'));
    await waitFor(() => expect(screen.getByTestId('api-error').textContent).toContain('not valid YAML'));
  });
});
