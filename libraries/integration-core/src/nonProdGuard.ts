import { IdpIntegrationError } from './errors';

const PROD_PATTERNS = [
  /(^|[-_./:])prod(uction)?($|[-_./:])/i,
  /(^|[-_./:])prd($|[-_./:])/i,
  /(^|[-_./:])live($|[-_./:])/i,
];

/**
 * Checks whether an environment, cluster name, or URL targets production.
 * Per SRS NFR-SEC-021, runtime integrations must deny PROD access.
 */
export function isProdIdentifier(value: string): boolean {
  const normalized = value.trim();
  if (!normalized) {
    return false;
  }
  return PROD_PATTERNS.some(pattern => pattern.test(normalized));
}

export function assertNonProdTarget(
  targetName: string,
  context: string,
): void {
  if (isProdIdentifier(targetName)) {
    throw new IdpIntegrationError({
      code: 'POLICY_VIOLATION',
      message: `Production target "${targetName}" is denied by SRS NFR-SEC-021 (${context})`,
      upstream: context,
      retryable: false,
    });
  }
}
