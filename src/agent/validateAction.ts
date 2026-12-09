import { AGENT_ACTION_TYPES, type AgentAction, type AgentActionType, type BugSeverity } from './types';

const NEEDS_ID: ReadonlySet<AgentActionType> = new Set(['click', 'type', 'select']);
const NEEDS_TEXT: ReadonlySet<AgentActionType> = new Set(['type', 'select', 'press', 'navigate', 'report_bug']);

/**
 * Models sometimes return the right idea in a slightly wrong shape (a string for an id, a missing field). Fix what
 * is safely fixable and reject the rest with a message the model can act on.
 */
export function validateAction(raw: unknown): AgentAction {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Answer with one JSON object.');
  const r = raw as Record<string, unknown>;

  const type = typeof r.type === 'string' ? (r.type.trim().toLowerCase() as AgentActionType) : undefined;
  if (!type || !AGENT_ACTION_TYPES.includes(type)) {
    throw new Error(`"type" must be one of: ${AGENT_ACTION_TYPES.join(', ')}.`);
  }

  let id: number | null = null;
  if (r.id !== null && r.id !== undefined && r.id !== '' && r.id !== 0 && r.id !== '0') {
    const n = typeof r.id === 'number' ? r.id : Number(r.id);
    if (!Number.isInteger(n) || n < 1) throw new Error('"id" must be an element number from the list, or null.');
    id = n;
  }
  const rawText = typeof r.text === 'string' ? r.text : r.text == null ? null : String(r.text);
  // The simple schema has no null, so an unused text arrives as "". Typing an empty string is the one real use of it.
  const text = rawText === '' && type !== 'type' ? null : rawText;

  if (NEEDS_ID.has(type) && id === null) throw new Error(`"${type}" needs an element "id" from the list.`);
  if (NEEDS_TEXT.has(type) && (text === null || text === '') && !(type === 'type' && text === '')) {
    throw new Error(`"${type}" needs "text".`);
  }

  const severity: BugSeverity | null =
    r.severity === 'low' || r.severity === 'medium' || r.severity === 'high' ? r.severity : null;

  return {
    thought: typeof r.thought === 'string' ? r.thought.slice(0, 300) : '',
    type,
    id,
    text,
    expected: typeof r.expected === 'string' && r.expected ? r.expected : null,
    severity: type === 'report_bug' ? severity ?? 'medium' : null,
  };
}
