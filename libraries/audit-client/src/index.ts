import crypto from 'crypto';
import { sanitizeAuditMetadata } from '@internal/integration-core';

export type AuditResult = 'SUCCESS' | 'DENIED' | 'FAILURE';

export interface AuditEventInput {
  actor: string;
  action: string;
  resourceType: string;
  resourceId: string;
  environment: string;
  integrationInstance?: string;
  result: AuditResult;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditEvent extends AuditEventInput {
  eventId: string;
  timestampUtc: string;
  correlationId: string;
}

export interface AuditSink {
  write(event: AuditEvent): Promise<void> | void;
}

/**
 * Structured audit emitter aligned with IDP Backstage SRS v1.0 Section 26.
 * Automatically sanitizes metadata so secrets/credentials never reach logs or audit storage.
 */
export class AuditClient {
  constructor(private readonly sink: AuditSink) {}

  async emit(input: AuditEventInput): Promise<AuditEvent> {
    const event: AuditEvent = {
      eventId: crypto.randomUUID(),
      timestampUtc: new Date().toISOString(),
      actor: input.actor,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      environment: input.environment,
      integrationInstance: input.integrationInstance,
      result: input.result,
      correlationId: input.correlationId ?? crypto.randomUUID(),
      metadata: input.metadata
        ? sanitizeAuditMetadata(input.metadata)
        : undefined,
    };

    await this.sink.write(event);
    return event;
  }
}
