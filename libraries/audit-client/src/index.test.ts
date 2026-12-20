import { AuditClient, AuditEvent } from './index';
import { REDACTED_VALUE } from '@internal/integration-core';

describe('AuditClient (SRS Section 26)', () => {
  it('emits structured UTC audit events and strips sensitive fields', async () => {
    const written: AuditEvent[] = [];
    const client = new AuditClient({
      write: e => {
        written.push(e);
      },
    });

    const event = await client.emit({
      actor: 'user:default/alice',
      action: 'lineage.reconcile',
      resourceType: 'cluster',
      resourceId: 'uat-k8s',
      environment: 'uat',
      result: 'SUCCESS',
      metadata: {
        token: 'secret-token-value',
        namespace: 'payment-uat',
      },
    });

    expect(written).toHaveLength(1);
    expect(event.eventId).toBeTruthy();
    expect(event.timestampUtc).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(event.metadata).toEqual({
      token: REDACTED_VALUE,
      namespace: 'payment-uat',
    });
  });
});
