import { JiraApiError } from './client.ts';
import { decryptToken, encryptToken } from './crypto.ts';

/** The Atlassian OAuth app a workspace connects through. */
export interface AtlassianApp {
  clientId: string;
  clientSecret: string;
}

export interface AppDeps {
  tokenKey: string;
  /** An app set on the server, used by workspaces that have not entered their own. */
  serverApp: AtlassianApp | null;
  getStored(workspaceId: string): Promise<{ client_id: string; client_secret_enc: string } | null>;
  save(workspaceId: string, userId: string, clientId: string, secretEnc: string): Promise<void>;
  assertAdmin(workspaceId: string, userId: string): Promise<void>;
}

export class AtlassianApps {
  constructor(private readonly deps: AppDeps) {}

  async resolve(workspaceId: string): Promise<AtlassianApp> {
    const stored = await this.deps.getStored(workspaceId);
    if (stored) return { clientId: stored.client_id, clientSecret: await decryptToken(stored.client_secret_enc, this.deps.tokenKey) };
    if (this.deps.serverApp) return this.deps.serverApp;
    throw new JiraApiError(400, 'app_missing', 'Add the Atlassian app’s Client ID and Secret on the Connectors page first.');
  }

  /** What an admin may see. The secret is never part of it. */
  async info(workspaceId: string, userId: string): Promise<{ source: 'workspace' | 'server' | null; clientId: string | null }> {
    await this.deps.assertAdmin(workspaceId, userId);
    const stored = await this.deps.getStored(workspaceId);
    if (stored) return { source: 'workspace', clientId: stored.client_id };
    return { source: this.deps.serverApp ? 'server' : null, clientId: null };
  }

  async save(workspaceId: string, userId: string, clientId: string, clientSecret: string): Promise<{ ok: true }> {
    await this.deps.assertAdmin(workspaceId, userId);
    const id = clientId.trim();
    const secret = clientSecret.trim();
    if (!id || !secret || id.length > 200 || secret.length > 500 || /\s/.test(id + secret)) {
      throw new JiraApiError(400, 'invalid_app', 'Paste the Client ID and Secret exactly as the Atlassian developer console shows them.');
    }
    await this.deps.save(workspaceId, userId, id, await encryptToken(secret, this.deps.tokenKey));
    return { ok: true };
  }
}
