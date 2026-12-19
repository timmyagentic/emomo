import { applyLibraryMigrations } from './library-migrations.js';
import { authorizedFetch, bindings, admission, downloadEntry } from './access-fixture.js';
// @ts-expect-error Shared dependency-free development environment helper.
import { developmentEnv } from '../../../../scripts/dev.mjs';
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { Miniflare, Response as MFResponse } from 'miniflare';
import type { JsonValue } from '@bufbuild/protobuf';
import { indexRow, importSQL } from '../src/metadata.js';

const execute = promisify(execFile);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64');
const cli = fileURLToPath(new URL('../../../../cli/', import.meta.url).href);
let mf: Miniflare;
let temporary: string;
let script: string;
let outboundCalls = 0;
let bundleInputs: string[];
const options = (enabled: string, imageBase = 'https://r2.emomo.net') => ({
  modules: true,
  script,
  // Latest stable v4 local workerd date; deployment config keeps today's date.
  compatibilityDate: '2026-07-30',
  compatibilityFlags: ['nodejs_compat'],
  bindings: { ...bindings, AGENT_API_ENABLED: enabled, IMAGE_BASE_URL: imageBase },
  d1Databases: { DB: 'local-index' },
  durableObjects: { ...admission, PER_IP_LIMITER: { className: 'PerIpLimiter', useSQLite: true } },
  ratelimits: { EMOMO_RATE_LIMITER: { namespace_id: '1002', simple: { limit: 30, period: 60 as const } } },
  // Block every external HTTP request and prove success without one.
  outboundService: () => { outboundCalls++; return new MFResponse('External HTTP forbidden in this test', { status: 502 }); },
});

before(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'emomo-d1-'));
  const bundle = await build({ entryPoints: ['src/index.ts'], write: false, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', metafile: true, external: ['cloudflare:workers'] });
  script = bundle.outputFiles[0].text;
  bundleInputs = Object.keys(bundle.metafile!.inputs);
  mf = new Miniflare(options('true'));
  const db = await mf.getD1Database('DB');
  await applyLibraryMigrations(db);
  const samples: JsonValue[] = [
    { meme: { id: 'cat-1', storage_key: 'cat-1.png', image_info: { width: 1, height: 1, format: 2 }, category: 'reaction' }, annotation: { meme_id: 'cat-1', description: '一只猫咪露出无语嫌弃的表情', ocr_text: '' } },
    { meme: { id: 'boss-1', storage_key: 'boss-1.png', tags: ['boss'], category: 'work' }, annotation: { meme_id: 'boss-1', description: '狗头礼貌微笑', ocr_text: '谢谢老板' } },
    { meme: { id: 'meeting-1', storage_key: 'meeting-1.png', category: 'work' }, annotation: { meme_id: 'meeting-1', description: '一只狗头正在开会', ocr_text: '我想下班' } },
    { meme: { id: 'unknown-1', storage_key: 'unknown-1.png', tags: ['unknown'] } },
    { meme: { id: 'english-1', storage_key: 'english-1.png', category: 'reaction' }, annotation: { meme_id: 'english-1', description: 'dog rolls its eyes', ocr_text: '' } },
  ];
  await db.batch(samples.map(sample => db.prepare(importSQL(indexRow(sample)))));
});
after(async () => { await mf?.dispose(); await rm(temporary, { recursive: true, force: true }); });

let clientIP = 1;
const request = (path: string, body?: object) => authorizedFetch(mf, `https://emomo.test${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': `192.0.2.${clientIP++}` },
  body: body ? JSON.stringify(body) : undefined,
});

test('real local D1 finds Chinese bigrams, OCR, single characters and English without external HTTP', async () => {
  for (const [query, id] of [['无语', 'cat-1'], ['猫', 'cat-1'], ['谢谢老板', 'boss-1'], ['下班', 'meeting-1'], ['ＢＯＳＳ', 'boss-1'], ['rolls eyes', 'english-1']]) {
    const response = await request('/agent/v1/search', { query });
    assert.equal(response.status, 200);
    const data = JSON.parse(await response.text());
    assert.equal(data.results[0].meme.id, id);
    assert.equal(data.profile, 'keyword');
    assert.equal(data.expanded_query, '');
    assert.ok(data.results[0].score >= 0 && data.results[0].score <= 1);
    assert.equal(data.results[0].meme.url, `https://r2.emomo.net/${id}.png`);
  }
  assert.equal(outboundCalls, 0);
});

