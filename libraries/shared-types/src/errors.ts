/**
 * Standardized Integration Error Codes per IDP Backstage SRS v1.0 Section 29.
 */
export type IdpErrorCode =
  | 'IDP_AUTH_REQUIRED'
  | 'IDP_ACCESS_DENIED'
  | 'CONNECTION_REQUIRED'
  | 'CREDENTIAL_EXPIRED'
  | 'CREDENTIAL_INVALID'
  | 'UPSTREAM_ACCESS_DENIED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UPSTREAM_TIMEOUT'
  | 'RATE_LIMIT_EXCEEDED'
  | 'RESOURCE_NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'OPERATION_CONFLICT'
  | 'POLICY_VIOLATION'
  | 'PARTIAL_SUCCESS';

export interface NormalizedIdpErrorPayload {
  code: IdpErrorCode;
  message: string;
  upstream?: string;
  correlationId?: string;
  retryable: boolean;
}
