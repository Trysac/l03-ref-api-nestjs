import type {
  PasswordHasher as PasswordHasherPort,
  SecretBox as SecretBoxPort,
  Signer as SignerPort,
  TokenIssuer as TokenIssuerPort,
} from '../application/ports';
import { notImplemented } from '../domain/stub';

/** Oracle `security.TokenIssuer`: ES256 access tokens (900 s, `kid` header) and the JWKS. */
export class TokenIssuer implements TokenIssuerPort {
  kid = '';
  issue(userId: string, now: Date): string {
    return notImplemented(`TokenIssuer.issue(${userId}, ${now.getTime()})`);
  }
  verify(token: string, now: Date): string | null {
    return notImplemented(`TokenIssuer.verify(${token.length}, ${now.getTime()})`);
  }
  jwks(): { keys: Array<Record<string, unknown>> } {
    return notImplemented('TokenIssuer.jwks');
  }
}

/** Oracle `security.PasswordHasher`: Argon2id. */
export class PasswordHasher implements PasswordHasherPort {
  hash(password: string): Promise<string> {
    return notImplemented(`PasswordHasher.hash(${password.length})`);
  }
  verify(passwordHash: string, password: string): Promise<boolean> {
    return notImplemented(`PasswordHasher.verify(${passwordHash.length}, ${password.length})`);
  }
}

/** Oracle `security.Signer`: HMAC-signed opaque tokens (`<payload>.<mac>`). */
export class Signer implements SignerPort {
  constructor(readonly key?: Uint8Array) {}
  sign(payload: Uint8Array): string {
    return notImplemented(`Signer.sign(${payload.length})`);
  }
  verify(token: string): Uint8Array | null {
    return notImplemented(`Signer.verify(${token.length})`);
  }
}

/** Oracle `security.SecretBox`: seals webhook secrets at rest; an ephemeral key when `keyMaterial` is null. */
export class SecretBox implements SecretBoxPort {
  constructor(readonly keyMaterial: Uint8Array | null) {}
  seal(secret: string): Uint8Array {
    return notImplemented(`SecretBox.seal(${secret.length})`);
  }
  open(sealed: Uint8Array): string {
    return notImplemented(`SecretBox.open(${sealed.length})`);
  }
}

/** Oracle `security.sha256_hex`. */
export function sha256Hex(text: string): string {
  return notImplemented(`sha256Hex(${text.length})`);
}

/** Oracle `security.new_refresh_token`: 32 random bytes, base64url. */
export function newRefreshToken(): string {
  return notImplemented('newRefreshToken');
}

/** Oracle `security.hmac_signature`: `t=<timestamp>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. */
export function hmacSignature(secret: string, timestamp: number, body: Uint8Array): string {
  return notImplemented(`hmacSignature(${secret.length}, ${timestamp}, ${body.length})`);
}