test('filters and empty results never fall back to semantic search; protobuf aliases are accepted', async () => {
  const matched = await request('/agent/v1/search', { query: '猫', topK: 1, textPresence: 3, category: 'reaction', profile: 'keyword' });
  assert.equal((JSON.parse(await matched.text())).total, 1);
  for (const input of [{ query: '猫', category: 'work' }, { query: '猫', text_presence: 2 }, { query: '扶额' }]) {
    const response = await request('/agent/v1/search', input);
    assert.equal(response.status, 200);
    assert.equal((JSON.parse(await response.text())).total, 0);
  }
  const unknown = await request('/agent/v1/search', { query: 'unknown', text_presence: 1 });
  assert.equal((JSON.parse(await unknown.text())).total, 1);
  assert.equal(outboundCalls, 0);
});

test('detail/categories/stats use canonical metadata only, and legacy/bulk/browser routes remain closed', async () => {
  const detail = await request('/agent/v1/memes/cat-1');
  assert.equal(detail.status, 200);
  assert.equal((JSON.parse(await detail.text())).meme.image_info.format, 2);
  const stats = await request('/agent/v1/stats');
  assert.equal((JSON.parse(await stats.text())).total_memes, '5');
  const categories = await request('/agent/v1/categories');
  assert.deepEqual((JSON.parse(await categories.text())).categories, ['reaction', 'work']);
  for (const path of ['/api/v1/search', '/api/v1/memes']) assert.equal((await request(path)).status, 410);
  for (const path of ['/agent/v1/memes', '/agent/v1/search/stream', '/health', '/agent/v1/memes/cat%2D1', '/agent/v1/stats?admin=1']) assert.equal((await request(path)).status, 404);
  assert.equal((await request('/agent/v1/search')).status, 405);
  assert.equal((await request('/agent/v1/memes/missing')).status, 404);
  assert.equal((await authorizedFetch(mf, 'https://emomo.test/agent/v1/stats', { headers: { origin: 'https://emomo.net' } })).status, 403);
  assert.equal(outboundCalls, 0);
});

test('bounds, unknown profiles, malformed bodies and query operators cannot bypass the text-only service', async () => {
  for (const input of [{ query: '' }, { query: '猫', top_k: 0 }, { query: '猫', top_k: 101 }, { query: '猫', top_k: 1.5 }, { query: '猫', text_presence: 9 }, { query: '猫', profile: 'qwen3vl' }, { query: '猫', collection: 'image_vectors' }, { query: '* NEAR()' }, { query: '猫'.repeat(161) }, { query: '猫', unknown: 'value' }]) {
    // NEAR is tokenized as a literal word, so this input is valid and empty.
    const response = await request('/agent/v1/search', input);
    assert.equal(response.status, input.query === '* NEAR()' ? 200 : 400);
  }
  for (const [body, type, status] of [['{', 'application/json', 400], ['x', 'text/plain', 415], ['x'.repeat(8193), 'application/json', 413]] as const) {
    assert.equal((await authorizedFetch(mf, 'https://emomo.test/agent/v1/search', { method: 'POST', headers: { 'content-type': type, 'cf-connecting-ip': `192.0.2.${clientIP++}` }, body })).status, status);
  }
  assert.equal(outboundCalls, 0);
});

