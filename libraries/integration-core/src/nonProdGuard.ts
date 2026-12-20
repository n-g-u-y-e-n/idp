import { IdpIntegrationError } from './errors';

const PROD_PATTERNS = [
  /(^|[-_./:])prod(uction)?($|[-_./:])/i,
  /(^|[-_./:])prd($|[-_./:])/i,
  /(^|[-_./:])live($|[-_./:])/i,
];

/**
 * Checks whether an environment, cluster name, or URL targets production.
 * Runtime integrations must deny production access.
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
      message: `Production target "${targetName}" is blocked (${context})`,
      upstream: context,
      retryable: false,
    });
  }
}
