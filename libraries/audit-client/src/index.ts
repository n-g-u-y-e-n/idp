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

export interface GovernanceServiceAuditSinkOptions {
  logger: {
    info(message: string, meta?: any): void;
    debug?(message: string, meta?: any): void;
  };
  logMessage?: string;
  discovery?: {
    getBaseUrl(pluginId: string): Promise<string>;
  };
  auth?: {
    getOwnServiceCredentials(): Promise<unknown>;
    getPluginRequestToken(options: {
      onBehalfOf: any;
      targetPluginId: string;
    }): Promise<{ token: string }>;
  };
}

/**
 * Creates a composite AuditSink that always writes structured logs and
 * best-effort persists events into org-governance-backend's audit_events table.
 */
export function createGovernanceServiceAuditSink(
  options: GovernanceServiceAuditSinkOptions,
): AuditSink {
  const { logger, discovery, auth } = options;
  const label = options.logMessage ?? 'IDP audit event';

  return {
    async write(event: AuditEvent): Promise<void> {
      logger.info(label, {
        eventId: event.eventId,
        timestampUtc: event.timestampUtc,
        actor: event.actor,
        action: event.action,
        resourceType: event.resourceType,
        resourceId: event.resourceId,
        environment: event.environment,
        result: event.result,
        correlationId: event.correlationId,
      });

      if (!discovery || !auth) {
        return;
      }
      try {
        const baseUrl = await discovery.getBaseUrl('org-governance');
        const ownCredentials = await auth.getOwnServiceCredentials();
        const { token } = await auth.getPluginRequestToken({
          onBehalfOf: ownCredentials,
          targetPluginId: 'org-governance',
        });
        await fetch(`${baseUrl}/internal/audit-events`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            eventId: event.eventId,
            occurredAt: event.timestampUtc,
            actor: event.actor,
            action: event.action,
            resourceType: event.resourceType,
            resourceId: event.resourceId,
            environment: event.environment,
            result: event.result,
            correlationId: event.correlationId,
            metadata: event.metadata,
          }),
        });
      } catch (err) {
        logger.debug?.('Audit persistence to org-governance skipped', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };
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
