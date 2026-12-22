import { Button, Card, Field, Input, Note, Select, Textarea } from '@bhramastra/ui';
import type { MockServerConfig } from '@bhramastra/api-contracts';
import { generateMockServerFromOpenApiRaw, generateMockServerFromSnapshot, toMockSlug } from '@bhramastra/api-core';
import { FileCode2, X } from 'lucide-react';
import { useState } from 'react';
import { parse as parseYaml } from 'yaml';
import type { SpecSummary } from '../../domain/specHub';
import { useServices } from '../../application/services';

interface MockFromSpecModalProps {
  workspaceId: string;
  specs: SpecSummary[];
  onClose: () => void;
  onGenerated: (server: MockServerConfig) => void;
}

const SAMPLE_SWAGGER = `openapi: 3.0.3
info:
  title: Payment API
  version: 1.0.0
paths:
  /payments:
    post:
      summary: Create payment
      responses:
        '200':
          description: Payment succeeded
          content:
            application/json:
              schema:
                type: object
                properties:
                  paymentId:
                    type: string
                    example: PAY123
                  status:
                    type: string
                    enum: [SUCCESS, PENDING, FAILED]
                  amount:
                    type: number
                    example: 500
        '402':
          description: Payment declined
`;

export function MockFromSpecModal({ workspaceId, specs, onClose, onGenerated }: MockFromSpecModalProps) {
  const { specHub } = useServices();
  const [sourceMode, setSourceMode] = useState<'paste' | 'spechub'>(specs.length > 0 ? 'spechub' : 'paste');
  const [selectedSpecId, setSelectedSpecId] = useState(specs[0]?.id ?? '');
  const [rawSpec, setRawSpec] = useState(SAMPLE_SWAGGER);
  const [name, setName] = useState('');
  const [useDynamicTokens, setUseDynamicTokens] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    setError(null);
    setBusy(true);
    try {
      if (sourceMode === 'spechub' && specHub && selectedSpecId) {
        const doc = await specHub.get(workspaceId, selectedSpecId);
        if (!doc || doc.revisions.length === 0) {
          setError('Selected specification could not be loaded.');
          return;
        }
        const latest = doc.revisions[doc.revisions.length - 1]!;
        const mockName = name.trim() || `${doc.title} Mock`;
        const server = generateMockServerFromSnapshot(latest.snapshot, {
          workspaceId,
          name: mockName,
          slug: toMockSlug(mockName),
          sourceSpecId: doc.id,
          sourceSpecTitle: doc.title,
          useDynamicTokens,
        });
        onGenerated(server);
        return;
      }

      const trimmed = rawSpec.trim();
      if (!trimmed) {
        setError('Paste an OpenAPI/Swagger JSON or YAML specification first.');
        return;
      }
      const parsed = trimmed.startsWith('{') ? JSON.parse(trimmed) : parseYaml(trimmed);
      const res = generateMockServerFromOpenApiRaw(parsed, {
        workspaceId,
        ...(name.trim() ? { name: name.trim(), slug: toMockSlug(name.trim()) } : {}),
        useDynamicTokens,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onGenerated(res.server);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse OpenAPI specification.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mock-from-spec-title"
    >
      <Card className="flex max-h-[90vh] w-full max-w-[700px] flex-col gap-4 overflow-y-auto border-line bg-card p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="mock-from-spec-title" className="m-0 flex items-center gap-2 text-[17px] font-bold text-text">
              <FileCode2 size={18} className="text-accent-text" />
              Generate Mock Server from Swagger / OpenAPI
            </h2>
            <p className="m-0 mt-1 text-[13px] text-muted">
              Automatically builds routes with success, failure, and timeout presets from your API blueprint.
            </p>
          </div>
          <Button variant="ghost" size="small" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </Button>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant={sourceMode === 'spechub' ? 'primary' : 'ghost'}
            size="small"
            disabled={specs.length === 0}
            onClick={() => setSourceMode('spechub')}
          >
            From Spec Hub ({specs.length})
          </Button>
          <Button
            variant={sourceMode === 'paste' ? 'primary' : 'ghost'}
            size="small"
            onClick={() => setSourceMode('paste')}
          >
            Paste OpenAPI YAML / JSON
          </Button>
        </div>

        <Field label="Mock server name (optional)">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Payment API Mock"
          />
        </Field>

        {sourceMode === 'spechub' ? (
          <Field label="Select specification">
            <Select value={selectedSpecId} onChange={(e) => setSelectedSpecId(e.target.value)}>
              {specs.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} (v{s.latestVersion || '1.0.0'} · {s.operationCount} ops)
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <Field label="OpenAPI 3.x or Swagger 2.0 (YAML or JSON)">
            <Textarea
              rows={12}
              value={rawSpec}
              onChange={(e) => setRawSpec(e.target.value)}
              className="font-mono text-[12.5px]"
              spellCheck={false}
            />
          </Field>
        )}

        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-text">
          <input
            type="checkbox"
            checked={useDynamicTokens}
            onChange={(e) => setUseDynamicTokens(e.target.checked)}
          />
          Use dynamic test data tokens (<code>{'{{uuid}}'}</code>, <code>{'{{isoDate}}'}</code>, <code>{'{{randomEmail}}'}</code>, enums)
        </label>

        {error && <Note tone="error" live="assertive">{error}</Note>}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} onClick={() => void handleGenerate()}>
            {busy ? 'Generating…' : 'Generate Mock Server'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
