import { describe, expect, it } from 'vitest';
import { composedParent, deepQueryAll } from '../deepDom';
import { observePage } from '../../agent/page/observe';
import { performAction } from '../../agent/page/act';

const setup = () => {
  document.body.innerHTML = '<button>Top</button><div id="h"></div><iframe></iframe>';
  document.getElementById('h')!.attachShadow({ mode: 'open' }).innerHTML = '<button>In shadow</button>';
  const frame = document.querySelector('iframe')!.contentDocument!;
  frame.body.innerHTML = '<input aria-label="In frame">';
  return { frame };
};

describe('deepQueryAll', () => {
  it('looks inside open shadow roots and same-origin frames', () => {
    setup();
    expect(deepQueryAll(document, 'button, input').map((el) => el.textContent || el.getAttribute('aria-label'))).toEqual(['Top', 'In shadow', 'In frame']);
  });

  it('climbs from a shadow tree to its host and from a frame to its iframe', () => {
    const { frame } = setup();
    const inShadow = deepQueryAll(document, 'button')[1]!;
    expect(composedParent(inShadow)?.id).toBe('h');
    expect(composedParent(frame.documentElement)?.localName).toBe('iframe');
  });
});

describe('AI tester in shadow roots and frames', () => {
  it('sees their controls and types into a field of a frame', async () => {
    const { frame } = setup();
    const seen = observePage(document, { checkLayout: false });
    expect(seen.elements.map((e) => e.name)).toEqual(expect.arrayContaining(['Top', 'In shadow', 'In frame']));
    const field = seen.elements.find((e) => e.name === 'In frame')!;
    expect(field.type).toBe('text');
    const out = await performAction(document, { type: 'type', id: field.id, text: 'hi' } as never, { scopeOrigin: location.origin });
    expect(out.ok).toBe(true);
    expect(frame.querySelector('input')!.value).toBe('hi');
  });
});
