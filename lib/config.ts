/**
 * Per-environment settings. One stack, two shapes: `dev` is cheap and single-AZ-ish; `prod` trades money
 * for resilience (more NAT, more tasks, more DB headroom, a higher rate-limit ceiling). Select with
 * `-c env=dev|prod` (default `dev`). The free network-only path still works with `-c natGateways=0`.
 */
export interface EnvConfig {
  /** NAT gateways: 1 (dev, cheap) vs one-per-AZ (prod, HA). */
  readonly natGateways: number;
  /** Fargate task copies. */
  readonly desiredCount: number;
  /** Aurora Serverless v2 ceiling (ACU). */
  readonly dbMaxCapacity: number;
  /** WAF requests per 5 min per IP before blocking. */
  readonly rateLimitPer5Min: number;
}

export const environments: Record<string, EnvConfig> = {
  dev: { natGateways: 1, desiredCount: 1, dbMaxCapacity: 1, rateLimitPer5Min: 1000 },
  prod: { natGateways: 2, desiredCount: 2, dbMaxCapacity: 4, rateLimitPer5Min: 2000 },
};

/** Resolve the env name (default `dev`) to its config, or fail loudly on an unknown name. */
export function resolveEnv(name: string | undefined): { name: string; config: EnvConfig } {
  const envName = name ?? "dev";
  const config = environments[envName];
  if (!config) {
    const known = Object.keys(environments).join(", ");
    throw new Error(`Unknown environment "${envName}". Use one of: ${known} (via -c env=<name>).`);
  }
  return { name: envName, config };
}
