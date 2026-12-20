const SENSITIVE_KEY_PATTERN =
  /(pass(word|wd)?|secret|token|api[-_]?key|private[-_]?key|auth(orization)?|credential|keystore|truststore|client[-_]?secret|sasl|jwt)/i;

const INLINE_CREDENTIAL_URL_PATTERN =
  /([a-z][a-z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/gi;

export const REDACTED_VALUE = '[REDACTED]';

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}

export function redactUrl(rawUrl: string): string {
  return rawUrl.replace(INLINE_CREDENTIAL_URL_PATTERN, `$1$2:${REDACTED_VALUE}@`);
}

export function redactRecord(
  input: Record<string, string | undefined>,
): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) {
      continue;
    }
    if (isSensitiveKey(key)) {
      output[key] = REDACTED_VALUE;
    } else {
      output[key] = redactUrl(value);
    }
  }
  return output;
}

export function sanitizeAuditMetadata(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (isSensitiveKey(key)) {
      sanitized[key] = REDACTED_VALUE;
    } else if (typeof value === 'string') {
      sanitized[key] = redactUrl(value);
    } else if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      sanitized[key] = sanitizeAuditMetadata(value as Record<string, unknown>);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}
