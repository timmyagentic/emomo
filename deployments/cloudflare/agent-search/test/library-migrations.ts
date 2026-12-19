import { URL } from 'node:url';
import { readFile, readdir } from 'node:fs/promises';
import type { Miniflare } from 'miniflare';

type Database = Awaited<ReturnType<Miniflare['getD1Database']>>;
const root = new URL('../migrations/', import.meta.url);

export async function applyLibraryMigration(db: Database, file: string) {
  const contents = await readFile(new URL(file, root), 'utf8');
  const statements = contents.split('-- statement').map(sql => sql.trim()).filter(Boolean);
  await db.batch(statements.map(sql => db.prepare(sql)));
}

export async function applyLibraryMigrations(db: Database) {
  for (const file of (await readdir(root)).filter(name => name.endsWith('.sql')).sort()) {
    await applyLibraryMigration(db, file);
  }
}
