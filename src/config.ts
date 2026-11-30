/** Runtime settings from the environment (port of the oracle's `config.py`, plus the listener). */
export interface Settings {
  readonly testMode: boolean;
  /** Honoured only with test mode, so tokens always expire in a deployment (spec §3.8). */
  readonly clockFixed: Date | null;
  readonly webhookSecretKey: Buffer | null;
  readonly trustedProxies: readonly string[];
  readonly jwtPrivateKeyFile: string | null;
  readonly host: string;
  readonly port: number;
}

export type Env = Readonly<Record<string, string | undefined>>;

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

export function isLoopback(host: string): boolean {
  return LOOPBACK.has(host.toLowerCase()) || /^127\.\d+\.\d+\.\d+$/.test(host);
}

export function settingsFromEnv(env: Env = process.env): Settings {
  const testMode = ['true', '1'].includes((env.AFORO_TEST_MODE ?? '').trim().toLowerCase());
  const fixed = (env.AFORO_CLOCK_FIXED ?? '').trim();
  let clockFixed: Date | null = null;
  if (fixed && testMode) {
    clockFixed = new Date(fixed);
    if (Number.isNaN(clockFixed.getTime())) throw new Error(`AFORO_CLOCK_FIXED is not a timestamp: ${fixed}`);
  } else if (fixed) {
    console.warn('AFORO_CLOCK_FIXED is ignored because AFORO_TEST_MODE is not enabled');
  }
  const key = env.AFORO_WEBHOOK_SECRET_KEY ?? '';
  const port = Number.parseInt(env.AFORO_PORT ?? '20380', 10);
  return {
    testMode,
    clockFixed,
    webhookSecretKey: key ? Buffer.from(key, 'utf8') : null,
    trustedProxies: (env.AFORO_TRUSTED_PROXIES ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
    jwtPrivateKeyFile: env.AFORO_JWT_PRIVATE_KEY_FILE?.trim() || null,
    host: env.AFORO_ADDR?.trim() || '127.0.0.1',
    port: Number.isFinite(port) ? port : 20380,
  };
}
