/** Which suite the repository should open when the tester arrives from an import. Read once. */
let next: string | null = null;

export const openSuiteNext = (id: string): void => {
  next = id;
};

export const takeSuiteToOpen = (): string | null => {
  const id = next;
  // Cleared after the current render, so that React reading it twice in development gets the same answer.
  if (id) queueMicrotask(() => (next = null));
  return id;
};
