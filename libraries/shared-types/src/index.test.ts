import {
  canonicalizeExternalSystem,
  sanitizeEntityName,
} from './index';

describe('shared-types helpers', () => {
  it('canonicalizes multiple external system aliases into unified entities', () => {
    expect(canonicalizeExternalSystem('https://esb-gateway.example.com/soap').canonicalName).toBe('esb');
    expect(canonicalizeExternalSystem('ESB').title).toBe('ESB');
    expect(canonicalizeExternalSystem('t24-core-banking.internal').canonicalName).toBe('t24');
    expect(canonicalizeExternalSystem('napas-ibft-gw.example.com').canonicalName).toBe('napas');
    expect(canonicalizeExternalSystem('email.ap-southeast-1.amazonaws.com').canonicalName).toBe('aws-ses');
  });

  it('sanitizes long Oracle/Kafka identifiers deterministically within 63 chars', () => {
    const longName =
      'ESBDATA.BILL_DUP_CHECK_SELF_GENQR_TRANSACTION_VERY_LONG_ORACLE_TABLE_NAME';
    const sanitized = sanitizeEntityName(longName);
    expect(sanitized.length).toBeLessThanOrEqual(63);
    expect(sanitized).toMatch(/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/);
    expect(sanitizeEntityName(longName)).toBe(sanitized);
  });
});
