import type { LocatorPlan } from '../locators/types';

/**
 * One element of an app that many test cases act on ("Login button"). Test cases point at it with `elementId`
 * instead of keeping their own copy of the selector, so fixing it here fixes every test that uses it.
 */
export interface SharedElement {
  id: string;
  /** Readable name, from the recorded label ("Sign in button"). */
  name: string;
  /** The app it belongs to. */
  origin: string;
  locator: LocatorPlan;
  /** The selected candidate as a selector string (same format the recorder writes). */
  selector: string;
  /** Iframe the element lives in. */
  frameSelector?: string;
  updatedAt: number;
  /** Shared with this workspace. Absent: the element lives on this computer only. */
  workspaceId?: string;
}

/** Element id → ids of the test cases that use it. */
export type ElementUsage = Record<string, string[]>;
