import { applyLibraryMigrations } from './library-migrations.js';
import { admission, bindings, policies, token } from './access-fixture.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare, Response as MFResponse } from 'miniflare';
import { indexRow, importSQL } from '../src/metadata.js';
import { buildProductUsageTarget, reportProductUsage } from '../src/product-usage.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=', 'base64');
const PNG_HASH = createHash('sha256').update(PNG).digest('hex');
const IMAGE_KEY = `collections/reviewed/${PNG_HASH}.png`;
const TAKEDOWN_HASH = 'b'.repeat(64);
const TAKEDOWN_KEY = `collections/reviewed/${TAKEDOWN_HASH}.png`;
const WEB_ACCOUNT_ID = '0123456789abcdef01234567';
const WEB_TOKEN_1 = `emomo_web-${WEB_ACCOUNT_ID}-1111111111111111_${'1'.repeat(64)}`;
const WEB_TOKEN_2 = `emomo_web-${WEB_ACCOUNT_ID}-2222222222222222_${'2'.repeat(64)}`;
const WEB_TOKEN_INVALID = `emomo_web-${WEB_ACCOUNT_ID}-3333333333333333_${'3'.repeat(64)}`;

const apiBundle = await build({
  entryPoints: ['src/index.ts'],
  write: false,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  external: ['cloudflare:workers'],
});

const downloadBundle = await build({
  entryPoints: ['src/download.ts'],
  write: false,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  external: ['cloudflare:workers'],
});

// Test-only Account DO variants simulating emomo-official in real workerd.
const accountWorkerScript = `
import { DurableObject } from 'cloudflare:workers';
const VALID_TOKENS = new Set(${JSON.stringify([WEB_TOKEN_1, WEB_TOKEN_2])});

export class Account extends DurableObject {
  async authenticate(token) {
    return VALID_TOKENS.has(token);
  }
  async recordProductUsage(event) {
    const events = (await this.ctx.storage.get('events')) ?? [];
    events.push(event);
    await this.ctx.storage.put('events', events);
  }
  async readEvents() {
    return (await this.ctx.storage.get('events')) ?? [];
  }
}

export class LegacyAccount extends DurableObject {
  async authenticate(token) {
    return VALID_TOKENS.has(token);
  }
}

export class FailingAccount extends DurableObject {
  async authenticate(token) {
    return VALID_TOKENS.has(token);
  }
  async recordProductUsage(event) {
    const attempts = ((await this.ctx.storage.get('attempts')) ?? 0) + 1;
    await this.ctx.storage.put('attempts', attempts);
    throw new Error('receiver failure');
  }
  async readAttempts() {
    return (await this.ctx.storage.get('attempts')) ?? 0;
  }
}

export class SlowAccount extends DurableObject {
  async authenticate(token) {
    return VALID_TOKENS.has(token);
  }
  async recordProductUsage(event) {
    await new Promise(resolve => setTimeout(resolve, 400));
    const events = (await this.ctx.storage.get('events')) ?? [];
    events.push(event);
    await this.ctx.storage.put('events', events);
  }
  async readEvents() {
    return (await this.ctx.storage.get('events')) ?? [];
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const name = url.searchParams.get('name');
    const action = url.searchParams.get('action') || 'readEvents';
    const stub = env.ACCOUNT_STORE.getByName(name);
    return Response.json(await stub[action]());
  },
};
`;

type MiniflareWorkerFetch = { fetch: Miniflare['dispatchFetch'] };

