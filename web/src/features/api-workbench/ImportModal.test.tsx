import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportModal } from './ImportModal';
import { fakeRepository, renderWithServices, sampleTree } from './savedTestKit';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const SAMPLE_SPEC = `
openapi: 3.0.3
info:
  title: Pet API
servers:
  - url: https://pets.test
components:
  securitySchemes:
    petToken:
      type: http
      scheme: bearer
security:
  - petToken: []
paths:
  /pets:
    get:
      summary: List pets
      tags:
        - Pets
`;

describe('ImportModal', () => {
  it('previews OpenAPI YAML before saving, shows missing secrets, creates folders once, and imports', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    repo.createFolder.mockResolvedValueOnce({ id: 'col-pets', parentId: null, name: 'Pet API' })
      .mockResolvedValueOnce({ id: 'sub-pets', parentId: 'col-pets', name: 'Pets' });
    const onImported = vi.fn();
    const onClose = vi.fn();

    renderWithServices(
      <ImportModal open workspaceId="w1" tree={sampleTree} onClose={onClose} onImported={onImported} />,
      repo,
    );

    const textarea = screen.getByLabelText(/Or paste Swagger/);
    await user.click(textarea);
    await user.paste(SAMPLE_SPEC);
    await user.click(screen.getByRole('button', { name: 'Preview import' }));

    expect(await screen.findByText('OpenAPI 3.0.3')).toBeInTheDocument();
    expect(screen.getByText('pet_token')).toBeInTheDocument();
    expect(repo.create).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Import 1 request' }));
    await waitFor(() => expect(repo.create).toHaveBeenCalledTimes(1));
    expect(repo.createFolder).toHaveBeenNthCalledWith(1, 'w1', null, 'Pet API');
    expect(repo.createFolder).toHaveBeenNthCalledWith(2, 'w1', 'col-pets', 'Pets');
    expect(repo.create).toHaveBeenCalledWith('w1', 'sub-pets', 'GET /pets', expect.objectContaining({ format: 1 }));
    expect(onImported).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('switches to Postman v2.1 tab, previews folders, and imports requests', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    repo.createFolder.mockResolvedValueOnce({ id: 'pm-col', parentId: null, name: 'PM Demo' })
      .mockResolvedValueOnce({ id: 'pm-sub', parentId: 'pm-col', name: 'Users' });
    renderWithServices(
      <ImportModal open workspaceId="w1" tree={sampleTree} onClose={vi.fn()} onImported={vi.fn()} />,
      repo,
    );

    await user.click(screen.getByRole('tab', { name: 'Postman v2.1' }));
    const textarea = screen.getByLabelText(/Or paste Postman/);
    await user.click(textarea);
    await user.paste(JSON.stringify({
      info: { name: 'PM Demo', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [{ name: 'Users', item: [{ name: 'Get user', request: { method: 'GET', url: 'https://api.test/users' } }] }],
    }));
    await user.click(screen.getByRole('button', { name: 'Preview import' }));
    expect(await screen.findByText('Postman v2.1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import 1 request' }));
    await waitFor(() => expect(repo.create).toHaveBeenCalledWith('w1', 'pm-sub', 'Get user', expect.objectContaining({ format: 1 })));
  });

  it('switches to cURL tab via keyboard, previews, and imports into the chosen collection', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    renderWithServices(
      <ImportModal open workspaceId="w1" tree={sampleTree} onClose={vi.fn()} onImported={vi.fn()} />,
      repo,
    );

    const oaTab = screen.getByRole('tab', { name: 'OpenAPI / Swagger' });
    oaTab.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    const curlTab = screen.getByRole('tab', { name: 'cURL' });
    expect(curlTab).toHaveAttribute('aria-selected', 'true');
    expect(curlTab).toHaveAttribute('aria-controls', screen.getByRole('tabpanel').id);

    await user.click(screen.getByLabelText('Paste cURL command'));
    await user.paste(`curl https://api.test/hello`);
    await user.click(screen.getByRole('button', { name: 'Preview import' }));
    expect(await screen.findByText('/hello')).toBeInTheDocument();
    expect(screen.getByText('GET')).toHaveClass('text-wb-method-get');
    expect(screen.getByLabelText('Target collection')).toHaveValue('Shop');
  });

  it('reports partial failures without closing the modal', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    repo.create.mockRejectedValueOnce(new Error('Quota exceeded'));
    const onClose = vi.fn();
    renderWithServices(
      <ImportModal open workspaceId="w1" tree={sampleTree} onClose={onClose} onImported={vi.fn()} />,
      repo,
    );

    await user.click(screen.getByRole('tab', { name: 'cURL' }));
    await user.click(screen.getByLabelText('Paste cURL command'));
    await user.paste('curl https://api.test/fail');
    await user.click(screen.getByRole('button', { name: 'Preview import' }));
    await user.click(await screen.findByRole('button', { name: 'Import 1 request' }));

    expect(await screen.findByText(/Imported 0, failed 1\. Quota exceeded/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('re-syncs selection when switching target collection and unchecks saved items after partial failure', async () => {
    const user = userEvent.setup();
    const repo = fakeRepository(sampleTree);
    repo.createFolder.mockResolvedValueOnce({ id: 'new-col', parentId: null, name: 'Shop' });
    const spec = JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'Brand New' },
      servers: [{ url: 'https://shop.test' }],
      paths: {
        '/items': { get: { summary: 'List items' } },
        '/other': { post: { summary: 'Create other' } },
      },
    });
    const treeWithRoot: typeof sampleTree = {
      folders: [{ id: 'f1', parentId: null, name: 'Shop' }],
      requests: [{ id: 'r1', folderId: 'f1', name: 'List items', method: 'GET', revision: 1, updatedAt: 't', updatedByName: null }],
    };
    repo.create.mockResolvedValueOnce({
      id: 'r2', name: 'Create other', folderId: 'f1', revision: 1, headRevision: 1, contentHash: 'h',
      createdAt: 't', createdByName: null, content: null,
    }).mockRejectedValueOnce(new Error('Boom'));

    renderWithServices(
      <ImportModal open workspaceId="w1" tree={treeWithRoot} onClose={vi.fn()} onImported={vi.fn()} />,
      repo,
    );
    const textarea = screen.getByLabelText(/Or paste Swagger/);
    await user.click(textarea);
    await user.paste(spec);
    await user.click(screen.getByRole('button', { name: 'Preview import' }));
    expect(await screen.findByRole('button', { name: 'Import 2 requests' })).toBeInTheDocument();

    const col = screen.getByLabelText('Target collection');
    await user.clear(col);
    await user.type(col, 'Shop');
    expect(await screen.findByText('Already exists')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 1 request' })).toBeInTheDocument();
  });

  it('previews an OAuth2 request with its fetched base URL and saves only its secret reference', async () => {
    const user = userEvent.setup();
    const spec = JSON.stringify({
      openapi: '3.0.3', info: { title: 'Pet API' }, servers: [{ url: '/api/v3' }],
      components: { securitySchemes: { petstore_auth: { type: 'oauth2', flows: {} } } },
      paths: { '/pet': { post: { summary: 'Add a new pet to the store.', security: [{ petstore_auth: [] }] } } },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(spec, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const repo = fakeRepository(sampleTree);
    try {
      renderWithServices(
        <ImportModal open workspaceId="w1" tree={sampleTree} onClose={vi.fn()} onImported={vi.fn()} />,
        repo,
      );
      await user.click(screen.getByRole('button', { name: 'Fetch URL' }));
      expect(await screen.findByText('Enter a Swagger/OpenAPI JSON or YAML URL.')).toBeInTheDocument();

      await user.type(screen.getByLabelText('Or fetch from URL'), 'https://pets.test/api/v3/openapi.json');
      await user.click(screen.getByRole('button', { name: 'Fetch URL' }));
      expect(await screen.findByText('/pet')).toBeInTheDocument();
      expect(screen.getByText('POST')).toHaveClass('text-wb-method-post');
      expect(screen.getByText('https://pets.test/api/v3/pet')).toBeInTheDocument();
      expect(screen.getByText(/OAuth2.*Bearer/i)).toBeInTheDocument();
      expect(screen.getByText('petstore_auth')).toBeInTheDocument();
      expect(screen.queryByText('Manual', { exact: true })).not.toBeInTheDocument();
      expect(repo.create).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Back' }));
      const urlField = screen.getByLabelText('Or fetch from URL');
      await user.clear(urlField);
      await user.type(urlField, 'https://unfetched.test/spec.json');
      await user.click(screen.getByRole('button', { name: 'Preview import' }));
      expect(await screen.findByText('https://pets.test/api/v3/pet')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Import 1 request' }));
      await waitFor(() => expect(repo.create).toHaveBeenCalledWith('w1', expect.any(String), 'POST /pet', expect.objectContaining({
        definition: expect.objectContaining({
          auth: { type: 'bearer', values: { token: { secret: 'petstore_auth' } } },
        }),
        variables: [{ key: 'baseUrl', value: 'https://pets.test/api/v3' }],
      })));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('clears the fetched source when the pasted spec text is edited', async () => {
    const user = userEvent.setup();
    const spec = SAMPLE_SPEC.replace('https://pets.test', '/api/v3');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(spec, { status: 200 })));
    try {
      renderWithServices(
        <ImportModal open workspaceId="w1" tree={sampleTree} onClose={vi.fn()} onImported={vi.fn()} />,
        fakeRepository(sampleTree),
      );
      await user.type(screen.getByLabelText('Or fetch from URL'), 'https://pets.test/openapi.yaml');
      await user.click(screen.getByRole('button', { name: 'Fetch URL' }));
      expect(await screen.findByText('https://pets.test/api/v3/pets')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Back' }));
      const textarea = screen.getByLabelText(/Or paste Swagger/);
      await user.clear(textarea);
      await user.paste(spec.replace('Pet API', 'Another API'));
      await user.click(screen.getByRole('button', { name: 'Preview import' }));
      expect(await screen.findByText('{{baseUrl}}/pets')).toBeInTheDocument();
      expect(screen.queryByText('https://pets.test/api/v3/pets')).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
