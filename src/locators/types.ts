export type LocatorStep =
  | { kind: 'role'; role: string; name: string }
  | { kind: 'testId' | 'label' | 'placeholder' | 'text' | 'css'; value: string };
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