async function startStack(options: {
  accountClass?: 'Account' | 'LegacyAccount' | 'FailingAccount' | 'SlowAccount' | null;
  globalLimits?: typeof policies;
  onOutbound?: () => void;
}) {
  const { accountClass = 'Account', globalLimits = policies, onOutbound } = options;
  const workerBindings = {
    ...bindings,
    GLOBAL_LIMITS_JSON: JSON.stringify(globalLimits),
    AGENT_API_ENABLED: 'true',
    IMAGE_BASE_URL: 'https://images.test',
  };
  const accountBinding = accountClass
    ? { ACCOUNT_STORE: { className: accountClass, scriptName: 'accounts', useSQLite: true } }
    : {};
  const outboundService = () => {
    onOutbound?.();
    return new MFResponse('Outbound HTTP forbidden', { status: 502 });
  };
  const workers: NonNullable<ConstructorParameters<typeof Miniflare>[0]['workers']> = [
    {
      name: 'api',
      modules: true,
      script: apiBundle.outputFiles[0].text,
      compatibilityDate: '2026-07-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: workerBindings,
      d1Databases: { DB: 'usage-index' },
      durableObjects: {
        ...admission,
        ...accountBinding,
        PER_IP_LIMITER: { className: 'PerIpLimiter', useSQLite: true },
      },
      ratelimits: { EMOMO_RATE_LIMITER: { namespace_id: '1920', simple: { limit: 1000, period: 60 } } },
      outboundService,
    },
    {
      name: 'images',
      modules: true,
      script: downloadBundle.outputFiles[0].text,
      compatibilityDate: '2026-07-30',
      compatibilityFlags: ['nodejs_compat'],
      bindings: workerBindings,
      d1Databases: { DB: 'usage-index' },
      r2Buckets: { IMAGES: 'usage-images' },
      durableObjects: {
        ...accountBinding,
        ADMISSION: { className: 'Admission', scriptName: 'api', useSQLite: true },
        DOWNLOAD_IP_LIMITER: { className: 'PerIpLimiter', useSQLite: true },
      },
      ratelimits: { DOWNLOAD_RATE_LIMITER: { namespace_id: '1921', simple: { limit: 1000, period: 60 } } },
      outboundService,
    },
  ];
  if (accountClass) {
    workers.unshift({
      name: 'accounts',
      modules: true,
      script: accountWorkerScript,
      compatibilityDate: '2026-07-30',
      compatibilityFlags: ['nodejs_compat'],
      durableObjects: {
        ACCOUNT_STORE: { className: accountClass, useSQLite: true },
      },
      outboundService,
    });
  }
  const mf = new Miniflare({ workers });
  try {
    const db = await mf.getD1Database('DB', 'api');
    await applyLibraryMigrations(db);
    await db.batch([
      db.prepare(importSQL(indexRow({
        meme: { id: 'cat-1', storage_key: IMAGE_KEY, image_info: { width: 1, height: 1, format: 2 }, category: 'reaction' },
        annotation: { meme_id: 'cat-1', description: '一只猫咪露出无语嫌弃的表情', ocr_text: '' },
      }))),
      db.prepare('INSERT INTO library_takedowns (sha256, targets) VALUES (?, ?)')
        .bind(TAKEDOWN_HASH, JSON.stringify([TAKEDOWN_KEY])),
    ]);
    const r2 = await mf.getR2Bucket('IMAGES', 'images') as unknown as R2Bucket;
    await r2.put(IMAGE_KEY, new Uint8Array(PNG));
    await r2.put(TAKEDOWN_KEY, new Uint8Array(PNG));
    const api = await mf.getWorker('api') as unknown as MiniflareWorkerFetch;
    const images = await mf.getWorker('images') as unknown as MiniflareWorkerFetch;
    const accounts = accountClass ? await mf.getWorker('accounts') as unknown as MiniflareWorkerFetch : null;
    const inspect = async <T>(name: string, action = 'readEvents'): Promise<T> => {
      assert.ok(accounts);
      const response = await accounts.fetch(`https://accounts.test/?name=${encodeURIComponent(name)}&action=${encodeURIComponent(action)}`);
      assert.equal(response.status, 200);
      return response.json() as Promise<T>;
    };
    return { mf, db, api, images, inspect };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

async function waitForCount<T>(read: () => Promise<T[]>, expected: number, timeoutMs = 1500): Promise<T[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const items = await read();
    if (items.length >= expected || Date.now() >= deadline) return items;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('buildProductUsageTarget and reportProductUsage enforce contract, isolation, and bounded timeout', async () => {
  const webTarget = buildProductUsageTarget({ id: `web/${WEB_ACCOUNT_ID}` }, 'search', 1700000000000);
  assert.deepEqual(webTarget, {
    name: `user/${WEB_ACCOUNT_ID}`,
    event: { v: 1, kind: 'search', atMs: 1700000000000 },
  });
  assert.equal('operator' in webTarget.event, false);

  const opTarget = buildProductUsageTarget({ id: 'op-secret-name' }, 'download', 1700000000001);
  assert.deepEqual(opTarget, {
    name: 'analytics/operator/v1',
    event: { v: 1, kind: 'download', atMs: 1700000000001, operator: true },
  });
  assert.equal(JSON.stringify(opTarget).includes('op-secret-name'), false);

  assert.equal(buildProductUsageTarget({ id: '' }, 'search', 1700000000000), null);
  assert.equal(buildProductUsageTarget({ id: 'op-1' }, 'read' as never, 1700000000000), null);
  assert.equal(buildProductUsageTarget({ id: 'op-1' }, 'search', 0), null);

  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil(p: Promise<unknown>) { pending.push(p); } } as unknown as ExecutionContext;

  // Synchronous throw in getByName is caught and never propagates.
  reportProductUsage(ctx, { getByName() { throw new Error('boom'); } } as unknown as DurableObjectNamespace, { id: 'op-1' }, 'search');
  assert.equal(pending.length, 0);

  // Stub without recordProductUsage is safely ignored.
  reportProductUsage(ctx, { getByName: () => ({ authenticate: async () => true }) } as unknown as DurableObjectNamespace, { id: 'op-1' }, 'search');
  assert.equal(pending.length, 0);

  // Synchronous throw inside recordProductUsage is isolated inside waitUntil without retrying.
  let syncCalls = 0;
  reportProductUsage(ctx, {
    getByName: () => ({
      authenticate: async () => true,
      recordProductUsage() { syncCalls++; throw new Error('sync fail'); },
    }),
  } as unknown as DurableObjectNamespace, { id: 'op-1' }, 'download');
  assert.equal(pending.length, 1);
  await Promise.all(pending.splice(0));
  assert.equal(syncCalls, 1);

  // Hung RPC settles within bounded timeoutMs and suppresses later rejections.
  let rejectLater: ((err: Error) => void) | undefined;
  const started = Date.now();
  reportProductUsage(ctx, {
    getByName: () => ({
      authenticate: async () => true,
      recordProductUsage: () => new Promise<void>((_, reject) => { rejectLater = reject; }),
    }),
  } as unknown as DurableObjectNamespace, { id: `web/${WEB_ACCOUNT_ID}` }, 'search', 40);
  await Promise.all(pending.splice(0));
  assert.ok(Date.now() - started < 400);
  rejectLater?.(new Error('late failure'));
  await new Promise(resolve => setTimeout(resolve, 10));
});

test('real workerd reports eligible web multi-key and operator usage accurately and excludes non-eligible traffic', async () => {
  let outboundCalls = 0;
  const stack = await startStack({ accountClass: 'Account', onOutbound: () => { outboundCalls++; } });
  let ipCounter = 1;
  const nextIp = () => `198.51.100.${ipCounter++}`;
  try {
    const startedMs = Date.now();

    // 1. Web key #1: POST /agent/v1/search 200 (cache miss) + GET /agent/v1/memes/cat-1 200 (detail excluded).
    const detail200 = await stack.api.fetch('https://api.test/agent/v1/memes/cat-1', {
      headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() },
    });
    assert.equal(detail200.status, 200);

    const search1 = await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() },
      body: JSON.stringify({ query: '猫' }),
    });
    assert.equal(search1.status, 200);
    assert.equal(search1.headers.get('cache-control'), 'no-store');
    assert.equal((await search1.json() as { total: number }).total, 1);

    // Mutate D1 after warming cache to prove the second request truly hits caches.default.
    await stack.db.prepare('DELETE FROM memes WHERE id = ?').bind('cat-1').run();

    // Immediate second search under same web account (second key) hits per-account 1s rate limit (429, excluded).
    const rateLimitedWeb = await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${WEB_TOKEN_2}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() },
      body: JSON.stringify({ query: '猫' }),
    });
    assert.equal(rateLimitedWeb.status, 429);

    // 2. Web key #2 (same web account): POST /agent/v1/search 200 (cache hit).
    await new Promise(resolve => setTimeout(resolve, 1050));
    const search2 = await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${WEB_TOKEN_2}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() },
      body: JSON.stringify({ query: '猫' }),
    });
    assert.equal(search2.status, 200);
    assert.equal(search2.headers.get('cache-control'), 'no-store');
    assert.equal((await search2.json() as { total: number }).total, 1);

    // 3. Web key #2: POST /agent/v1/search 200 (empty result).
    await new Promise(resolve => setTimeout(resolve, 1050));
    const searchEmpty = await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${WEB_TOKEN_2}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() },
      body: JSON.stringify({ query: '完全不存在的词' }),
    });
    assert.equal(searchEmpty.status, 200);
    assert.equal((await searchEmpty.json() as { total: number }).total, 0);

    // 4. Web key #1: GET formal original image 200 (bytes intact).
    const dlWeb = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() },
    });
    assert.equal(dlWeb.status, 200);
    assert.equal(dlWeb.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await dlWeb.arrayBuffer()), PNG);

    // 5. Excluded web traffic: HEAD 200, stats (doctor) 200, categories 200, detail 200/404, invalid/error/rate-limit routes.
    await new Promise(resolve => setTimeout(resolve, 1050));
    const headWeb = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() },
    });
    assert.equal(headWeb.status, 200);
    assert.equal((await headWeb.arrayBuffer()).byteLength, 0);

    assert.equal((await stack.api.fetch('https://api.test/agent/v1/stats', { headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() } })).status, 200);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/categories', { headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() } })).status, 200);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/memes/missing-1', { headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() } })).status, 404);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', { method: 'GET', headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() } })).status, 405);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', { method: 'POST', headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'content-type': 'application/json', origin: 'https://evil.test', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ query: '猫' }) })).status, 403);
    assert.equal((await stack.api.fetch('https://api.test/api/v1/search', { method: 'POST', headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ query: '猫' }) })).status, 410);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', { method: 'POST', headers: { authorization: `Bearer ${WEB_TOKEN_INVALID}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ query: '猫' }) })).status, 401);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', { method: 'POST', headers: { authorization: `Bearer ${token(10)}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() }, body: JSON.stringify({ query: '' }) })).status, 400);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', { method: 'POST', headers: { authorization: `Bearer ${token(11)}`, 'content-type': 'text/plain', 'cf-connecting-ip': nextIp() }, body: 'x' })).status, 415);
    assert.equal((await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, { method: 'GET', headers: { authorization: `Bearer ${token(12)}`, range: 'bytes=0-1', 'cf-connecting-ip': nextIp() } })).status, 416);
    assert.equal((await stack.images.fetch(`https://images.test/${TAKEDOWN_KEY}`, { method: 'GET', headers: { authorization: `Bearer ${token(13)}`, 'cf-connecting-ip': nextIp() } })).status, 404);
    assert.equal((await stack.images.fetch(`https://images.test/collections/reviewed/${'0'.repeat(64)}.png`, { method: 'GET', headers: { authorization: `Bearer ${token(14)}`, 'cf-connecting-ip': nextIp() } })).status, 404);
    assert.equal((await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, { method: 'POST', headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': nextIp() } })).status, 405);
    assert.equal((await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, { method: 'GET', headers: { authorization: `Bearer ${WEB_TOKEN_INVALID}`, 'cf-connecting-ip': nextIp() } })).status, 401);

    // 503 (e.g. missing cf-connecting-ip on download -> 503) is excluded.
    // Simulate 503 on search by dropping the FTS table after cache/read tests.
    await stack.db.prepare('DROP TABLE meme_fts').run();
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${token(15)}`, 'content-type': 'application/json', 'cf-connecting-ip': nextIp() },
      body: JSON.stringify({ query: '未缓存触发503' }),
    })).status, 503);

    // Rate-limited second search within 1s from same IP is excluded.
    const sameIp = nextIp();
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${token(0)}`, 'content-type': 'application/json', 'cf-connecting-ip': sameIp },
      body: JSON.stringify({ query: '猫' }),
    })).status, 200);
    assert.equal((await stack.api.fetch('https://api.test/agent/v1/search', {
      method: 'POST',
      headers: { authorization: `Bearer ${token(1)}`, 'content-type': 'application/json', 'cf-connecting-ip': sameIp },
      body: JSON.stringify({ query: '猫' }),
    })).status, 429);

    // Operator key #1 download GET 200 + HEAD 200 (HEAD excluded).
    const dlOp = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token(1)}`, 'cf-connecting-ip': nextIp() },
    });
    assert.equal(dlOp.status, 200);
    assert.deepEqual(Buffer.from(await dlOp.arrayBuffer()), PNG);
    assert.equal((await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${token(2)}`, 'cf-connecting-ip': nextIp() },
    })).status, 200);

    const finishedMs = Date.now() + 1000;

    // Verify web account events: 3 searches (miss + cache hit + empty) + 1 download.
    const webEvents = await waitForCount(() => stack.inspect<Record<string, unknown>[]>(`user/${WEB_ACCOUNT_ID}`), 4);
    assert.equal(webEvents.length, 4);
    assert.deepEqual(webEvents.map(e => e.kind), ['search', 'search', 'search', 'download']);
    for (const event of webEvents) {
      assert.deepEqual(Object.keys(event).sort(), ['atMs', 'kind', 'v']);
      assert.equal(event.v, 1);
      assert.equal('operator' in event, false);
      assert.ok(typeof event.atMs === 'number' && Number.isSafeInteger(event.atMs));
      assert.ok(event.atMs >= startedMs && event.atMs <= finishedMs);
    }

    // Verify operator events: 1 search (token 0) + 1 download (token 1), fixed object, no operator ID.
    const opEvents = await waitForCount(() => stack.inspect<Record<string, unknown>[]>('analytics/operator/v1'), 2);
    assert.equal(opEvents.length, 2);
    assert.deepEqual(opEvents.map(e => e.kind), ['search', 'download']);
    for (const event of opEvents) {
      assert.deepEqual(Object.keys(event).sort(), ['atMs', 'kind', 'operator', 'v']);
      assert.equal(event.v, 1);
      assert.equal(event.operator, true);
      assert.ok(typeof event.atMs === 'number' && Number.isSafeInteger(event.atMs));
      assert.ok(event.atMs >= startedMs && event.atMs <= finishedMs);
      const serialized = JSON.stringify(event);
      assert.equal(serialized.includes('test-0'), false);
      assert.equal(serialized.includes('test-1'), false);
    }

    assert.equal(outboundCalls, 0);
  } finally {
    await stack.mf.dispose();
  }
});

