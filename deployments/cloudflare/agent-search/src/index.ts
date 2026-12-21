import { authenticate, admit, AccessError, accessError } from './access.js';
export { Admission } from './access.js';
import { reportProductUsage } from './product-usage.js';
import { enforceInterval, uncached } from './rate-limit.js';
export { PerIpLimiter } from './rate-limit.js';
import { create, fromJson, toJson, type JsonValue } from '@bufbuild/protobuf';
import { SearchRequestSchema, SearchResponseSchema, GetMemeResponseSchema, GetCategoriesResponseSchema, GetStatsResponseSchema } from '../gen/emomo/v1/api_pb.js';
import { MemeSchema, SearchResultSchema } from '../gen/emomo/v1/meme_pb.js';
import { CATEGORIES, STATS, searchRows } from './queries.js';
import { ID, validateStorageKey } from './metadata.js';
import { keywordPlan } from './terms.js';

const JSON_OPTIONS = { useProtoFieldName: true, enumAsInteger: true, alwaysEmitImplicit: true };
const MAX_BODY = 8192;
const CACHE_SECONDS = 60;
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function json(value: JsonValue, status = 200): Response {
  return Response.json(value, { status, headers: {
    'cache-control': status === 200 ? `public, max-age=${CACHE_SECONDS}` : 'no-store',
    'x-emomo-retrieval': 'keyword-fts5',
    'x-content-type-options': 'nosniff',
  } });
}

async function body(request: Request): Promise<string> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Use application/json.');
  if (!request.body) throw new HttpError(400, 'Missing search body.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  let timedOut = false;
  const deadline = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}); }, 5000);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timedOut) throw new HttpError(408, 'Search body timed out.');
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY) { await reader.cancel(); throw new HttpError(413, 'Search body is too large.'); }
      chunks.push(value);
    }
  } finally { clearTimeout(deadline); reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes); }
  catch { throw new HttpError(400, 'Invalid UTF-8 search body.'); }
}

function imageRoot(base: string) {
  const root = new URL(base);
  const local = root.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname);
  if ((!local && root.protocol !== 'https:') || root.username || root.password || root.search || root.hash) throw new Error('Invalid image base.');
  return root.href.replace(/\/$/, '');
}

function publicMeme(raw: string, root: string) {
  const meme = fromJson(MemeSchema, JSON.parse(raw));
  const key = validateStorageKey(meme.storageKey);
  meme.url = `${root}/${key.split('/').map(part => encodeURIComponent(part)).join('/')}`;
  return meme;
}

export async function keywordSearch(request: Request, env: Pick<Env, 'DB' | 'IMAGE_BASE_URL'>): Promise<Response> {
  return searchContent(await body(request), env);
}

async function searchContent(content: string, env: Pick<Env, 'DB' | 'IMAGE_BASE_URL'>): Promise<Response> {
  let parsed;
  let hasTopK = false;
  try {
    const raw: JsonValue = JSON.parse(content);
    hasTopK = !!raw && typeof raw === 'object' && (Object.hasOwn(raw, 'top_k') || Object.hasOwn(raw, 'topK'));
    parsed = fromJson(SearchRequestSchema, raw);
  }
  catch { throw new HttpError(400, 'Invalid search body.'); }
  const query = parsed.query.trim();
  if (!query || [...query].length > 160 || [...parsed.category].length > 80) throw new HttpError(400, 'Use a query of 1–160 characters and a short category.');
  const topK = hasTopK ? parsed.topK : 8;
  if (topK < 1 || topK > 100 || !Number.isInteger(topK)) throw new HttpError(400, 'top_k must be 1–100.');
  if (![0, 1, 2, 3].includes(parsed.textPresence)) throw new HttpError(400, 'Invalid text_presence.');
  if (parsed.profile && parsed.profile !== 'keyword' || parsed.collection && parsed.collection !== 'keyword') throw new HttpError(400, 'Only the keyword profile is available.');
  let plan: ReturnType<typeof keywordPlan>;
  try { plan = keywordPlan(query); }
  catch { throw new HttpError(400, 'Use 1–64 short keyword terms.'); }
  const rows = await searchRows(env.DB, plan, parsed.category, parsed.textPresence, topK);
  const root = rows.length ? imageRoot(env.IMAGE_BASE_URL) : '';
  const results = rows.map(row => create(SearchResultSchema, {
    meme: publicMeme(row.meme_json, root),
    description: row.description,
    textPresence: row.text_presence,
    // Monotonic normalized BM25 relevance, not a semantic probability.
    score: Math.max(0, -row.rank) / (1 + Math.max(0, -row.rank)),
  }));
  return json(toJson(SearchResponseSchema, create(SearchResponseSchema, { query, profile: 'keyword', results, total: results.length }), JSON_OPTIONS));
}

