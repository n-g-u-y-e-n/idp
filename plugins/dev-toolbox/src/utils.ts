/**
 * Pure 100% client-side developer utilities per IDP Backstage SRS v1.0 Section 14 (M10).
 * Never sends user input to any backend, third party, or telemetry endpoint.
 */

export function formatJson(input: string, minify = false): string {
  const parsed = JSON.parse(input);
  return minify ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2);
}

export function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  bytes.forEach(b => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

export function decodeBase64Utf8(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded =
    normalized.length % 4 === 0
      ? normalized
      : normalized + '='.repeat(4 - (normalized.length % 4));
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signaturePresent: boolean;
}

/**
 * Decodes JWT header & payload client-side ONLY (does NOT verify cryptographic signature).
 */
export function decodeJwtUnsafe(token: string): DecodedJwt {
  const parts = token.trim().split('.');
  if (parts.length < 2 || parts.length > 3) {
    throw new Error('Invalid JWT structure: expected 2 or 3 dot-separated segments');
  }
  const header = JSON.parse(decodeBase64Utf8(parts[0])) as Record<string, unknown>;
  const payload = JSON.parse(decodeBase64Utf8(parts[1])) as Record<string, unknown>;
  return {
    header,
    payload,
    signaturePresent: Boolean(parts[2] && parts[2].length > 0),
  };
}

export function parseUnixTimestamp(raw: string): {
  isoUtc: string;
  epochSeconds: number;
  epochMillis: number;
} {
  const trimmed = raw.trim();
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    const parsedDate = new Date(trimmed);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new Error('Invalid timestamp or ISO date string');
    }
    return {
      isoUtc: parsedDate.toISOString(),
      epochSeconds: Math.floor(parsedDate.getTime() / 1000),
      epochMillis: parsedDate.getTime(),
    };
  }
  const millis = Math.abs(num) >= 1e12 ? num : num * 1000;
  const date = new Date(millis);
  return {
    isoUtc: date.toISOString(),
    epochSeconds: Math.floor(millis / 1000),
    epochMillis: millis,
  };
}
