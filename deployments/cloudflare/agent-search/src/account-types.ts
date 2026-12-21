export type ProductUsageKind = 'search' | 'download';
export type ProductUsageEvent =
  | { v: 1; kind: ProductUsageKind; atMs: number }
  | { v: 1; kind: ProductUsageKind; atMs: number; operator: true };
export type AccountAuthority = {
  authenticate(token: string): Promise<boolean>;
  recordProductUsage?(event: ProductUsageEvent): Promise<void>;
};
export type AccountNamespace = { getByName(name: string): AccountAuthority };
