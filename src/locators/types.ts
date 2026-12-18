export type LocatorStep =
  /** `exact: false`: the accessible name only has to contain `name` (a stem with a changing counter left out). */
  | { kind: 'role'; role: string; name: string; exact?: false }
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
}
