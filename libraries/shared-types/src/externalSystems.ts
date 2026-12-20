import { sanitizeEntityName } from './lineage';

export interface CanonicalExternalSystemRule {
  canonicalName: string;
  title: string;
  patterns: RegExp[];
}

/**
 * Default alias-normalization rules for common enterprise external systems.
 * Multiple hostnames, URLs, or aliases pointing to the same external system merge into one canonical entity.
 */
export const DEFAULT_EXTERNAL_SYSTEM_RULES: CanonicalExternalSystemRule[] = [
  {
    canonicalName: 'esb',
    title: 'ESB',
    patterns: [/\besb\b/i, /esb[-_.]?(gw|gateway|soap|rest|adapter|service)/i, /iib/i],
  },
  {
    canonicalName: 't24',
    title: 'T24',
    patterns: [/\bt24\b/i, /temenos/i, /core[-_.]?banking/i],
  },
  {
    canonicalName: 'napas',
    title: 'Napas',
    patterns: [/\bnapas\b/i, /ibft/i, /vietqr/i],
  },
  {
    canonicalName: 'customer-portal',
    title: 'Customer Portal',
    patterns: [/customer[-_.\s]?portal/i, /digital[-_.\s]?portal/i],
  },
  {
    canonicalName: 'iris',
    title: 'IRIS',
    patterns: [/\biris\b/i],
  },
  {
    canonicalName: 'kafka-rest-proxy',
    title: 'Kafka REST Proxy',
    patterns: [/kafka[-_.\s]?rest[-_.\s]?proxy/i],
  },
  {
    canonicalName: 'oms-est',
    title: 'OMS-EST',
    patterns: [/oms[-_.]?est/i],
  },
  {
    canonicalName: 'tomica',
    title: 'Tomica',
    patterns: [/\btomica\b/i],
  },
  {
    canonicalName: 'vnpay',
    title: 'VNPay',
    patterns: [/\bvnpay\b/i, /vnpayqr/i],
  },
  {
    canonicalName: 'aml',
    title: 'AML',
    patterns: [/\baml\b/i, /anti[-_.]?money[-_.]?launder/i],
  },
  {
    canonicalName: 'aws-ses',
    title: 'AWS SES',
    patterns: [/email\.[a-z0-9-]+\.amazonaws\.com/i, /aws[-_.\s]?ses/i],
  },
  {
    canonicalName: 'centagate',
    title: 'CentaGate',
    patterns: [/centagate/i],
  },
  {
    canonicalName: 'crm',
    title: 'CRM',
    patterns: [/\bcrm\b/i],
  },
  {
    canonicalName: 'ebranch',
    title: 'eBranch',
    patterns: [/ebranch/i],
  },
  {
    canonicalName: 'cap-nuoc',
    title: 'Cấp nước',
    patterns: [/cap[-_.\s]?nuoc/i, /water[-_.]?bill/i, /sawaco/i],
  },
];

export interface CanonicalizedExternalSystem {
  canonicalName: string;
  title: string;
  entityRef: string;
  matchedAlias: string;
}

export function canonicalizeExternalSystem(
  rawIdentifier: string,
  extraRules: CanonicalExternalSystemRule[] = [],
): CanonicalizedExternalSystem {
  const input = rawIdentifier.trim();
  const rules = [...extraRules, ...DEFAULT_EXTERNAL_SYSTEM_RULES];
  for (const rule of rules) {
    if (rule.patterns.some(p => p.test(input))) {
      const entityName = sanitizeEntityName(`ext-${rule.canonicalName}`);
      return {
        canonicalName: rule.canonicalName,
        title: rule.title,
        entityRef: `resource:default/${entityName}`,
        matchedAlias: input,
      };
    }
  }

  // Fallback: extract host if URL, otherwise sanitize raw identifier
  let display = input;
  try {
    if (/^https?:\/\//i.test(input)) {
      display = new URL(input).hostname;
    }
  } catch {
    // Keep original identifier if URL parsing fails
  }
  const canonicalName = sanitizeEntityName(display);
  return {
    canonicalName,
    title: display,
    entityRef: `resource:default/${sanitizeEntityName(`ext-${canonicalName}`)}`,
    matchedAlias: input,
  };
}
