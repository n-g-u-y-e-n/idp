import {
  IdpErrorCode,
  NormalizedIdpErrorPayload,
} from '@internal/shared-types';

export class IdpIntegrationError extends Error {
  readonly code: IdpErrorCode;
  readonly upstream?: string;
  readonly retryable: boolean;
  readonly correlationId?: string;

  constructor(options: NormalizedIdpErrorPayload & { cause?: unknown }) {
    super(options.message);
    this.name = 'IdpIntegrationError';
    this.code = options.code;
    this.upstream = options.upstream;
    this.retryable = options.retryable;
    this.correlationId = options.correlationId;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }

  toPayload(): NormalizedIdpErrorPayload {
    return {
      code: this.code,
      message: this.message,
      upstream: this.upstream,
      correlationId: this.correlationId,
      retryable: this.retryable,
    };
  }
}
