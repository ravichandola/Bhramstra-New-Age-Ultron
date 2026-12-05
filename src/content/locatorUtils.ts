export function isStableId(id: string): boolean {
  if (!id) return false;
  if (id.startsWith(':') || id.includes(':r')) return false;
  if (/^(ember|yui_|ext-gen|mui-|radix-)/i.test(id)) return false;
  if (/\d{4,}/.test(id)) return false;
  if (/[a-f0-9]{8,}/i.test(id)) return false;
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
  const clean = (s: string) => sanitizeDiagnosticText(s.replace(/\s+/g, ' ').trim());

  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel) return clean(ariaLabel);

  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label?.textContent) return clean(label.textContent);
    }
    const parentLabel = el.closest('label');
    if (parentLabel?.textContent) {
      return clean(parentLabel.textContent);
    }
    if (el instanceof HTMLInputElement && el.placeholder) {
      return clean(el.placeholder);
    }
    if (
      el instanceof HTMLInputElement &&
      (el.type === 'submit' || el.type === 'button') &&
      el.value
    ) {
      return clean(el.value);
    }
  }

  const text = el.textContent ?? '';
  return clean(text).slice(0, 80);
}

export function getImplicitRole(el: Element): string | null {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'select') return 'combobox';
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'submit' || type === 'button') return 'button';
    return 'textbox';
  }
  return null;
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
