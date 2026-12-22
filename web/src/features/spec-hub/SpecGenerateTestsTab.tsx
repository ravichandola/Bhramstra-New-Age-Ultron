import type { GeneratedTestCategory, SpecSnapshot } from '@bhramastra/api-contracts';
import { generateTestsFromSpec } from '@bhramastra/api-core';
import { Badge, Button, Card, EmptyState, Field, Input, Note } from '@bhramastra/ui';
import { CheckSquare, Loader2, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useServices } from '../../application/services';
import { buildTree } from '../../domain/savedRequests';
import { useFeedback } from '../../shared/feedback';
import { message } from '../../shared/useLoad';
import { methodToneClass } from './specBadges';

const CATEGORY_LABEL: Record<GeneratedTestCategory, { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  happy_path: { label: 'Happy path', tone: 'success' },
  negative_validation: { label: 'Negative', tone: 'warning' },
  unauthorized: { label: 'Unauthorized', tone: 'neutral' },
};

export function SpecGenerateTestsTab({
  workspaceId,
  snapshot,
}: {
  workspaceId: string;
  snapshot: SpecSnapshot;
}) {
  const { savedRequests } = useServices();
  const { toast } = useFeedback();
  const [categories, setCategories] = useState<ReadonlySet<GeneratedTestCategory>>(
    () => new Set(['happy_path', 'negative_validation', 'unauthorized']),
  );
  const [targetCollection, setTargetCollection] = useState(`${snapshot.title} Tests`);
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);

  const drafts = useMemo(
    () => generateTestsFromSpec(snapshot, { categories: [...categories] }),
    [snapshot, categories],
  );

  const selectedDrafts = drafts.filter((d) => !excludedIds.has(d.id));

  const toggleCategory = (cat: GeneratedTestCategory) => {
    setCategories((prev) => {
      const next = new Set(prev);
      if (!next.delete(cat)) next.add(cat);
      return next;
    });
  };

  const toggleDraft = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  const handleSave = async () => {
    if (saving || selectedDrafts.length === 0) return;
    const collectionName = targetCollection.trim();
    if (!collectionName) {
      setError('Enter a target collection name.');
      return;
    }

    setSaving(true);
    setError(null);
    setSavedCount(null);

    try {
      const tree = await savedRequests.tree(workspaceId);
      const folderCache = new Map<string, string>();
      const seed = (nodes: ReturnType<typeof buildTree>, prefix: string[]) => {
        for (const node of nodes) {
          const path = [...prefix, node.name.trim().toLowerCase()];
          folderCache.set(path.join('\0'), node.id);
          seed(node.folders, path);
        }
      };
      seed(buildTree(tree), []);

      const ensureFolder = async (segments: string[]): Promise<string> => {
        let parentId: string | null = null;
        const walked: string[] = [];
        for (const seg of segments) {
          const clean = seg.trim();
          walked.push(clean.toLowerCase());
          const key = walked.join('\0');
          const hit = folderCache.get(key);
          if (hit) {
            parentId = hit;
            continue;
          }
          const created = await savedRequests.createFolder(workspaceId, parentId, clean);
          folderCache.set(key, created.id);
          parentId = created.id;
        }
        return parentId!;
      };

      let count = 0;
      for (const draft of selectedDrafts) {
        const folderId = await ensureFolder([collectionName, ...draft.folderPath]);
        await savedRequests.create(workspaceId, folderId, draft.name, draft.content);
        count++;
      }

      setSavedCount(count);
      toast(`Created ${count} generated test ${count === 1 ? 'case' : 'cases'} in "${collectionName}".`);
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card size="compact" className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['happy_path', 'negative_validation', 'unauthorized'] as const).map((cat) => (
            <Button
              key={cat}
              size="small"
              variant={categories.has(cat) ? 'primary' : 'ghost'}
              onClick={() => toggleCategory(cat)}
            >
              {CATEGORY_LABEL[cat].label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <Field label="Target collection" className="min-w-[14rem]">
            <Input
              aria-label="Target collection"
              value={targetCollection}
              onChange={(e) => setTargetCollection(e.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            disabled={saving || selectedDrafts.length === 0}
            onClick={() => void handleSave()}
          >
            {saving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
            {saving ? 'Saving…' : `Save ${selectedDrafts.length} test ${selectedDrafts.length === 1 ? 'case' : 'cases'}`}
          </Button>
        </div>
      </Card>

      {error && <Note tone="error" live="assertive">{error}</Note>}
      {savedCount !== null && (
        <Note>
          <span className="flex items-center gap-2">
            <CheckSquare size={15} className="text-success" aria-hidden="true" />
            <span>
              Saved {savedCount} generated test {savedCount === 1 ? 'case' : 'cases'} to <strong>{targetCollection}</strong>. Credential fields were kept empty for safety.
            </span>
          </span>
        </Note>
      )}

      {drafts.length === 0 ? (
        <EmptyState
          testId="spec-tests-empty"
          icon={Sparkles}
          title="No test cases generated"
          hint="Enable at least one test category above or add endpoints to this specification."
        />
      ) : (
        <div className="flex flex-col gap-2">
          {drafts.map((draft) => {
            const checked = !excludedIds.has(draft.id);
            const meta = CATEGORY_LABEL[draft.category];
            const assertionCount = draft.content.assertions?.length ?? 0;
            return (
              <Card key={draft.id} size="compact" className="flex flex-wrap items-start gap-3">
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={`Select ${draft.name}`}
                  onChange={() => toggleDraft(draft.id)}
                  className="mt-1 flex-none cursor-pointer"
                />
                <span className={`mt-0.5 inline-flex w-14 flex-none items-center justify-center rounded border px-1 py-0.5 font-mono text-[10.5px] font-semibold ${methodToneClass(draft.method)}`}>
                  {draft.method}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="text-[13px] text-text">{draft.name}</b>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                    <Badge tone="neutral">Expect {draft.expectedStatus}</Badge>
                    <Badge tone="neutral">{assertionCount} {assertionCount === 1 ? 'check' : 'checks'}</Badge>
                  </div>
                  <p className="m-0 mt-1 text-[12px] text-muted">{draft.description}</p>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
