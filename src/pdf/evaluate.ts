import type { PdfFacts, PdfResult, PdfSpec } from './types';

/**
 * Decides a PDF check from the facts of a PDF. Pure and self-contained (no import, no outside name), so its source
 * can be written into a generated spec (`evaluatePdfCheck.toString()`) and always agrees with the side panel.
 * Messages carry facts only (a page number, counts), never the PDF's text.
 */
export function evaluatePdfCheck(facts: PdfFacts, spec: PdfSpec): PdfResult {
  const c = spec.check;
  const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const where = `${facts.fileName || 'the PDF'} (${plural(facts.pageCount, 'page')}, ${facts.text.length.toLocaleString('en-US')} characters)`;
  const pageOf = (index: number) => {
    const starts = facts.pageStarts;
    if (!starts || starts.length === 0) return 0;
    let page = 1;
    for (let i = 0; i < starts.length; i++) if (starts[i]! <= index) page = i + 1;
    return page;
  };
  const risky = (pattern: string) => {
    let s = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
    const quantifier = /[+*]|\{\d+,\d*\}/;
    for (let i = 0; i < 100; i++) {
      const m = /\(([^()]*)\)([+*]|\{\d+,\d*\})?/.exec(s);
      if (!m) break;
      const holds = quantifier.test(m[1]!) || m[1]!.indexOf('\u0001') >= 0;
      if (holds && m[2]) return true;
      s = s.slice(0, m.index) + (holds || m[2] ? '\u0001' : 'x') + s.slice(m.index + m[0].length);
    }
    return false;
  };
  const regex = (pattern: string, ignoreCase: boolean): RegExp | string => {
    if (risky(pattern)) return 'The pattern repeats a repeated group, which can freeze the check.';
    try {
      return new RegExp(pattern, ignoreCase ? 'i' : '');
    } catch {
      return 'The pattern is not a valid regular expression.';
    }
  };

  if (c.type === 'pageCount') {
    const ok = c.op === 'equals' ? facts.pageCount === c.value : c.op === 'atLeast' ? facts.pageCount >= c.value : facts.pageCount <= c.value;
    const want = c.op === 'equals' ? `${c.value}` : `${c.op === 'atLeast' ? 'at least' : 'at most'} ${c.value}`;
    return { status: ok ? 'pass' : 'fail', message: ok ? `${plural(facts.pageCount, 'page')}` : `${facts.fileName || 'The PDF'} has ${plural(facts.pageCount, 'page')}, expected ${want}` };
  }

  if (c.type === 'fileName') {
    let ok: boolean;
    if (c.op === 'equals') ok = facts.fileName === c.value;
    else {
      const re = regex(c.value, false);
      if (typeof re === 'string') return { status: 'fail', message: re };
      ok = re.test(facts.fileName);
    }
    return { status: ok ? 'pass' : 'fail', message: ok ? `file name is ${facts.fileName}` : `the file name "${facts.fileName}" ${c.op === 'equals' ? 'is not' : 'does not match'} "${c.value}"` };
  }

  // Text: the document is read as one normalised line, so line breaks and wrapped words do not matter.
  if (facts.text.length === 0) return { status: 'fail', message: 'No text found (a scanned image?)' };
  const text = facts.text;
  const ignoreCase = c.ignoreCase === true;
  let index = -1;
  if (c.op === 'matches') {
    const re = regex(c.value, ignoreCase);
    if (typeof re === 'string') return { status: 'fail', message: re };
    index = text.search(re);
  } else {
    const wanted = norm(c.value);
    index = ignoreCase ? text.toLowerCase().indexOf(wanted.toLowerCase()) : text.indexOf(wanted);
  }
  const found = index >= 0;
  if (c.op === 'notContains') {
    return found
      ? { status: 'fail', message: `the text was found${pageOf(index) ? ` on page ${pageOf(index)}` : ''} of ${where}, expected it to be absent` }
      : { status: 'pass', message: `not found in ${where}` };
  }
  if (found) return { status: 'pass', message: pageOf(index) ? `found on page ${pageOf(index)}` : 'found' };
  return { status: 'fail', message: `not found in ${where}` };
}