test('un-upgraded, failing, slow, and missing ACCOUNT_STORE receivers never break responses, cache, or admission release', async () => {
  const tightLimits = Object.fromEntries(
    ['search', 'read', 'download'].map(op => [op, { perSecond: 100, perDay: 100, inFlight: 1, failures: 1, cooldownSeconds: 30 }]),
  ) as typeof policies;

  // 1. LegacyAccount DO without recordProductUsage method.
  {
    let outbound = 0;
    const stack = await startStack({ accountClass: 'LegacyAccount', globalLimits: tightLimits, onOutbound: () => { outbound++; } });
    try {
      const s1 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.10' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s1.status, 200);
      assert.equal((await s1.json() as { total: number }).total, 1);

      // Delete D1 row, verify cache hit still works and inFlight=1 lease was released.
      await stack.db.prepare('DELETE FROM memes WHERE id = ?').bind('cat-1').run();
      const s2 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${token(0)}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.11' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s2.status, 200);
      assert.equal((await s2.json() as { total: number }).total, 1);

      // Consecutive downloads under inFlight=1 prove lease release is preserved.
      for (const [auth, ip] of [[WEB_TOKEN_2, '198.51.100.12'], [token(1), '198.51.100.13']]) {
        const dl = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
          headers: { authorization: `Bearer ${auth}`, 'cf-connecting-ip': ip },
        });
        assert.equal(dl.status, 200);
        assert.deepEqual(Buffer.from(await dl.arrayBuffer()), PNG);
      }
      assert.equal(outbound, 0);
    } finally {
      await stack.mf.dispose();
    }
  }

  // 2. FailingAccount DO throws on recordProductUsage: no retries, responses/cache/leases intact.
  {
    let outbound = 0;
    const stack = await startStack({ accountClass: 'FailingAccount', globalLimits: tightLimits, onOutbound: () => { outbound++; } });
    try {
      const s1 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.20' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s1.status, 200);
      const s2 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${token(0)}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.21' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s2.status, 200);
      const d1 = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
        headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'cf-connecting-ip': '198.51.100.22' },
      });
      assert.equal(d1.status, 200);
      assert.deepEqual(Buffer.from(await d1.arrayBuffer()), PNG);
      const d2 = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
        headers: { authorization: `Bearer ${token(1)}`, 'cf-connecting-ip': '198.51.100.23' },
      });
      assert.equal(d2.status, 200);
      assert.deepEqual(Buffer.from(await d2.arrayBuffer()), PNG);

      // Give waitUntil time to complete and confirm no automatic retries occurred.
      const deadline = Date.now() + 1500;
      let webAttempts = 0;
      let opAttempts = 0;
      while (Date.now() < deadline) {
        webAttempts = await stack.inspect<number>(`user/${WEB_ACCOUNT_ID}`, 'readAttempts');
        opAttempts = await stack.inspect<number>('analytics/operator/v1', 'readAttempts');
        if (webAttempts >= 2 && opAttempts >= 2) break;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.equal(webAttempts, 2);
      assert.equal(opAttempts, 2);
      assert.equal(outbound, 0);
    } finally {
      await stack.mf.dispose();
    }
  }

  // 3. SlowAccount DO (400ms delay) does not block HTTP responses or admission lease release.
  {
    const stack = await startStack({ accountClass: 'SlowAccount', globalLimits: tightLimits });
    try {
      const started = Date.now();
      const s1 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${WEB_TOKEN_1}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.30' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s1.status, 200);
      // Immediately send a second search under inFlight=1 before the 400ms usage RPC finishes.
      const s2 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${token(0)}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.31' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s2.status, 200);
      assert.ok(Date.now() - started < 350, 'responses and admission release must not wait for slow usage RPC');
    } finally {
      await stack.mf.dispose();
    }
  }

  // 4. Missing ACCOUNT_STORE binding still serves operator search and download cleanly.
  {
    const stack = await startStack({ accountClass: null, globalLimits: tightLimits });
    try {
      const s1 = await stack.api.fetch('https://api.test/agent/v1/search', {
        method: 'POST',
        headers: { authorization: `Bearer ${token(0)}`, 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.40' },
        body: JSON.stringify({ query: '猫' }),
      });
      assert.equal(s1.status, 200);
      const d1 = await stack.images.fetch(`https://images.test/${IMAGE_KEY}`, {
        headers: { authorization: `Bearer ${token(0)}`, 'cf-connecting-ip': '198.51.100.41' },
      });
      assert.equal(d1.status, 200);
      assert.deepEqual(Buffer.from(await d1.arrayBuffer()), PNG);
    } finally {
      await stack.mf.dispose();
    }
  }
});
