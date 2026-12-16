import { getDb } from '../db/getDb';

export const metaRepo = {
  async get<T>(key: string): Promise<T | undefined> {
    return (await getDb().meta.get(key))?.value as T | undefined;
  },
  async set(key: string, value: unknown): Promise<void> {
    await getDb().meta.put({ key, value, updatedAt: Date.now() });
  },
  async delete(key: string): Promise<void> {
    await getDb().meta.delete(key);
  },
  async keysWithPrefix(prefix: string): Promise<string[]> {
    return getDb().meta.where('key').startsWith(prefix).primaryKeys();
  },
};
