/**
 * Atlassian Document Format (ADF) builder for Jira Cloud REST v3.
 * Clients send structured report data; the server is the single renderer so clients cannot inject arbitrary markup.
 */

export interface IssueReportInput {
  summary: string;
  expected?: string;
  actual?: string;
  steps?: string[];
  environment?: Array<[string, string]>;
  error?: string;
  testCaseUrl?: string;
  testCaseTitle?: string;
  reporterName: string;
  linkedFromIssueKey?: string;
}

export interface AdfNode {
  type: string;
  version?: number;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

const textNode = (text: string, marks?: AdfNode['marks']): AdfNode => ({
  type: 'text',
  text,
  ...(marks ? { marks } : {}),
});

const paragraph = (children: AdfNode[]): AdfNode => ({ type: 'paragraph', content: children });

const heading = (level: number, title: string): AdfNode => ({
  type: 'heading',
  attrs: { level },
  content: [textNode(title)],
});

export function buildJiraSummary(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim() || 'Failure reported from Bhramastra';
  return clean.slice(0, 255);
}

export function buildJiraAdf(input: IssueReportInput): AdfNode {
  const content: AdfNode[] = [];

  if (input.linkedFromIssueKey) {
    content.push(
      paragraph([
        textNode('Follow-up to resolved issue '),
        textNode(input.linkedFromIssueKey, [{ type: 'strong' }]),
        textNode('.'),
      ]),
    );
  }

  // Jira rejects empty text nodes, so blank values are left out.
  const steps = (input.steps ?? []).filter((s) => s.trim());
  const environment = (input.environment ?? []).filter(([k, v]) => k.trim() && v.trim());

  if (input.expected) {
    content.push(heading(3, 'Expected'));
    content.push(paragraph([textNode(input.expected)]));
  }

  if (input.actual) {
    content.push(heading(3, 'Actual'));
    content.push(paragraph([textNode(input.actual)]));
  }

  if (steps.length > 0) {
    content.push(heading(3, 'Steps'));
    content.push({
      type: 'orderedList',
      content: steps.slice(0, 50).map((step) => ({
        type: 'listItem',
        content: [paragraph([textNode(step)])],
      })),
    });
  }

  if (environment.length > 0) {
    content.push(heading(3, 'Environment'));
    content.push({
      type: 'table',
      attrs: { isNumberColumnEnabled: false, layout: 'default' },
      content: environment.slice(0, 20).map(([k, v]) => ({
        type: 'tableRow',
        content: [
          { type: 'tableCell', content: [paragraph([textNode(k, [{ type: 'strong' }])])], attrs: {} },
          { type: 'tableCell', content: [paragraph([textNode(v)])], attrs: {} },
        ],
      })),
    });
  }

  if (input.error) {
    content.push(heading(3, 'Error'));
    content.push({
      type: 'codeBlock',
      attrs: { language: 'text' },
      content: [textNode(input.error.slice(0, 8000))],
    });
  }

  if (input.testCaseUrl && /^https?:\/\//i.test(input.testCaseUrl)) {
    content.push(
      paragraph([
        textNode('Test case: '),
        textNode(input.testCaseTitle || input.testCaseUrl, [{ type: 'link', attrs: { href: input.testCaseUrl } }]),
      ]),
    );
  }

  content.push(
    paragraph([
      textNode(`Reported by ${input.reporterName} via Bhramastra`, [{ type: 'em' }]),
    ]),
  );

  return { type: 'doc', version: 1, content };
}

export function buildJiraComment(text: string, reporterName: string): AdfNode {
  return {
    type: 'doc',
    version: 1,
    content: [
      paragraph([textNode(text.slice(0, 8000))]),
      paragraph([textNode(`Added by ${reporterName} via Bhramastra`, [{ type: 'em' }])]),
    ],
  };
}
