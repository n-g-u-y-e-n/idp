import { stringify as stringifyYaml } from 'yaml';
import { BrownfieldApiRecord } from '@internal/shared-types';

interface ExtractedEndpoint {
  method: string;
  path: string;
  summary?: string;
  description?: string;
}

const HTTP_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
]);

function normalizePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '/';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      return new URL(trimmed).pathname || '/';
    } catch {
      return '/';
    }
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function parseMethodAndPath(entry: unknown): ExtractedEndpoint | null {
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (!trimmed) return null;
    const match = trimmed.match(/^([A-Za-z]+)\s+(.+)$/);
    if (match && HTTP_METHODS.has(match[1].toLowerCase())) {
      return {
        method: match[1].toLowerCase(),
        path: normalizePath(match[2]),
      };
    }
    return {
      method: 'get',
      path: normalizePath(trimmed),
    };
  }
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const obj = entry as Record<string, unknown>;
    const rawPath = String(
      obj.path ?? obj.url ?? obj.uri ?? obj.endpoint ?? '',
    ).trim();
    if (!rawPath) return null;
    const rawMethod = String(obj.method ?? obj.httpMethod ?? 'get')
      .trim()
      .toLowerCase();
    return {
      method: HTTP_METHODS.has(rawMethod) ? rawMethod : 'get',
      path: normalizePath(rawPath),
      summary:
        typeof obj.summary === 'string'
          ? obj.summary
          : typeof obj.name === 'string'
            ? obj.name
            : undefined,
      description:
        typeof obj.description === 'string' ? obj.description : undefined,
    };
  }
  return null;
}

export function normalizeBackstageApiType(
  rawType?: string | null,
): 'openapi' | 'asyncapi' | 'graphql' | 'grpc' {
  const t = String(rawType ?? '')
    .trim()
    .toLowerCase();
  if (t === 'grpc' || t === 'protobuf') return 'grpc';
  if (t === 'graphql' || t === 'gql') return 'graphql';
  if (t === 'asyncapi' || t === 'kafka' || t === 'event') return 'asyncapi';
  return 'openapi';
}

/**
 * Synthesizes a valid API definition string (OpenAPI 3.0.3, gRPC proto, GraphQL SDL, or AsyncAPI)
 * from migrated brownfield_apis url_list and url_details columns.
 */
export function synthesizeApiDefinition(api: BrownfieldApiRecord): string {
  const details = api.urlDetails;
  // If urlDetails already holds a raw OpenAPI/Swagger document or string definition, use it directly.
  if (typeof details === 'string' && details.trim().length > 20) {
    return details;
  }
  if (
    details &&
    typeof details === 'object' &&
    !Array.isArray(details) &&
    (('openapi' in details && 'paths' in details) ||
      ('swagger' in details && 'paths' in details))
  ) {
    return stringifyYaml(details);
  }

  const apiType = normalizeBackstageApiType(api.apiType);
  const endpoints: ExtractedEndpoint[] = [];

  for (const item of api.urlList ?? []) {
    const parsed = parseMethodAndPath(item);
    if (parsed) endpoints.push(parsed);
  }

  if (details && typeof details === 'object') {
    if (Array.isArray(details)) {
      for (const item of details) {
        const parsed = parseMethodAndPath(item);
        if (parsed) endpoints.push(parsed);
      }
    } else {
      const obj = details as Record<string, unknown>;
      if (Array.isArray(obj.endpoints)) {
        for (const item of obj.endpoints) {
          const parsed = parseMethodAndPath(item);
          if (parsed) endpoints.push(parsed);
        }
      } else {
        for (const [k, v] of Object.entries(obj)) {
          if (k.startsWith('/') || k.includes('/')) {
            const detailObj =
              v && typeof v === 'object' && !Array.isArray(v)
                ? (v as Record<string, unknown>)
                : {};
            const method = String(detailObj.method ?? 'get').toLowerCase();
            endpoints.push({
              method: HTTP_METHODS.has(method) ? method : 'get',
              path: normalizePath(k),
              summary:
                typeof detailObj.summary === 'string'
                  ? detailObj.summary
                  : undefined,
              description:
                typeof detailObj.description === 'string'
                  ? detailObj.description
                  : undefined,
            });
          }
        }
      }
    }
  }

  if (apiType === 'grpc') {
    const rpcLines =
      endpoints.length > 0
        ? endpoints
            .slice(0, 50)
            .map((ep, idx) => {
              const rpcName =
                ep.path
                  .replace(/[^a-zA-Z0-9]+/g, ' ')
                  .trim()
                  .split(/\s+/)
                  .map(p => p.charAt(0).toUpperCase() + p.slice(1))
                  .join('') || `Call${idx + 1}`;
              return `  rpc ${rpcName} (GenericRequest) returns (GenericResponse);`;
            })
            .join('\n')
        : '  rpc HealthCheck (GenericRequest) returns (GenericResponse);';
    return [
      'syntax = "proto3";',
      `package idp.${api.slug.replace(/[^a-z0-9_]/g, '_')};`,
      '',
      `service ${api.slug
        .split(/[-_.]/)
        .map(s => s.charAt(0).toUpperCase() + s.slice(1))
        .join('')}Service {`,
      rpcLines,
      '}',
      '',
      'message GenericRequest { string payload = 1; }',
      'message GenericResponse { string status = 1; }',
    ].join('\n');
  }

  if (apiType === 'graphql') {
    return [
      `"""Synthesized GraphQL schema for ${api.title}"""`,
      'type Query {',
      '  health: String!',
      '}',
    ].join('\n');
  }

  if (apiType === 'asyncapi') {
    return stringifyYaml({
      asyncapi: '2.6.0',
      info: {
        title: api.title || api.rawName,
        version: '1.0.0',
        description: `Migrated brownfield event API (${api.projectPath ?? api.rawName})`,
      },
      channels:
        endpoints.length > 0
          ? Object.fromEntries(
              endpoints.slice(0, 50).map(ep => [
                ep.path.replace(/^\/+/, '') || 'events',
                {
                  publish: {
                    summary: ep.summary ?? `Event stream ${ep.path}`,
                    message: { payload: { type: 'object' } },
                  },
                },
              ]),
            )
          : {
              events: {
                publish: {
                  summary: api.title || api.rawName,
                  message: { payload: { type: 'object' } },
                },
              },
            },
    });
  }

  const paths: Record<string, Record<string, unknown>> = {};
  for (const ep of endpoints.slice(0, 200)) {
    const pathObj = (paths[ep.path] ??= {});
    if (!pathObj[ep.method]) {
      pathObj[ep.method] = {
        summary: ep.summary ?? `${ep.method.toUpperCase()} ${ep.path}`,
        ...(ep.description ? { description: ep.description } : {}),
        responses: {
          '200': {
            description: 'OK',
          },
        },
      };
    }
  }

  if (Object.keys(paths).length === 0) {
    paths['/'] = {
      get: {
        summary: `${api.title || api.rawName} root endpoint`,
        responses: {
          '200': {
            description: 'OK',
          },
        },
      },
    };
  }

  return stringifyYaml({
    openapi: '3.0.3',
    info: {
      title: api.title || api.rawName,
      version: '1.0.0',
      description: api.projectPath
        ? `Discovered API endpoints from GitLab repository ${api.projectPath}`
        : `Migrated brownfield API (${api.rawName})`,
    },
    paths,
  });
}
