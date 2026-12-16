import { describe, expect, it } from 'vitest';
import { editingHost, editorText } from '../editable';
import { formatInputStep, getCleanElementLabel } from '../stepFormatter';

const render = (html: string) => {
  document.body.innerHTML = html;
  return document.getElementById('t')!;
};

describe('editingHost', () => {
  it.each(['', 'true', 'plaintext-only'])('finds an editor with contenteditable="%s" from inside it', (value) => {
    const inner = render(`<div contenteditable="${value}"><p><b id="t">x</b></p></div>`);
    expect(editingHost(inner)).toBe(document.querySelector('div'));
  });

  it('ignores inputs, plain elements, contenteditable="false" and non-elements', () => {
    expect(editingHost(render('<div contenteditable="true"><input id="t"></div>'))).toBeNull();
    expect(editingHost(render('<div contenteditable="false" id="t">x</div>'))).toBeNull();
    expect(editingHost(render('<div id="t">x</div>'))).toBeNull();
    expect(editingHost(null)).toBeNull();
  });
});

describe('editor values', () => {
  it('drops trailing line breaks and reads non-breaking spaces as spaces', () => {
    const el = render('<div id="t" contenteditable="true"></div>');
    el.textContent = 'a b\n\n';
    expect(editorText(el)).toBe('a b');
  });

  it('never names an editor by what was typed in it', () => {
    expect(getCleanElementLabel(render('<div id="t" contenteditable="true">my private note</div>'))).toBe('Editor');
    expect(getCleanElementLabel(render('<div id="t" contenteditable="true" data-placeholder="Write a reply">hi</div>'))).toBe('Write a reply');
  });

  it('keeps a long value whole for replay and shortens only the label', () => {
    const value = 'word '.repeat(30).trim();
    const step = formatInputStep(render('<textarea id="t" aria-label="Notes"></textarea>'), value, false, 'PARAM_1');
    expect(step.inputValue).toBe(value);
    expect(step.label).toContain('…');
    expect(step.label.length).toBeLessThan(value.length);
  });

  it('stores no value for a sensitive field', () => {
    expect(formatInputStep(render('<div id="t" contenteditable="true"></div>'), 's3cret', true, 'PARAM_1').inputValue).toBeUndefined();
  });
});
