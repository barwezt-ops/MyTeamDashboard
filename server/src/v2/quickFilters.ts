// Shared with the browser, so it has no other imports.
export const quickFilters = [
  "On leave today",
  "Back today",
  "New hire",
  "Paused",
  "Open WFM request",
] as const;
export type QuickFilter = (typeof quickFilters)[number];
