/** Ideas for business rules from the on-device model. It is given field names and types, never values. */
import type { AiProvider } from '../../ai/types';
import { compile } from '../../apiRun/expression';
import type { FieldRule } from '../../apiRun/types';

const SCHEMA = { type: 'object', properties: { rules: { type: 'array', items: { type: 'string' } } }, required: ['rules'] };

export async function suggestRules(ai: AiProvider, operation: string, rules: readonly FieldRule[]): Promise<string[]> {
  const fields = rules.slice(0, 80).map((r) => `${r.path}: ${r.type}`).join('\n');
  const answer = (await ai.generateJson({
    system: 'You propose checks that must hold for a successful API response. Use only the listed fields. Operators: == != < <= > >= && || + - * / and sum() len() min() max(). Lists are written items[*].price.',
    prompt: `Operation: ${operation}\nFields:\n${fields}\nGive at most 4 short expressions.`,
    schema: SCHEMA,
  })) as { rules?: unknown };
  return (Array.isArray(answer.rules) ? answer.rules : []).filter((rule): rule is string => {
    try {
      return typeof rule === 'string' && !!compile(rule);
    } catch {
      return false;
    }
  }).slice(0, 4);
}
