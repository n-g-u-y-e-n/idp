import yaml from 'js-yaml';
import { isSensitiveKey, redactUrl } from '@internal/integration-core';

export interface RepoFileInput {
  path: string;
  content: string;
}

export interface SpringConfigExtraction {
  properties: Record<string, string>;
  dbEngine: 'oracle' | 'postgresql' | 'unknown';
  externalUrls: Array<{ key: string; url: string; filePath: string }>;
}

function flattenObject(
  obj: unknown,
  prefix: string,
  out: Record<string, string>,
): void {
  if (obj === null || obj === undefined) {
    return;
  }
  if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
    if (prefix && !isSensitiveKey(prefix)) {
      out[prefix] = redactUrl(String(obj));
    }
    return;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      flattenObject(item, `${prefix}[${idx}]`, out);
    });
    return;
  }
  if (typeof obj === 'object') {
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      const next = prefix ? `${prefix}.${key}` : key;
      flattenObject(val, next, out);
    }
  }
}

export function extractSpringConfig(
  files: RepoFileInput[],
): SpringConfigExtraction {
  const properties: Record<string, string> = {};
  const externalUrls: Array<{ key: string; url: string; filePath: string }> = [];
  let dbEngine: 'oracle' | 'postgresql' | 'unknown' = 'unknown';

  for (const file of files) {
    const lower = file.path.toLowerCase();
    const fileProps: Record<string, string> = {};

    if (
      (lower.includes('application') || lower.includes('bootstrap')) &&
      (lower.endsWith('.yml') || lower.endsWith('.yaml'))
    ) {
      try {
        const docs = yaml.loadAll(file.content);
        for (const doc of docs) {
          flattenObject(doc, '', fileProps);
        }
      } catch {
        // Ignore malformed YAML without failing extraction
      }
    } else if (
      (lower.includes('application') || lower.includes('bootstrap')) &&
      lower.endsWith('.properties')
    ) {
      for (const rawLine of file.content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('!')) {
          continue;
        }
        const eq = line.indexOf('=');
        if (eq > 0) {
          const key = line.slice(0, eq).trim();
          const val = line.slice(eq + 1).trim();
          if (!isSensitiveKey(key)) {
            fileProps[key] = redactUrl(val);
          }
        }
      }
    } else {
      continue;
    }

    for (const [key, val] of Object.entries(fileProps)) {
      properties[key] = val;
      if (/jdbc:oracle/i.test(val) || /oracle\.jdbc/i.test(val)) {
        dbEngine = 'oracle';
      } else if (/jdbc:postgresql/i.test(val) || /org\.postgresql/i.test(val)) {
        dbEngine = 'postgresql';
      }

      if (
        /^https?:\/\//i.test(val) &&
        !val.includes('localhost') &&
        !val.includes('127.0.0.1') &&
        !val.includes('.svc.cluster.local')
      ) {
        externalUrls.push({ key, url: val, filePath: file.path });
      }
    }
  }

  return { properties, dbEngine, externalUrls };
}

/**
 * Resolves Spring `${key:default}` placeholders using extracted application properties.
 */
export function resolveSpringPlaceholder(
  rawValue: string,
  properties: Record<string, string>,
): { value: string; resolvedFromProperty: boolean } {
  const match = rawValue.match(/^\$\{([^}:]+)(?::([^}]*))?\}$/);
  if (!match) {
    return { value: rawValue, resolvedFromProperty: false };
  }
  const [, key, defaultVal] = match;
  if (properties[key] !== undefined) {
    return { value: properties[key], resolvedFromProperty: true };
  }
  if (defaultVal !== undefined && defaultVal.length > 0) {
    return { value: defaultVal, resolvedFromProperty: true };
  }
  return { value: rawValue, resolvedFromProperty: false };
}
