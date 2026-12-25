import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const initial = () => ({ users: [], carts: {}, wishlists: {}, addresses: {}, orders: [] });
const filename = () => path.join(process.env.DATA_DIR || './data', 'store.json');
let queue = Promise.resolve();

export async function readStore() {
  try {
    return JSON.parse(await readFile(filename(), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return initial();
    throw error;
  }
}

export function updateStore(change) {
  const job = queue.then(async () => {
    const db = await readStore();
    const result = await change(db);
    await mkdir(path.dirname(filename()), { recursive: true });
    const temporary = `${filename()}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(db, null, 2), { mode: 0o600 });
    await rename(temporary, filename());
    return result;
  });
  queue = job.catch(() => {});
  return job;
}
