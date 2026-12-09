/** What the agent can do on a page. `wait`, `report_bug` and `done` are handled by the loop, not the page. */
export const AGENT_ACTION_TYPES = [
  'click',
  'type',
  'select',
  'press',
  'scroll',
  'navigate',
  'wait',
  'report_bug',
  'done',
] as const;
export type AgentActionType = (typeof AGENT_ACTION_TYPES)[number];

export type BugSeverity = 'low' | 'medium' | 'high';

/**
 * One step chosen by the model. Every field is always present (null when unused) so the same shape works as a
 * strict structured-output schema on every provider, including the on-device model.
 */
export interface AgentAction {
  thought: string;
  type: AgentActionType;
  /** Element number from the latest observation. */
  id: number | null;
  /** Text to type, option to select, key to press, scroll direction, URL, or bug title. */
  text: string | null;
  /** For report_bug: what should have happened. */
  expected: string | null;
  severity: BugSeverity | null;
}

export const AGENT_ACTION_SCHEMA = {
  type: 'object',
  properties: {
    thought: { type: 'string', description: 'One short sentence: why this step, what you expect to see.' },
    type: { type: 'string', enum: [...AGENT_ACTION_TYPES] },
    id: { type: ['integer', 'null'], description: 'Element number from the page snapshot, or null.' },
    text: {
      type: ['string', 'null'],
      description:
        'type: text to enter (may use {{username}} / {{password}}). select: option label. press: key name. scroll: up|down|top|bottom. navigate: URL. report_bug: bug title.',
    },
    expected: { type: ['string', 'null'], description: 'report_bug only: what should have happened.' },
    severity: { type: ['string', 'null'], enum: ['low', 'medium', 'high', null] },
  },
  required: ['thought', 'type', 'id', 'text', 'expected', 'severity'],
  additionalProperties: false,
} as const;

/**
 * The same step with no nullable unions: the small on-device model follows plain types far more reliably. A 0 id, an
 * empty string and the severity "none" all mean "not used"; `validateAction` turns them back into null.
 */
export const AGENT_ACTION_SCHEMA_SIMPLE = {
  type: 'object',
  properties: {
    thought: { type: 'string', description: 'One short sentence: why this step.' },
    type: { type: 'string', enum: [...AGENT_ACTION_TYPES] },
    id: { type: 'integer', description: 'Element number from the list. 0 when the step needs none.' },
    text: { type: 'string', description: 'Text to type, option, key, scroll direction, URL or bug title. Empty when unused.' },
    expected: { type: 'string', description: 'report_bug only: what should have happened. Empty otherwise.' },
    severity: { type: 'string', enum: ['low', 'medium', 'high', 'none'] },
  },
  required: ['thought', 'type', 'id', 'text', 'expected', 'severity'],
  additionalProperties: false,
} as const;

/** Credentials the tester typed in. They live only in the extension and are swapped in at fill time. */
export interface AgentSecrets {
  username?: string;
  password?: string;
}

export const SECRET_PLACEHOLDERS = {
  username: '{{username}}',
  password: '{{password}}',
} as const;

export interface ObservedElement {
  id: number;
  tag: string;
  role: string;
  type?: string;
  /** Accessible name: what a user would call this control. */
  name: string;
  value?: string;
  placeholder?: string;
  href?: string;
  disabled?: boolean;
  required?: boolean;
  checked?: boolean;
  /** Browser validation message when the field is currently invalid. */
  invalid?: string;
  options?: string[];
  /** Why the agent must ask before using this control. */
  risky?: string;
  /** The readable title of the card, row or section the control sits in (e.g. a video title), when it adds meaning. */
  context?: string;
}

export interface PageObservation {
  url: string;
  title: string;
  elements: ObservedElement[];
  headings: string[];
  /** Visible alerts, errors and status messages. */
  messages: string[];
  textExcerpt: string;
  /** Text a person reads on screen, clickable or not: titles, captions, labels, prices. Top of the page first. */
  content: string[];
  /** More controls exist than were listed. */
  truncated: boolean;
}

export type ActionStatus =
  | 'done'
  | 'noop'
  | 'not-found'
  | 'blocked-risky'
  | 'blocked-scope'
  | 'failed';

export interface ActionResult {
  ok: boolean;
  status: ActionStatus;
  /** Safe to show and to send to the model: never contains a secret value. */
  message: string;
}
