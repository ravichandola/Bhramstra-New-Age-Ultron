import { computeAccessibleName, getRole } from 'dom-accessibility-api';
/** Prefixes UI libraries and CSS-in-JS tools put on ids they generate per render or per build. */
const GENERATED_PREFIX = /^(ember|yui_|ext-gen|mui-|radix-|headlessui-|react-select-|react-aria|downshift-|rc-[a-z]+-|css-|sc-|jsx-|emotion-|chakra-|mantine-|ng-|cdk-|mat-[a-z-]*-\d|tippy-|popper-|__)/i;

/**
 * A segment that reads like a random token rather than a word: letters and digits interleaved
 * (`83fj2`, `a8Fj2x`, `x9k2`). `item12`, `step-2` and `h1` change letter/digit only once, so they stay stable.
 */
export function looksGenerated(segment: string): boolean {
  if (segment.length < 4 || segment.length > 16) return false;
  const digits = segment.replace(/\D/g, '').length;
  if (digits < 2 || !/[a-z]/i.test(segment)) return false;
  const switches = segment.split('').filter((ch, i, all) => i > 0 && /\d/.test(ch) !== /\d/.test(all[i - 1]!)).length;
  return switches >= 2;
}

export function isStableId(id: string): boolean {
  if (!id) return false;
  if (id.startsWith(':') || id.includes(':r')) return false;
  if (GENERATED_PREFIX.test(id)) return false;
  if (/\d{4,}/.test(id)) return false;
  if (/[a-f0-9]{8,}/i.test(id)) return false;
  // `btn-83fj2`, `Button_root__a8Fj2`: a word plus a generated suffix is regenerated on every load or build.
  if (id.split(/[-_:.]+/).some(looksGenerated)) return false;
  return true;
}

export function sanitizeDiagnosticText(text: string): string {
  return text.replace(/https?:\/\/[^\s?#]+(\?[^\s#]*)?(#[^\s]*)?/gi, (match) => {
    try {
      const u = new URL(match);
      return `${u.origin}${u.pathname}`;
    } catch {
      return '[redacted-url]';
    }
  });
}

export function getAccessibleName(el: Element): string {
  return computeAccessibleName(el);
}

export function getImplicitRole(el: Element): string | null {
  return getRole(el);
}

export function buildUniqueCssPath(el: Element): string | null {
  const parts: string[] = [];
  let current: Element | null = el;
  while (
    current &&
    current.nodeType === Node.ELEMENT_NODE &&
    current.tagName.toLowerCase() !== 'html'
  ) {
    const tag = current.tagName.toLowerCase();
    if (
      current.id &&
      isStableId(current.id) &&
      document.querySelectorAll(`#${CSS.escape(current.id)}`).length === 1
    ) {
      parts.unshift(`#${CSS.escape(current.id)}`);
      break;
    }
    const parent: Element | null = current.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (c) => c.tagName.toLowerCase() === tag
      );
      if (siblings.length > 1) {
        const index = siblings.indexOf(current) + 1;
        parts.unshift(`${tag}:nth-of-type(${index})`);
      } else {
        parts.unshift(tag);
      }
    } else {
      parts.unshift(tag);
    }
    const candidate = parts.join(' > ');
    if (document.querySelectorAll(candidate).length === 1) {
      return candidate;
    }
    current = parent;
  }
  return parts.length > 0 ? parts.join(' > ') : null;
}