test('offline upserts update the FTS index and quote apostrophes as data', async () => {
  const db = await mf.getD1Database('DB');
  const row = indexRow({ meme: { id: 'unknown-1', storage_key: 'unknown-1.png' }, annotation: { meme_id: 'unknown-1', description: "a cat's surprise" } });
  await db.prepare(importSQL(row)).run();
  const newHit = await db.prepare('SELECT COUNT(*) AS hits FROM meme_fts WHERE meme_fts MATCH ?').bind('"surprise"').first('hits');
  const oldHit = await db.prepare('SELECT COUNT(*) AS hits FROM meme_fts WHERE meme_fts MATCH ?').bind('"unknown"').first('hits');
  assert.equal(newHit, 1);
  assert.equal(oldHit, 0);
});

test('disabled and unavailable D1 states do not call any fallback; rate limiter bounds requests', async () => {
  const guarded = new Miniflare({ ...options('false'), ratelimits: { EMOMO_RATE_LIMITER: { namespace_id: '1003', simple: { limit: 2, period: 60 } } } });
  try {
    assert.equal((await authorizedFetch(guarded, 'https://emomo.test/agent/v1/stats')).status, 410);
    await guarded.setOptions({ ...options('true'), ratelimits: { EMOMO_RATE_LIMITER: { namespace_id: '1003', simple: { limit: 2, period: 60 } } } });
    assert.equal((await authorizedFetch(guarded, 'https://emomo.test/agent/v1/stats')).status, 503);
    assert.equal((await authorizedFetch(guarded, 'https://emomo.test/agent/v1/stats')).status, 503);
    const throttled = await authorizedFetch(guarded, 'https://emomo.test/agent/v1/stats');
    assert.equal(throttled.status, 429);
    assert.equal(throttled.headers.get('retry-after'), '60');
  } finally { await guarded.dispose(); }
  assert.equal(outboundCalls, 0);
});

