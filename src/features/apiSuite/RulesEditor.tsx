import { Button } from '@bhramastra/ui';
import { Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { chromePromptProvider } from '../../ai/chromePromptProvider';
import { AI_USABLE, type AiProvider } from '../../ai/types';
import { compile } from '../../apiRun/expression';
import type { ApiSuite } from '../../apiRun/types';
import { field } from '../repository/ui';
import { suggestRules } from './suggestRules';

/** Things that must be true of an answer, which no file can tell. */
export function RulesEditor({ suite, onSuite, ai = chromePromptProvider }: { suite: ApiSuite; onSuite(next: ApiSuite): void; ai?: AiProvider }) {
  const operations = [...new Set(suite.items.map((i) => i.operationKey))];
  const [operationKey, setOperation] = useState(operations[0] ?? '');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [ideas, setIdeas] = useState<string[]>([]);
  const [hasAi, setHasAi] = useState(false);
  const learned = suite.items.find((i) => i.operationKey === operationKey && i.expect.rules)?.expect.rules;
  useEffect(() => {
    void ai.availability().then((a) => setHasAi(AI_USABLE.has(a)));
  }, [ai]);

  const add = (expression: string) => {
    try {
      compile(expression);
    } catch (cause) {
      setNote((cause as Error).message);
      return;
    }
    onSuite({ ...suite, rules: [...(suite.rules ?? []), { id: crypto.randomUUID(), operationKey, expression }] });
    setText('');
    setNote('');
    setIdeas((all) => all.filter((i) => i !== expression));
  };
  const suggest = async () => {
    setNote('Thinking…');
    try {
      const found = await suggestRules(ai, operationKey, learned!);
      setIdeas(found);
      setNote(found.length ? 'Suggestions, made on this computer. Add only the ones that are right.' : 'No usable suggestion.');
    } catch {
      setNote('The on-device model could not answer.');
    }
  };

  return (
    <details className="text-[12.5px]" data-testid="api-rules">
      <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold text-text">Business rules ({suite.rules?.length ?? 0})</summary>
      <div className="flex flex-col gap-2">
        {(suite.rules ?? []).map((rule) => (
          <p key={rule.id} className="m-0 flex items-center gap-2 text-muted">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{rule.operationKey}: <code className="text-text">{rule.expression}</code></span>
            <button type="button" aria-label={`Remove rule ${rule.expression}`} onClick={() => onSuite({ ...suite, rules: suite.rules!.filter((r) => r.id !== rule.id) })}><Trash2 size={13} aria-hidden="true" /></button>
          </p>
        ))}
        <select className={field} aria-label="Operation" value={operationKey} onChange={(e) => { setOperation(e.target.value); setIdeas([]); }}>
          {operations.map((o) => <option key={o}>{o}</option>)}
        </select>
        <input className={`${field} font-mono`} aria-label="Rule" placeholder="total == sum(items[*].price * items[*].qty)" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex gap-1.5">
          <Button size="small" data-testid="api-rule-add" disabled={!text.trim()} onClick={() => add(text.trim())}>Add rule</Button>
          {hasAi && learned && <Button size="small" onClick={() => void suggest()}><Sparkles size={13} aria-hidden="true" /> Suggest</Button>}
        </div>
        {ideas.map((idea) => (
          <button key={idea} type="button" className="self-start text-left text-accent-text underline" onClick={() => add(idea)}>Add: <code>{idea}</code></button>
        ))}
        {note && <p role="status" className="m-0 text-muted">{note}</p>}
      </div>
    </details>
  );
}