async function serveRead(path: string, env: Env): Promise<Response> {
  if (path === '/agent/v1/categories') {
    const rows = await env.DB.prepare(CATEGORIES).all<{ category: string }>();
    const categories = rows.results.map(row => row.category);
    return json(toJson(GetCategoriesResponseSchema, create(GetCategoriesResponseSchema, { categories, total: categories.length }), JSON_OPTIONS));
  }
  if (path === '/agent/v1/stats') {
    const stats = await env.DB.prepare(STATS).first<{ total: number; categories: number }>();
    if (!stats) throw new Error('Missing index stats.');
    return json(toJson(GetStatsResponseSchema, create(GetStatsResponseSchema, { totalMemes: BigInt(stats.total), totalCategories: stats.categories, availableProfiles: ['keyword'] }), JSON_OPTIONS));
  }
  const id = path.slice('/agent/v1/memes/'.length);
  const row = await env.DB.prepare('SELECT meme_json FROM memes WHERE id=?').bind(id).first<{ meme_json: string }>();
  if (!row) throw new HttpError(404, 'Meme not found.');
  return json(toJson(GetMemeResponseSchema, create(GetMemeResponseSchema, { meme: publicMeme(row.meme_json, imageRoot(env.IMAGE_BASE_URL)) }), JSON_OPTIONS));
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) return json({ error: 'Legacy API retired.' }, 410);
    if (env.AGENT_API_ENABLED !== 'true') return json({ error: 'Agent API paused.' }, 410);
    const path = url.pathname;
    const expected = path === '/agent/v1/search' ? 'POST' :
      ['/agent/v1/stats', '/agent/v1/categories'].includes(path) ||
      path.startsWith('/agent/v1/memes/') && ID.test(path.slice('/agent/v1/memes/'.length)) ? 'GET' : '';
    if (!expected || url.search) return json({ error: 'Route not found.' }, 404);
    if (request.method !== expected) return json({ error: 'Method not allowed.' }, 405);
    // CLI-only API. Reject browser origins, including cached responses.
    if (request.headers.has('origin')) return json({ error: 'Browser access disabled.' }, 403);
    let reservation: Awaited<ReturnType<typeof admit>> | undefined;
    let backendFailed = false;
    try {
      const limited = await env.EMOMO_RATE_LIMITER.limit({ key: request.headers.get('cf-connecting-ip') || 'unknown' });
      if (!limited.success) {
        const response = json({ error: 'Rate limited.' }, 429);
        response.headers.set('retry-after', '60');
        return response;
      }
      const op = path === '/agent/v1/search' ? 'search' : 'read';
      const identity = await authenticate(request, env.ACCESS_KEYS_JSON, op, env.ACCOUNT_STORE);
      if (path === '/agent/v1/search') {
        const denied = await enforceInterval(request, env.PER_IP_LIMITER);
        if (denied) return denied;
      }
      reservation = await admit(env, op, identity);
      // Query text is not put in cache URLs or logs. Bound before hashing.
      const content = expected === 'POST' ? await body(request) : '';
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`keyword-groups-v2\n${env.IMAGE_BASE_URL}\n${path}\n${content}`));
      const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      const key = new Request(`${url.origin}/__emomo-cache/${hash}`);
      const cached = await caches.default.match(key);
      if (cached) {
        const out = uncached(cached);
        if (op === 'search' && out.status === 200) reportProductUsage(ctx, env.ACCOUNT_STORE, identity, 'search');
        return out;
      }
      const response = expected === 'POST' ? await searchContent(content, env) : await serveRead(path, env);
      if (response.ok) ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => { console.warn(JSON.stringify({ event: 'cache_write_failed' })); }));
      const out = uncached(response);
      if (op === 'search' && out.status === 200) reportProductUsage(ctx, env.ACCOUNT_STORE, identity, 'search');
      return out;
    } catch (error) {
      if (error instanceof AccessError) return accessError(error);
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      backendFailed = !!reservation;
      console.error(JSON.stringify({ event: 'index_unavailable' }));
      return json({ error: 'Text index unavailable; no fallback service is called.' }, 503);
    } finally {
      if (reservation) ctx.waitUntil(reservation.finish(backendFailed).catch(() => console.warn(JSON.stringify({ event: 'admission_finish_failed' }))));
    }
  },
} satisfies ExportedHandler<Env>;
