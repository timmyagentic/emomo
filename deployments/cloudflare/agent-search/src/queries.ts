import type { TextPresence } from '../gen/emomo/v1/types_pb.js';
import { keywordPlan, subjectFilter } from './terms.js';

export const CATEGORIES = "SELECT category FROM meme_category_counts WHERE category<>'' ORDER BY category LIMIT 100";
export const STATS = "SELECT COALESCE(SUM(total), 0) AS total, COUNT(NULLIF(category, '')) AS categories FROM meme_category_counts";

type SearchRow = { meme_json: string; description: string; text_presence: TextPresence; rank: number };

export async function searchRows(db: D1Database, plan: ReturnType<typeof keywordPlan>, category: string, textPresence: TextPresence, topK: number) {
  const subjects = subjectFilter(plan, "coalesce(json_extract(m.meme_json, '$.tags'), '[]')");
  const matches = `
    FROM meme_fts JOIN memes m ON m.rowid=meme_fts.rowid
    WHERE meme_fts MATCH ?
      AND ((?='' AND m.category<>'object_sticker') OR m.category=?) AND (?=0 OR m.text_presence=?)
      ${subjects.sql}`;
  const lookup = async (expression: string) => {
    const params = [expression, category, category, textPresence, textPresence, ...subjects.values];
    // FTS5 can stream by weighted rank alone. Filter before LIMIT and keep an
    // extra page so small tie groups can still be sorted by id in SQLite.
    const limit = topK + 8;
    const { results } = await db.prepare(`
      SELECT meme_json, description, text_presence, rank FROM (
        SELECT m.id, m.meme_json, m.description, m.text_presence, meme_fts.rank AS rank
        ${matches} AND meme_fts.rank MATCH 'bm25(4.0, 1.0, 2.0)'
        ORDER BY meme_fts.rank LIMIT ?
      ) ORDER BY rank, id
    `).bind(...params, limit).all<SearchRow>();
    if (results.length < limit || results[topK - 1].rank !== results[limit - 1].rank) return results.slice(0, topK);

    // The cutoff tie may extend beyond the page. Only the full order can
    // decide which ids win, regardless of insertion order.
    const full = await db.prepare(`
      SELECT m.meme_json, m.description, m.text_presence, bm25(meme_fts, 4.0, 1.0, 2.0) AS rank
      ${matches} ORDER BY rank, m.id LIMIT ?
    `).bind(...params, topK).all<SearchRow>();
    return full.results;
  };
  const literal = await lookup(plan.literalExpression);
  if (literal.length || !plan.groups.some(group => group.terms.length > 1)) return literal;
  return lookup(plan.expression);
}
