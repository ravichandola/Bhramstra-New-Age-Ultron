export type LocatorStep =
  /** `counter`: `name` is a stem; a count may come before or after it ("0 Warenkorb", "Cart (3)"). */
  | { kind: 'role'; role: string; name: string; counter?: true }
  /** `row`: the table or grid row that shows this exact text, so a step follows its record when rows move. */
  | { kind: 'testId' | 'label' | 'placeholder' | 'text' | 'css' | 'row'; value: string };
export interface LocatorOption {
  id: string;
  steps: LocatorStep[];
  matchCount: number;
  fragile: boolean;
  reason: string;
}
export interface LocatorPlan {
  version: 1;
  selector: string;
  candidates: LocatorOption[];
  selectedId: string;
  frames: string[];
  documentId: string;
  unsupported?: string;
  /** The element is inside a closed shadow root; replay opens closed roots first (see `openShadowLines`). */
  closedShadow?: true;
}
