/** Buttons that CSS shows only while their row or card is hovered: the replay has to hover it first. */

export interface HoverRule {
  /** What has to be hovered. */
  hover: string;
  /** What appears. */
  revealed: string;
}

function shows(style: CSSStyleDeclaration): boolean {
  const value = (name: string) => style.getPropertyValue(name) || '';
  const display = value('display');
  const opacity = value('opacity');
  return (display !== '' && display !== 'none') || value('visibility') === 'visible' || (opacity !== '' && Number(opacity) > 0);
}

export function collectHoverRules(sheets: ArrayLike<CSSStyleSheet>): HoverRule[] {
  const out: HoverRule[] = [];
  const walk = (rules: ArrayLike<CSSRule>) => {
    for (const rule of Array.from(rules)) {
      const nested = (rule as CSSGroupingRule).cssRules;
      const { selectorText, style } = rule as CSSStyleRule;
      if (!selectorText) {
        if (nested) walk(nested);
        continue;
      }
      if (!selectorText.includes(':hover') || !shows(style)) continue;
      for (const selector of selectorText.split(',')) {
        const match = selector.trim().match(/^(.+?):hover((?:\s|>|\+|~).+)$/);
        if (match) out.push({ hover: match[1]!.replace(/:hover/g, ''), revealed: (match[1]! + match[2]!).replace(/:hover/g, '') });
      }
    }
  };
  for (const sheet of Array.from(sheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // A stylesheet of another origin cannot be read.
    }
  }
  return out;
}

/** The element to hover so that `target` shows, or null when no hover rule reveals it. */
export function hoverTriggerFor(target: Element, rules: readonly HoverRule[]): Element | null {
  for (const rule of rules) {
    for (let el: Element | null = target; el; el = el.parentElement) {
      try {
        if (!el.matches(rule.revealed)) continue;
        const trigger = el.closest(rule.hover);
        if (trigger && trigger !== document.body && trigger !== document.documentElement) return trigger;
      } catch {
        break; // A selector this browser cannot match.
      }
    }
  }
  return null;
}
