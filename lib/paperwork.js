// Each account's paperwork, kept as readable text in its own folder on the Sprite.
import { readFile, writeFile, readdir, mkdir, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const MAX_FILES = 20;
const ID = /^[a-f0-9]{24}$/;
export function openPaperwork(dir) {
  const folder = (user) => join(dir, 'paperwork', user.id);
  const read = async (user, id) => JSON.parse(await readFile(join(folder(user), `${id}.json`), 'utf8'));
  return {
    async list(user) {
      const files = (await readdir(folder(user)).catch(() => [])).filter((f) => ID.test(f.slice(0, -5)) && f.endsWith('.json'));
      const docs = await Promise.all(files.map((f) => read(user, f.slice(0, -5))));
      return docs.sort((a, b) => b.added.localeCompare(a.added)).map(({ id, name }) => ({ id, name }));
    },
    async get(user, id) { return ID.test(id) ? read(user, id).catch(() => null) : null; },
    async add(user, doc) {
      // The id includes the account, so two people with the same file never share a search index.
      const own = { ...doc, id: createHash('sha256').update(`${user.id}\0${doc.id}`).digest('hex').slice(0, 24), added: new Date().toISOString() };
      const path = join(folder(user), `${own.id}.json`);
      await mkdir(folder(user), { recursive: true, mode: 0o700 });
      await writeFile(`${path}.new`, JSON.stringify(own), { mode: 0o600 });
      await rename(`${path}.new`, path);
      return own;
    },
    async remove(user, id) { await rm(join(folder(user), `${id}.json`), { force: true }); },
  };
}
