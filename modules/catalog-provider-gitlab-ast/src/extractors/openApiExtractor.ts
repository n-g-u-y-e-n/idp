import yaml from 'js-yaml';
import { Entity } from '@backstage/catalog-model';
import { IDP_ANNOTATIONS, sanitizeEntityName } from '@internal/shared-types';
import { RepoFileInput } from './springConfigExtractor';

/**
 * Extracts real OpenAPI 3.x / Swagger 2.0 / AsyncAPI specs from repository files.
 * Explicitly skips empty stub specs (`paths: {}`) so Backstage API Docs renders real contracts.
 */
export function extractApiEntities(options: {
  serviceName: string;
  projectSlug: string;
  gitlabGroup: string;
  branch: string;
  files: RepoFileInput[];
  observedAt: string;
}): Entity[] {
  const apis: Entity[] = [];

  for (const file of options.files) {
    const lower = file.path.toLowerCase();
    if (
      !lower.endsWith('.yaml') &&
      !lower.endsWith('.yml') &&
      !lower.endsWith('.json')
    ) {
      continue;
    }
    if (
      !lower.includes('openapi') &&
      !lower.includes('swagger') &&
      !lower.includes('asyncapi')
    ) {
      continue;
    }

    let parsed: Record<string, unknown> | null = null;
    try {
      const loaded = lower.endsWith('.json')
        ? JSON.parse(file.content)
        : yaml.load(file.content);
      if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
        parsed = loaded as Record<string, unknown>;
      }
    } catch {
      continue;
    }
    if (!parsed) {
      continue;
    }

    const isOpenApi = Boolean(parsed.openapi || parsed.swagger);
    const isAsyncApi = Boolean(parsed.asyncapi);
    if (!isOpenApi && !isAsyncApi) {
      continue;
    }

    // Guard against legacy-style stub OpenAPI specs with empty paths
    if (isOpenApi) {
      const pathsObj = parsed.paths as Record<string, unknown> | undefined;
      if (!pathsObj || Object.keys(pathsObj).length === 0) {
        continue;
      }
    }

    const info = (parsed.info ?? {}) as Record<string, unknown>;
    const title = String(info.title ?? `${options.serviceName} API`);
    const version = String(info.version ?? '1.0.0');
    const apiName = sanitizeEntityName(
      `${options.serviceName}-${isAsyncApi ? 'asyncapi' : 'api'}`,
    );

    apis.push({
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'API',
      metadata: {
        name: apiName,
        namespace: 'default',
        title,
        description: String(
          info.description ??
            `${isAsyncApi ? 'AsyncAPI' : 'OpenAPI'} contract (${version}) from ${options.projectSlug}`,
        ),
        annotations: {
          'backstage.io/managed-by-location': `gitlab-ast:${options.projectSlug}/${file.path}`,
          'backstage.io/managed-by-origin-location': `gitlab-ast:${options.projectSlug}`,
          'gitlab.com/project-slug': options.projectSlug,
          [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
          [IDP_ANNOTATIONS.GITLAB_GROUP]: options.gitlabGroup,
          [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: options.observedAt,
          'idp.ocb.vn/api-source-file': file.path,
          'idp.ocb.vn/api-version': version,
          'idp.ocb.vn/git-branch': options.branch,
        },
        tags: ['observed', isAsyncApi ? 'asyncapi' : 'openapi'],
      },
      spec: {
        type: isAsyncApi ? 'asyncapi' : 'openapi',
        lifecycle: 'experimental',
        owner: 'group:default/observed-unowned',
        system: `system:default/${sanitizeEntityName(`grp-${options.gitlabGroup}`)}`,
        definition: file.content,
      },
    });
  }

  return apis;
}
