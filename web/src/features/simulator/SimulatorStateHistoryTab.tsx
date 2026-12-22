import { Button, Card, Field, Note, Textarea } from '@bhramastra/ui';
import type { MockHistoryEntry, SimulatorEnvironment } from '@bhramastra/api-contracts';
import { RotateCcw, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { parseJsonSafe } from '../../domain/mockServer';
import { MockHistoryTab } from '../mock-servers/MockHistoryTab';

interface SimulatorStateHistoryTabProps {
  env: SimulatorEnvironment;
  history: MockHistoryEntry[];
  onSaveState: (nextState: Record<string, unknown>) => void;
  onResetState: () => void;
  onClearHistory: () => void;
}

export function SimulatorStateHistoryTab({
  env,
  history,
  onSaveState,
  onResetState,
  onClearHistory,
}: SimulatorStateHistoryTabProps) {
  const [rawState, setRawState] = useState(JSON.stringify(env.state, null, 2));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRawState(JSON.stringify(env.state, null, 2));
  }, [env.state]);

  const apply = () => {
    setError(null);
    const parsed = parseJsonSafe(rawState);
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
      setError('Scenario state must be a valid JSON object.');
      return;
    }
    onSaveState(parsed.value as Record<string, unknown>);
  };

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="m-0 text-[15px] font-semibold text-text">Shared scenario state</h3>
            <p className="m-0 text-[12px] text-muted">
              State persists across requests from all services in this Simulator session.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" size="small" onClick={onResetState}>
              <RotateCcw size={14} /> Reset to scenario defaults
            </Button>
            <Button variant="primary" size="small" onClick={apply}>
              <Save size={14} /> Save state
            </Button>
          </div>
        </div>
        <Field label="State JSON">
          <Textarea
            rows={6}
            value={rawState}
            onChange={(e) => setRawState(e.target.value)}
            className="font-mono text-[12.5px]"
            spellCheck={false}
          />
        </Field>
        {error && <Note tone="error" live="assertive">{error}</Note>}
      </Card>

      <MockHistoryTab history={history} onClear={onClearHistory} showServiceColumn />
    </div>
  );
}
