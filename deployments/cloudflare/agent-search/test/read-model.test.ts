import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';
import { CATEGORIES, STATS, searchRows } from '../src/queries.js';
import { keywordPlan } from '../src/terms.js';
import { applyLibraryMigration, applyLibraryMigrations } from './library-migrations.js';
import { importSQL, indexRow } from '../src/metadata.js';

test('category counts follow upserts, empty categories, takedown and blocked reimport', async t => {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: { DB: 'counts' } });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  await applyLibraryMigrations(db);
  const put = (id: string, category: string) => db.prepare(importSQL(indexRow({
    meme: { id, category, content_hash: id, storage_key: id + '.png' },
  })));
  const check = async () => {
    const expected = await db.prepare('SELECT category, COUNT(*) AS total FROM memes GROUP BY category ORDER BY category').all();
    const actual = await db.prepare('SELECT category, total FROM meme_category_counts ORDER BY category').all();
    assert.deepEqual(actual.results, expected.results);
    const stats = await db.prepare("SELECT COUNT(*) AS total, COUNT(DISTINCT NULLIF(category, '')) AS categories FROM memes").first();
    assert.deepEqual(await db.prepare(STATS).first(), stats);
  };
  await check();
  await db.batch([put('a', ''), put('b', 'work'), put('c', 'work'), put('c', 'work')]);
  await check();
  await db.batch([put('a', 'reaction'), put('b', 'reaction')]);
  await check();
  await db.prepare("INSERT INTO library_takedowns(sha256, targets) VALUES ('c', '[]')").run();
  await put('c', 'work').run();
  await check();
  await db.prepare('DELETE FROM memes').run();
  await check();
});

test('migration backfills existing rows and both reads scale with category count', async t => {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: { DB: 'backfill' } });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  await applyLibraryMigration(db, '0001_text_index.sql');
  await db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300)
    INSERT INTO memes SELECT i, '{}', CASE i%3 WHEN 0 THEN '' WHEN 1 THEN 'z' ELSE 'a' END,
    '', '', 1, '', '', '' FROM n`).run();
  await applyLibraryMigration(db, '0004_category_counts.sql');
  const stats = await db.prepare(STATS).all();
  const categories = await db.prepare(CATEGORIES).all();
  assert.deepEqual(stats.results, [{ total: 300, categories: 2 }]);
  assert.deepEqual(categories.results, [{ category: 'a' }, { category: 'z' }]);
  assert.ok(stats.meta.rows_read <= 3);
  assert.ok(categories.meta.rows_read <= 3);
});

test('weighted FTS results match the full order, including ties beyond the cutoff', async t => {
  const mf = new Miniflare({ modules: true, script: 'export default {}', d1Databases: { DB: 'ranking' } });
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('DB');
  await applyLibraryMigrations(db);
  // Reverse insertion order so taking an arbitrary subset of equal ranks loses the winning ids.
  await db.batch(Array.from({ length: 60 }, (_, i) => {
    const id = 'id-' + (99 - i);
    return db.prepare(importSQL(indexRow({
      meme: { id, storage_key: id + '.png', category: 'usable', tags: ['tie'] },
      annotation: { meme_id: id, description: i < 4 ? 'signal' : 'other', ocr_text: i === 5 ? 'signal' : 'other' },
    })));
  }));
  for (const [term, topK] of [['signal', 3], ['tie', 4], ['tie', 100]] as const) {
    const plan = keywordPlan(term);
    const expected = await db.prepare(`
      SELECT m.meme_json, m.description, m.text_presence, bm25(meme_fts, 4.0, 1.0, 2.0) AS rank
      FROM meme_fts JOIN memes m ON m.rowid=meme_fts.rowid
      WHERE meme_fts MATCH ? ORDER BY rank, m.id LIMIT ?
    `).bind(plan.literalExpression, topK).all();
    const actual = await searchRows(db, plan, '', 0, topK);
    assert.deepEqual(actual, expected.results);
  }
});
