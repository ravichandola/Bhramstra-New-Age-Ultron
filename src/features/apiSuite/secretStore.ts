/** Passwords, keys and tokens live in the browser's memory only: they are gone when Chrome closes. */
export interface SecretStore {
  read(suiteId: string): Promise<Record<string, string>>;
  write(suiteId: string, secrets: Record<string, string>): Promise<void>;
}

const key = (suiteId: string) => `api-secrets:${suiteId}`;
const memory = new Map<string, Record<string, string>>();
const area = () => (typeof chrome === 'undefined' ? undefined : chrome.storage?.session);

export const sessionSecrets: SecretStore = {
  async read(suiteId) {
    const session = area();
    if (!session) return memory.get(suiteId) ?? {};
    return ((await session.get(key(suiteId)))[key(suiteId)] as Record<string, string> | undefined) ?? {};
  },
  async write(suiteId, secrets) {
    const session = area();
    if (!session) memory.set(suiteId, secrets);
    else await session.set({ [key(suiteId)]: secrets });
  },
};
