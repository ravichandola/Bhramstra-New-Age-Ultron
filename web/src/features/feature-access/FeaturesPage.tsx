import { Field, Note, Select, Switch } from '@bhramastra/ui';
import { useState } from 'react';
import type { ScreenProps } from '../../application/screen';
import { useServices } from '../../application/services';
import { ROLE_LABEL } from '../../domain/workspace';
import { CARD, CARDS, LoadError, Loading, PageHead } from '../../shared/layout';
import { message, useLoad } from '../../shared/useLoad';
import { FEATURES, type FeatureId } from '../../shared-kernel/features';
import { WorkbenchSetting } from '../api-workbench/WorkbenchSetting';

/** Switches every Bhramastra feature on or off for one person at a time. */
export function FeaturesPage({ workspace, me, workbench }: ScreenProps) {
  const { features, members } = useServices();
  const people = useLoad(() => members.list(workspace.id), [workspace.id]);
  const access = useLoad(() => features.access(workspace.id), [workspace.id]);
  const [picked, setPicked] = useState(me.id);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState<FeatureId | null>(null);

  const person = people.data?.find((p) => p.userId === picked) ?? people.data?.[0];
  const off = (person && access.data?.[person.userId]) ?? [];
  const locked = person?.role === 'owner' && workspace.role !== 'owner';

  const toggle = async (feature: FeatureId, enabled: boolean) => {
    if (!person) return;
    setSaving(feature);
    setProblem(null);
    try {
      await features.set(workspace.id, person.userId, feature, enabled);
      await access.reload();
    } catch (err) {
      setProblem(message(err));
    } finally {
      setSaving(null);
    }
  };

  const loadError = people.error ?? access.error;
  const retry = () => void Promise.all([people.error ? people.reload() : null, access.error ? access.reload() : null]);
  return (
    <>
      <PageHead title="Features" lead="Choose what each person can use. A change reaches their extension when they next open or return to it." />
      {workbench && <WorkbenchSetting settings={workbench} />}
      {loadError && <LoadError what="who can use what" error={loadError} stale={people.stale || access.stale} onRetry={retry} />}
      {problem && <Note tone="error" live="assertive">{problem}</Note>}
      {!loadError && (!people.data || !access.data) && <Loading>Loading…</Loading>}
      {person && access.data && (
        <>
          <Field label="Person" id="feature-person">
            <Select id="feature-person" data-testid="feature-person" value={person.userId} onChange={(e) => setPicked(e.target.value)}>
              {people.data!.map((p) => {
                const count = access.data![p.userId]?.length ?? 0;
                return <option key={p.userId} value={p.userId}>{p.name} · {ROLE_LABEL[p.role]}{count ? ` · ${count} off` : ''}</option>;
              })}
            </Select>
          </Field>
          {locked && <Note>Only the owner can change the owner’s features.</Note>}
          <ul className={`${CARDS} m-0 list-none p-0`} aria-label={`Features of ${person.name}`}>
            {FEATURES.map((f) => (
              <li key={f.id} className={`${CARD} !flex-row justify-between gap-3`} data-testid={`feature-${f.id}`}>
                <span className="flex min-w-0 flex-col gap-1">
                  <b id={`feature-${f.id}-name`} className="text-[14px]">{f.label}</b>
                  <small className="text-[12.5px] text-muted">{f.description}</small>
                  <small className="text-[11.5px] text-muted">{f.where}</small>
                </span>
                <Switch
                  aria-labelledby={`feature-${f.id}-name`}
                  checked={!off.includes(f.id)}
                  disabled={locked || saving === f.id}
                  onCheckedChange={(on) => void toggle(f.id, on)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
