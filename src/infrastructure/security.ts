import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { argon2id, hash as argonHash, verify as argonVerify } from 'argon2';
import type {
  PasswordHasher as PasswordHasherPort,
  SecretBox as SecretBoxPort,
  Signer as SignerPort,
  TokenIssuer as TokenIssuerPort,
} from '../application/ports';

const ACCESS_TTL_SECONDS = 15 * 60;

const b64url = (data: Uint8Array): string => Buffer.from(data).toString('base64url');

/** Oracle `security.TokenIssuer`: ES256 access tokens (900 s, `kid` header) and the JWKS. */
export class TokenIssuer implements TokenIssuerPort {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  readonly kid: string = randomBytes(8).toString('hex');

  /** `privateKeyPem`: a PKCS#8 P-256 key (`AFORO_JWT_PRIVATE_KEY_FILE`); a fresh key pair otherwise. */
  constructor(privateKeyPem?: string) {
    if (privateKeyPem) {
      this.privateKey = createPrivateKey(privateKeyPem);
      this.publicKey = createPublicKey(this.privateKey);
    } else {
      const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      this.privateKey = pair.privateKey;
      this.publicKey = pair.publicKey;
    }
  }

  issue(userId: string, now: Date): string {
    const iat = Math.floor(now.getTime() / 1000);
    const header = { alg: 'ES256', typ: 'JWT', kid: this.kid };
    const claims = { sub: userId, iat, exp: iat + ACCESS_TTL_SECONDS, jti: randomUUID() };
    const signingInput = `${b64url(Buffer.from(JSON.stringify(header)))}.${b64url(Buffer.from(JSON.stringify(claims)))}`;
    const signature = cryptoSign('sha256', Buffer.from(signingInput), {
      key: this.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${signingInput}.${b64url(signature)}`;
  }

  /** The `sub` of a valid, unexpired ES256 token with our `kid`; null otherwise. */
  verify(token: string, now: Date): string | null {
    try {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const [h, p, s] = parts as [string, string, string];
      const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
      if (
        header === null ||
        typeof header !== 'object' ||
        header.alg !== 'ES256' ||
        header.kid !== this.kid
      ) {
        return null;
      }
      const signature = Buffer.from(s, 'base64url');
      if (signature.length !== 64) return null;
      const ok = cryptoVerify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: this.publicKey, dsaEncoding: 'ieee-p1363' },
        signature,
      );
      if (!ok) return null;
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
      if (claims === null || typeof claims !== 'object') return null;
      for (const name of ['sub', 'iat', 'exp', 'jti']) if (!(name in claims)) return null;
      if (!Number.isInteger(claims.exp) || typeof claims.sub !== 'string') return null;
      if (claims.exp <= Math.floor(now.getTime() / 1000)) return null;
      return claims.sub;
    } catch {
      return null;
    }
  }

  jwks(): { keys: Array<Record<string, unknown>> } {
    const jwk = this.publicKey.export({ format: 'jwk' });
    return {
      keys: [{ kty: 'EC', kid: this.kid, alg: 'ES256', use: 'sig', crv: 'P-256', x: jwk.x, y: jwk.y }],
    };
  }
}

/** Oracle `security.PasswordHasher`: argon2id with m = 19 MiB, t = 2, p = 1 (spec 3.2). */
export class PasswordHasher implements PasswordHasherPort {
  hash(password: string): Promise<string> {
    return argonHash(password, { type: argon2id, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1 });
  }

  async verify(passwordHash: string, password: string): Promise<boolean> {
    try {
      return await argonVerify(passwordHash, password);
    } catch {
      return false;
    }
  }
}

const B64 = /^[A-Za-z0-9_-]*={0,2}$/;

/** Oracle `security.Signer`: HMAC-signed opaque tokens (`<payload>.<mac>`). */
export class Signer implements SignerPort {
  private readonly secret: Uint8Array;

  constructor(readonly key?: Uint8Array) {
    this.secret = key && key.length > 0 ? key : randomBytes(32);
  }

  sign(payload: Uint8Array): string {
    const mac = createHmac('sha256', this.secret).update(payload).digest();
    return `${b64url(payload)}.${b64url(mac)}`;
  }

  verify(token: string): Uint8Array | null {
    const dot = token.indexOf('.');
    if (dot < 0) return null;
    const body = token.slice(0, dot);
    const mac = token.slice(dot + 1);
    if (!B64.test(body) || !B64.test(mac)) return null;
    const payload = Buffer.from(body, 'base64url');
    const expected = createHmac('sha256', this.secret).update(payload).digest();
    const presented = Buffer.from(mac, 'base64url');
    if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
    return payload;
  }
}

/** Oracle `security.SecretBox`: AES-GCM sealing of webhook secrets at rest; ephemeral key without material. */
export class SecretBox implements SecretBoxPort {
  private readonly aesKey: Buffer;

  constructor(readonly keyMaterial: Uint8Array | null) {
    this.aesKey =
      keyMaterial && keyMaterial.length > 0
        ? createHash('sha256').update(keyMaterial).digest()
        : randomBytes(32);
  }

  seal(secret: string): Uint8Array {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.aesKey, nonce);
    const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    return Buffer.concat([nonce, body]);
  }

  open(sealed: Uint8Array): string {
    const buf = Buffer.from(sealed);
    const decipher = createDecipheriv('aes-256-gcm', this.aesKey, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([decipher.update(buf.subarray(12, buf.length - 16)), decipher.final()]).toString(
      'utf8',
    );
  }
}

/** Oracle `security.sha256_hex`. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Oracle `security.new_refresh_token`: 32 random bytes, base64url. */
export function newRefreshToken(): string {
  return b64url(randomBytes(32));
}

/** Oracle `security.hmac_signature`: `t=<timestamp>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. */
export function hmacSignature(secret: string, timestamp: number, body: Uint8Array): string {
  const digest = createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`, 'ascii'), body]))
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}
