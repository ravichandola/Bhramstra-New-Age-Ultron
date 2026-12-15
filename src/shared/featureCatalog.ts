/**
 * Everything an owner or admin can switch off for one person. The panel and the console both read this list.
 * Feature ids are stored in the database, so do not rename them. A new feature is one entry here and its id in a
 * migration that inserts into private.features; supabase/tests/featureAccess.test.ts checks they match.
 */
export interface FeatureInfo {
  id: FeatureId;
  label: string;
  description: string;
  where: 'Extension' | 'Admin Console' | 'Both';
}

export type FeatureId =
  | 'record' | 'review' | 'repository' | 'export' | 'scan' | 'aiTester'
  | 'metrics' | 'runs' | 'reports' | 'connectors' | 'bulkAuthorize';

export const FEATURES: readonly FeatureInfo[] = [
  { id: 'record', label: 'Record', description: 'Record a browser session.', where: 'Extension' },
  { id: 'review', label: 'Review and test cases', description: 'Review, edit and authorize test cases.', where: 'Both' },
  { id: 'repository', label: 'Repository and test suites', description: 'Manual and automation suites, elements, blocks.', where: 'Both' },
  { id: 'export', label: 'Export', description: 'Export steps, reports and Playwright files.', where: 'Extension' },
  { id: 'scan', label: 'Scan', description: 'Site audits and their reports.', where: 'Both' },
  { id: 'aiTester', label: 'AI tester', description: 'The agent that explores a site.', where: 'Extension' },
  { id: 'metrics', label: 'Metrics', description: 'Web Vitals and team metrics.', where: 'Both' },
  { id: 'runs', label: 'Test runs', description: 'Ask for a suite run from the console.', where: 'Admin Console' },
  { id: 'reports', label: 'Run reports', description: 'Reports of finished runs.', where: 'Admin Console' },
  { id: 'bulkAuthorize', label: 'Bulk authorize', description: 'Authorize or approve many test cases at once.', where: 'Both' },
  { id: 'connectors', label: 'Connectors', description: 'Jira and AI tool connections.', where: 'Admin Console' },
];
