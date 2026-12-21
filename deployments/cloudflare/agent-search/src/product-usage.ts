import type { AccountNamespace, ProductUsageEvent, ProductUsageKind } from './account-types.js';

const WEB_IDENTITY = /^web\/([a-f0-9]{24})$/;
const OPERATOR_ANALYTICS_OBJECT = 'analytics/operator/v1';
const REPORT_TIMEOUT_MS = 2_000;

export function buildProductUsageTarget(
  identity: { id: string },
  kind: ProductUsageKind,
  atMs = Date.now(),
): { name: string; event: ProductUsageEvent } | null {
  if (!identity?.id || (kind !== 'search' && kind !== 'download')) return null;
  if (!Number.isSafeInteger(atMs) || atMs <= 0) return null;
  const web = WEB_IDENTITY.exec(identity.id);
  if (web) {
    return { name: `user/${web[1]}`, event: { v: 1, kind, atMs } };
  }
  return { name: OPERATOR_ANALYTICS_OBJECT, event: { v: 1, kind, atMs, operator: true } };
}

export function reportProductUsage(
  ctx: ExecutionContext,
  accounts: DurableObjectNamespace | undefined,
  identity: { id: string },
  kind: ProductUsageKind,
  timeoutMs = REPORT_TIMEOUT_MS,
): void {
  if (!accounts) return;
  const target = buildProductUsageTarget(identity, kind, Date.now());
  if (!target) return;
  try {
    const authority = accounts as unknown as AccountNamespace;
    const stub = authority.getByName(target.name);
    if (typeof stub?.recordProductUsage !== 'function') return;
    const call = Promise.resolve().then(() => stub.recordProductUsage!(target.event));
    // Suppress unhandled rejections if the RPC settles after the timeout wins.
    void call.catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const bounded = Promise.race([
      call,
      new Promise<void>(resolve => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, timeoutMs);
      }),
    ])
      .then(() => {
        if (timedOut) console.warn(JSON.stringify({ event: 'product_usage_report_timeout', kind }));
      })
      .catch(() => {
        console.warn(JSON.stringify({ event: 'product_usage_report_failed', kind }));
      })
      .finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
    ctx.waitUntil(bounded);
  } catch {
    console.warn(JSON.stringify({ event: 'product_usage_report_failed', kind }));
  }
}
