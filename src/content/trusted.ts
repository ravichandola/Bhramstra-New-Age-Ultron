/** Whether a person, not a page script, caused the event. A module of its own so tests can say what it returns. */
export const isTrusted = (event: Event): boolean => event.isTrusted;
