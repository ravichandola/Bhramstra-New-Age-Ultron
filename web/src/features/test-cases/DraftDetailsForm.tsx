import { Card, Field, Input, Textarea } from '@bhramastra/ui';
import type { DraftContent } from '../../domain/testCase';

export function DraftDetailsForm({ draft, onChange: updateField }: { draft: DraftContent; onChange: (patch: Partial<DraftContent>) => void }) {
  return (
    <Card as="section" className="flex flex-col gap-3">
      <Field label="Title" id="draft-title">
        <Input
          id="draft-title"
          data-testid="draft-title-input"
          value={draft.title}
          onChange={(e) => updateField({ title: e.target.value })}
        />
      </Field>
      <Field label="Objective" id="draft-objective">
        <Textarea
          id="draft-objective"
          data-testid="draft-objective-input"
          rows={2}
          value={draft.objective}
          onChange={(e) => updateField({ objective: e.target.value })}
        />
      </Field>
      <Field label="Preconditions" id="draft-preconditions">
        <Textarea
          id="draft-preconditions"
          data-testid="draft-preconditions-input"
          rows={2}
          value={draft.preconditions}
          onChange={(e) => updateField({ preconditions: e.target.value })}
        />
      </Field>
    </Card>
  );
}