test('actual installed CLI searches local D1, gets real metadata and downloads an image with no Worker outbound HTTP', { timeout: 30000 }, async () => {
  let local: Miniflare;
  const id = createHash('sha256').update(PNG).digest('hex');
  const imageKey = `collections/reviewed/${id}.png`;
  const downloadBundle = await build({ stdin: { contents: downloadEntry, resolveDir: process.cwd() }, write: false, bundle: true, format: 'esm', platform: 'browser', external: ['cloudflare:workers'] });
  const images = new Miniflare({ modules: true, script: downloadBundle.outputFiles[0].text, compatibilityDate: '2026-07-30', d1Databases: { DB: 'download-index' }, r2Buckets: { IMAGES: 'cli-images' }, bindings, durableObjects: { ...admission, DOWNLOAD_IP_LIMITER: { className: 'PerIpLimiter', useSQLite: true } }, ratelimits: { DOWNLOAD_RATE_LIMITER: { namespace_id: '1004', simple: { limit: 30, period: 60 } } } });
  await applyLibraryMigrations(await images.getD1Database('DB'));
  await (await images.getR2Bucket('IMAGES') as unknown as R2Bucket).put(imageKey, new Uint8Array(PNG));
  const server = createServer(async (incoming, outgoing) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
      const response = await authorizedFetch(incoming.url === `/${imageKey}` ? images : local, `${origin}${incoming.url}`, {
        method: incoming.method,
        headers: { 'content-type': incoming.headers['content-type'] || 'application/json', 'cf-connecting-ip': '198.51.100.1' },
        body: incoming.method === 'POST' ? Buffer.concat(chunks) : undefined,
      });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch { outgoing.writeHead(500); outgoing.end('test bridge failed'); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  local = new Miniflare(options('true', origin));
  try {
    const db = await local.getD1Database('DB');
    await applyLibraryMigrations(db);
    await db.prepare(importSQL(indexRow({ meme: { id, storage_key: imageKey, image_info: { width: 1, height: 1, format: 2 } }, annotation: { meme_id: id, description: '一只猫咪露出无语的表情' } }))).run();
    const cleanEnv = developmentEnv(temporary);
    const packed = JSON.parse((await execute('npm', ['pack', '--ignore-scripts', '--pack-destination', temporary, '--json'], { cwd: cli, env: cleanEnv })).stdout)[0];
    const prefix = join(temporary, 'installed');
    await execute('npm', ['install', '--global', '--prefix', prefix, '--ignore-scripts', '--no-audit', '--no-fund', join(temporary, packed.filename)], { env: cleanEnv });
    const binary = join(prefix, 'bin', 'emomo');
    const env = { ...cleanEnv, EMOMO_CONFIG_DIR: join(temporary, 'config'), EMOMO_API_URL: `${origin}/agent/v1`, EMOMO_API_TOKEN: '', CODEX_HOME: join(temporary, 'codex') };
    const invoke = async (args: string[]) => JSON.parse((await execute(binary, args, { env })).stdout);
    const installed = await invoke(['skill', 'install']);
    assert.match(await readFile(join(installed.data.path, 'SKILL.md'), 'utf8'), /keyword|关键词/i);
    const result = await invoke(['search', '无语 猫', '--limit', '3']);
    assert.equal(result.data.results[0].id, id);
    assert.equal((await invoke(['get', id])).data.meme.id, id);
    const image = await invoke(['download', id, '--dir', join(temporary, 'images')]);
    assert.deepEqual(await readFile(image.data.path), PNG);
    await assert.rejects(() => invoke(['download', id, '--dir', join(temporary, 'second-download')]), error => {
      const output = JSON.parse((error as { stdout: string }).stdout);
      assert.equal(output.error.code, 'RATE_LIMITED');
      assert.equal(output.error.retryAfterSeconds, 1);
      return true;
    });
    assert.equal(outboundCalls, 0);
  } finally { server.closeAllConnections(); server.close(); await local.dispose(); await images.dispose(); }
});

test('the bundled dependency graph contains only canonical protobuf and deterministic source modules', () => {
  const shared = new Set(['../../../cli/src/keyword-search.js', '../../../cli/src/refined-vocabulary.js']);
  assert.ok(bundleInputs.every(path => shared.has(path) || path.startsWith('src/') || path.startsWith('gen/') || path.startsWith('node_modules/@bufbuild/protobuf/')));
  assert.equal(outboundCalls, 0);
});

test('reviewed unknown text remains filterable and object stickers require explicit category', async () => {
  const db = await mf.getD1Database('DB');
  await db.batch([
    { meme: { id: 'static-unknown', storage_key: 'u.png', category: 'usable' }, annotation: { meme_id:'static-unknown', description:'测试未知文字状态' }, text_presence:1 },
    { meme: { id: 'object-sticker', storage_key: 'o.png', category: 'object_sticker' }, annotation: { meme_id:'object-sticker', description:'测试物件贴图' }, text_presence:1 },
  ].map(input => db.prepare(importSQL(indexRow(input)))));
  const defaults = await request('/agent/v1/search',{ query:'测试' });
  const defaultIDs=JSON.parse(await defaults.text()).results.map((r: {meme:{id:string}})=>r.meme.id);
  assert.ok(defaultIDs.includes('static-unknown')); assert.ok(!defaultIDs.includes('object-sticker'));
  const objects=await request('/agent/v1/search',{query:'物件',category:'object_sticker'});
  assert.equal(JSON.parse(await objects.text()).results[0].meme.id,'object-sticker');
  const unknown=await request('/agent/v1/search',{query:'未知',text_presence:1});
  assert.equal(JSON.parse(await unknown.text()).results[0].text_presence,1);
  const noText=await request('/agent/v1/search',{query:'未知',text_presence:3});
  assert.equal(JSON.parse(await noText.text()).total,0); assert.equal(outboundCalls,0);
});

test('strict per-IP search interval serializes bursts before shared cache and ignores spoofed forwarding headers', async () => {
  const search = (ip: string, forwarded = '203.0.113.1') => authorizedFetch(mf, 'https://emomo.test/agent/v1/search', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, 'x-forwarded-for': forwarded }, body: JSON.stringify({ query: '猫' }),
  });
  // Warm the shared query cache from a different client first.
  assert.equal((await search('198.51.100.50')).status, 200);
  const burst = await Promise.all(Array.from({ length: 20 }, (_, i) => search('198.51.100.51', `203.0.113.${i}`)));
  assert.equal(burst.filter(r => r.status === 200).length, 1);
  assert.equal(burst.filter(r => r.status === 429).length, 19);
  for (const response of burst) {
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (response.status === 429) assert.equal(response.headers.get('retry-after'), '1');
  }
  assert.equal((await search('198.51.100.52')).status, 200);
  assert.equal((await authorizedFetch(mf, 'https://emomo.test/agent/v1/memes/cat-1', { headers: { 'cf-connecting-ip': '198.51.100.51' } })).status, 200);
  await new Promise(resolve => setTimeout(resolve, 1050));
  assert.equal((await search('198.51.100.51')).status, 200);
});

