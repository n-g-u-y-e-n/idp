import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

export const GOVERNANCE_CIPHER_PREFIX = 'gov:v1:';

export class GovernanceCipher {
  private readonly key: Buffer;

  constructor(secretMaterial: string) {
    this.key = crypto.scryptSync(
      secretMaterial || 'idp-org-governance-default-dev-key',
      'idp-org-governance-v1',
      32,
    );
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${GOVERNANCE_CIPHER_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decrypt(payload: string): string {
    if (!payload.startsWith(GOVERNANCE_CIPHER_PREFIX)) {
      throw new Error('Unsupported governance cipher payload prefix');
    }
    const raw = payload.slice(GOVERNANCE_CIPHER_PREFIX.length);
    const parts = raw.split(':');
    if (parts.length !== 3) {
      throw new Error('Malformed governance encrypted payload');
    }
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.key,
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }
}

export type LegacyDecryptOutcome =
  | { status: 'plain'; value: string }
  | { status: 'decrypted'; value: string }
  | { status: 'key_missing' }
  | { status: 'failed' };

function decodeHexOrBase64(part: string): Buffer {
  if (/^[0-9a-fA-F]+$/.test(part) && part.length % 2 === 0) {
    return Buffer.from(part, 'hex');
  }
  return Buffer.from(part, 'base64');
}

export function isLegacyEncryptedString(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    (value.startsWith('enc:v1:') || value.startsWith('enc:v2:'))
  );
}

/**
 * Decrypts legacy developer-portal enc:v1:<iv>:<tag>:<cipher> or
 * enc:v2:<salt>:<iv>:<tag>:<cipher> AES-256-GCM strings when LEGACY_PORTAL_ENCRYPTION_KEY is provided.
 */
export function decryptLegacyEncValue(
  raw: string,
  legacyKey?: string,
): LegacyDecryptOutcome {
  if (!isLegacyEncryptedString(raw)) {
    return { status: 'plain', value: raw };
  }
  if (!legacyKey || !legacyKey.trim()) {
    return { status: 'key_missing' };
  }

  try {
    if (raw.startsWith('enc:v1:')) {
      const parts = raw.slice('enc:v1:'.length).split(':');
      if (parts.length !== 3) return { status: 'failed' };
      const key = crypto
        .createHash('sha256')
        .update(legacyKey.trim(), 'utf8')
        .digest();
      const iv = decodeHexOrBase64(parts[0]);
      const tag = decodeHexOrBase64(parts[1]);
      const data = decodeHexOrBase64(parts[2]);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const out = Buffer.concat([decipher.update(data), decipher.final()]);
      return { status: 'decrypted', value: out.toString('utf8') };
    }

    if (raw.startsWith('enc:v2:')) {
      const parts = raw.slice('enc:v2:'.length).split(':');
      if (parts.length === 4) {
        const salt = decodeHexOrBase64(parts[0]);
        const iv = decodeHexOrBase64(parts[1]);
        const tag = decodeHexOrBase64(parts[2]);
        const data = decodeHexOrBase64(parts[3]);
        const key = crypto.scryptSync(legacyKey.trim(), salt, 32);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const out = Buffer.concat([decipher.update(data), decipher.final()]);
        return { status: 'decrypted', value: out.toString('utf8') };
      }
      if (parts.length === 3) {
        const key = crypto.scryptSync(
          legacyKey.trim(),
          'developer-portal-v2',
          32,
        );
        const iv = decodeHexOrBase64(parts[0]);
        const tag = decodeHexOrBase64(parts[1]);
        const data = decodeHexOrBase64(parts[2]);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        const out = Buffer.concat([decipher.update(data), decipher.final()]);
        return { status: 'decrypted', value: out.toString('utf8') };
      }
    }
  } catch {
    return { status: 'failed' };
  }
  return { status: 'failed' };
}

export function encryptLegacyTestValueV1(
  plaintext: string,
  legacyKey: string,
): string {
  const key = crypto
    .createHash('sha256')
    .update(legacyKey.trim(), 'utf8')
    .digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export async function verifyScryptOrPlainPassword(
  password: string,
  stored: string | null | undefined,
): Promise<boolean> {
  if (!stored) return false;
  if (!stored.startsWith('scrypt:v1:')) {
    const a = crypto.createHash('sha256').update(password, 'utf8').digest();
    const b = crypto.createHash('sha256').update(stored, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }
  const [, , salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  return (
    actual.length === expected.length &&
    crypto.timingSafeEqual(actual, expected)
  );
}

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?key|kubeconfig|credential)/i;

export function isSensitiveKeyName(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

export function redactSensitiveObject(
  input: unknown,
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const visit = (val: unknown, keyHint = ''): unknown => {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') {
      if (isSensitiveKeyName(keyHint) || isLegacyEncryptedString(val)) {
        return '[REDACTED]';
      }
      return val;
    }
    if (Array.isArray(val)) {
      return val.map(item => visit(item, keyHint));
    }
    if (typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = isSensitiveKeyName(k) ? '[REDACTED]' : visit(v, k);
      }
      return out;
    }
    return val;
  };
  return visit(input) as Record<string, unknown>;
}
