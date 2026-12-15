import { expect, type Locator } from '@playwright/test';
import { ConsoleBasePage } from './ConsoleBasePage';

/** Connectors: Jira Cloud and MCP tokens for AI tools. */
export class ConnectorsPage extends ConsoleBasePage {
  readonly label = 'Connectors';

  get jiraCard(): Locator {
    return this.page.getByTestId('jira-connector-card');
  }
  get mcpCard(): Locator {
    return this.page.getByTestId('mcp-connector-card');
  }
  get mcpEnabled(): Locator {
    return this.page.getByTestId('mcp-enabled-toggle');
  }
  get tokenName(): Locator {
    return this.page.getByTestId('mcp-token-name-input');
  }
  get createToken(): Locator {
    return this.page.getByTestId('mcp-create-token-btn');
  }
  get tokenCreated(): Locator {
    return this.page.getByTestId('mcp-token-created');
  }
  get error(): Locator {
    return this.page.getByTestId('connectors-error');
  }

  async enableMcp(): Promise<void> {
    if ((await this.mcpEnabled.getAttribute('aria-checked')) === 'false') await this.mcpEnabled.click();
  }

  async createMcpToken(name: string): Promise<void> {
    await this.tokenName.fill(name);
    await this.createToken.click();
    await expect(this.tokenCreated).toBeVisible();
  }

  tokenRow(name: string): Locator {
    return this.mcpCard.locator('li, [role="listitem"], section, div').filter({ hasText: name }).last();
  }
}