test('missing trusted identity and missing durable binding fail closed even with cached search results', async () => {
  const init = { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '', 'x-forwarded-for': '198.51.100.60' }, body: JSON.stringify({ query: '猫' }) };
  // Miniflare supplies loopback CF-Connecting-IP automatically; strip it inside a test-only entrypoint.
  const missingIdentityBundle = await build({ stdin: { contents: "import handler from './src/index.ts'; export { PerIpLimiter } from './src/rate-limit.ts'; export { Admission } from './src/access.ts'; export default { fetch(r,e,c) { r = new Request(r); r.headers.delete('cf-connecting-ip'); return handler.fetch(r,e,c); } };", resolveDir: process.cwd() }, write: false, bundle: true, format: 'esm', platform: 'browser', external: ['cloudflare:workers'] });
  const missingIdentity = new Miniflare({ ...options('true'), script: missingIdentityBundle.outputFiles[0].text });
  try { assert.equal((await authorizedFetch(missingIdentity, 'https://emomo.test/agent/v1/search', init)).status, 503); }
  finally { await missingIdentity.dispose(); }
  const broken = new Miniflare({ ...options('true'), durableObjects: {} });
  try {
    assert.equal((await authorizedFetch(broken, 'https://emomo.test/agent/v1/search', { ...init, headers: { ...init.headers, 'cf-connecting-ip': '198.51.100.61' } })).status, 503);
  } finally { await broken.dispose(); }
});

test('warm search cache still requires a valid key', async () => {
  assert.equal((await request('/agent/v1/search', { query: '猫' })).status, 200);
  for (const authorization of ['', 'Bearer invalid']) {
    const denied = await mf.dispatchFetch('https://emomo.test/agent/v1/search', {
      method: 'POST', headers: { authorization, 'content-type': 'application/json', 'cf-connecting-ip': `203.0.113.${clientIP++}` }, body: JSON.stringify({ query: '猫' }),
    });
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get('cache-control'), 'no-store');
  }
});

test('search decodes UTF-8 once and encodes each result path independently', async () => {
  const db = await mf.getD1Database('DB');
  const keys = ['图库/one #1.png', '图库/two ?.png'];
  await db.batch(keys.map((storage_key, i) => db.prepare(importSQL(indexRow({
    meme: { id: 'path-' + i, storage_key }, annotation: { meme_id: 'path-' + i, description: 'pathfixture' },
  })))));
  const json = await (await request('/agent/v1/search', { query: 'pathfixture' })).json() as { results: { meme: { url: string } }[] };
  assert.deepEqual(json.results.map(r => r.meme.url), [
    'https://r2.emomo.net/%E5%9B%BE%E5%BA%93/one%20%231.png',
    'https://r2.emomo.net/%E5%9B%BE%E5%BA%93/two%20%3F.png',
  ]);
  const invalid = await authorizedFetch(mf, 'https://emomo.test/agent/v1/search', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.245' },
    body: Uint8Array.of(0xff),
  });
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /Invalid UTF-8/);
});
