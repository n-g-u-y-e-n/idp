import {
  AuthService,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import { CatalogClient } from '@backstage/catalog-client';
import {
  ANNOTATION_LOCATION,
  ANNOTATION_ORIGIN_LOCATION,
  ApiEntity,
  ComponentEntity,
  DEFAULT_NAMESPACE,
  Entity,
  ResourceEntity,
} from '@backstage/catalog-model';
import {
  EntityProvider,
  EntityProviderConnection,
} from '@backstage/plugin-catalog-node';
import {
  BrownfieldApiRecord,
  BrownfieldComponentRecord,
  BrownfieldResourceRecord,
  GovernanceCatalogSnapshot,
  IDP_ANNOTATIONS,
  sanitizeEntityName,
} from '@internal/shared-types';
import {
  normalizeBackstageApiType,
  synthesizeApiDefinition,
} from './openapiSynthesizer';

export const BROWNFIELD_INVENTORY_PROVIDER_ID = 'brownfield-inventory';

function extractDependsOnRefs(comp: BrownfieldComponentRecord): string[] {
  const deps = new Set<string>();
  for (const imp of comp.importedProjects ?? []) {
    const slug = sanitizeEntityName(String(imp).split('/').pop() ?? String(imp));
    if (slug && slug !== comp.slug && slug !== 'unknown') {
      deps.add(`component:default/${slug}`);
    }
  }
  const graph = comp.dependencyGraph ?? {};
  const graphDeps = (graph as Record<string, unknown>).dependencies;
  if (Array.isArray(graphDeps)) {
    for (const d of graphDeps) {
      const name =
        typeof d === 'string'
          ? d
          : d && typeof d === 'object'
            ? String((d as Record<string, unknown>).name ?? '')
            : '';
      const slug = sanitizeEntityName(name.split('/').pop() ?? name);
      if (slug && slug !== comp.slug && slug !== 'unknown') {
        deps.add(`component:default/${slug}`);
      }
    }
  }
  return Array.from(deps).slice(0, 50);
}

export function buildBrownfieldInventoryEntities(params: {
  components: BrownfieldComponentRecord[];
  apis: BrownfieldApiRecord[];
  resources: BrownfieldResourceRecord[];
  governedNamesByKind?: {
    Component?: Set<string>;
    API?: Set<string>;
    Resource?: Set<string>;
  };
}): Entity[] {
  const entities: Entity[] = [];
  const governedComponents = params.governedNamesByKind?.Component ?? new Set();
  const governedApis = params.governedNamesByKind?.API ?? new Set();
  const governedResources = params.governedNamesByKind?.Resource ?? new Set();

  const apisByComponent = new Map<string, string[]>();
  for (const api of params.apis) {
    if (api.sourceComponentSlug) {
      const list = apisByComponent.get(api.sourceComponentSlug) ?? [];
      list.push(api.slug);
      apisByComponent.set(api.sourceComponentSlug, list);
    }
  }

  // 1. All 1,686 brownfield_components
  for (const comp of params.components) {
    if (governedComponents.has(comp.slug.toLowerCase())) {
      continue;
    }
    const locationKey = `${BROWNFIELD_INVENTORY_PROVIDER_ID}:component/${comp.slug}`;
    const annotations: Record<string, string> = {
      [ANNOTATION_LOCATION]: locationKey,
      [ANNOTATION_ORIGIN_LOCATION]: locationKey,
      [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
      [IDP_ANNOTATIONS.LEGACY_RAW_NAME]: comp.rawName,
    };
    if (comp.projectPath) {
      annotations['gitlab.com/project-slug'] = comp.projectPath;
      const parts = comp.projectPath.split('/');
      if (parts.length > 1) {
        annotations[IDP_ANNOTATIONS.GITLAB_GROUP] = parts
          .slice(0, -1)
          .join('/');
      }
    }
    if (comp.catalogBranch) {
      annotations[IDP_ANNOTATIONS.CATALOG_BRANCH] = comp.catalogBranch;
    }
    if (comp.latestPushBy) {
      annotations[IDP_ANNOTATIONS.LATEST_PUSH_BY] = comp.latestPushBy;
    }
    if (comp.latestPushAt) {
      annotations[IDP_ANNOTATIONS.LATEST_PUSH_AT] = comp.latestPushAt;
    }
    if (comp.versionTag) {
      annotations[IDP_ANNOTATIONS.VERSION_TAG] = comp.versionTag;
    }

    const providesApis = apisByComponent.get(comp.slug) ?? [];
    const dependsOn = extractDependsOnRefs(comp);
    const owner = comp.legacyOwner
      ? comp.legacyOwner.includes(':')
        ? comp.legacyOwner
        : `group:default/${sanitizeEntityName(comp.legacyOwner)}`
      : 'group:default/unassigned';
    const system = comp.legacySystem
      ? sanitizeEntityName(comp.legacySystem)
      : undefined;

    const entity: ComponentEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: comp.slug,
        namespace: DEFAULT_NAMESPACE,
        title: comp.title || comp.rawName,
        ...(comp.description ? { description: comp.description } : {}),
        annotations,
        ...(comp.links && comp.links.length > 0
          ? {
              links: comp.links.map(l => ({
                title: l.title,
                url: l.url,
                ...(l.icon ? { icon: l.icon } : {}),
              })),
            }
          : {}),
      },
      spec: {
        type: comp.componentType || 'service',
        lifecycle: 'production',
        owner,
        ...(system ? { system } : {}),
        ...(providesApis.length > 0 ? { providesApis } : {}),
        ...(dependsOn.length > 0 ? { dependsOn } : {}),
      },
    };
    entities.push(entity);
  }

  // 2. All 5,555 brownfield_apis
  const componentMap = new Map(params.components.map(c => [c.slug, c]));
  for (const api of params.apis) {
    if (governedApis.has(api.slug.toLowerCase())) {
      continue;
    }
    const locationKey = `${BROWNFIELD_INVENTORY_PROVIDER_ID}:api/${api.slug}`;
    const annotations: Record<string, string> = {
      [ANNOTATION_LOCATION]: locationKey,
      [ANNOTATION_ORIGIN_LOCATION]: locationKey,
      [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
      [IDP_ANNOTATIONS.LEGACY_RAW_NAME]: api.rawName,
    };
    if (api.projectPath) {
      annotations['gitlab.com/project-slug'] = api.projectPath;
    }

    const parentComp = api.sourceComponentSlug
      ? componentMap.get(api.sourceComponentSlug)
      : undefined;
    const owner = parentComp?.legacyOwner
      ? parentComp.legacyOwner.includes(':')
        ? parentComp.legacyOwner
        : `group:default/${sanitizeEntityName(parentComp.legacyOwner)}`
      : 'group:default/unassigned';
    const systemRaw = api.legacySystem ?? parentComp?.legacySystem;
    const system = systemRaw ? sanitizeEntityName(systemRaw) : undefined;

    const apiEntity: ApiEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'API',
      metadata: {
        name: api.slug,
        namespace: DEFAULT_NAMESPACE,
        title: api.title || api.rawName,
        description: api.sourceComponentSlug
          ? `Provided by ${api.sourceComponentSlug}`
          : `Migrated API (${api.rawName})`,
        annotations,
      },
      spec: {
        type: normalizeBackstageApiType(api.apiType),
        lifecycle: 'production',
        owner,
        ...(system ? { system } : {}),
        definition: synthesizeApiDefinition(api),
      },
    };
    entities.push(apiEntity);
  }

  // 3. Environment endpoints from info_systems -> Resource entities (strictly non-secret!)
  for (const resItem of params.resources) {
    if (governedResources.has(resItem.slug.toLowerCase())) {
      continue;
    }
    const locationKey = `${BROWNFIELD_INVENTORY_PROVIDER_ID}:resource/${resItem.slug}`;
    const annotations: Record<string, string> = {
      [ANNOTATION_LOCATION]: locationKey,
      [ANNOTATION_ORIGIN_LOCATION]: locationKey,
      [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
      [IDP_ANNOTATIONS.ENVIRONMENT]: resItem.environment,
      [IDP_ANNOTATIONS.LEGACY_SECRET_FLAGGED]: String(
        resItem.hasLegacySecretFlagged,
      ),
    };
    if (resItem.endpointUrl) {
      annotations[IDP_ANNOTATIONS.ENDPOINT_URL] = resItem.port
        ? `${resItem.endpointUrl}:${resItem.port}`
        : resItem.endpointUrl;
    }

    const resourceEntity: ResourceEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Resource',
      metadata: {
        name: resItem.slug,
        namespace: DEFAULT_NAMESPACE,
        title: `${resItem.slug} (${resItem.environment.toUpperCase()})`,
        ...(resItem.description ? { description: resItem.description } : {}),
        annotations,
      },
      spec: {
        type: 'environment-endpoint',
        owner: 'group:default/architecture',
        ...(resItem.systemSlug ? { system: resItem.systemSlug } : {}),
      },
    };
    entities.push(resourceEntity);
  }

  return entities;
}

export class BrownfieldInventoryEntityProvider implements EntityProvider {
  private connection?: EntityProviderConnection;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly auth: AuthService,
    private readonly logger: LoggerService,
  ) {}

  getProviderName(): string {
    return BROWNFIELD_INVENTORY_PROVIDER_ID;
  }

  async connect(connection: EntityProviderConnection): Promise<void> {
    this.connection = connection;
  }

  private async fetchGovernedEntityNames(): Promise<{
    Component: Set<string>;
    API: Set<string>;
    Resource: Set<string>;
  }> {
    const result = {
      Component: new Set<string>(),
      API: new Set<string>(),
      Resource: new Set<string>(),
    };
    try {
      const catalogClient = new CatalogClient({ discoveryApi: this.discovery });
      const own = await this.auth.getOwnServiceCredentials();
      const { token } = await this.auth.getPluginRequestToken({
        onBehalfOf: own,
        targetPluginId: 'catalog',
      });
      const res = await catalogClient.getEntities(
        {
          filter: [{ kind: 'Component' }, { kind: 'API' }, { kind: 'Resource' }],
          fields: ['kind', 'metadata.name', 'metadata.annotations'],
        },
        { token },
      );
      for (const e of res.items) {
        const origin =
          e.metadata.annotations?.[ANNOTATION_ORIGIN_LOCATION] ?? '';
        if (
          !origin.startsWith(`${BROWNFIELD_INVENTORY_PROVIDER_ID}:`) &&
          !origin.startsWith('uat-k8s-brownfield:')
        ) {
          const kind = e.kind as keyof typeof result;
          if (result[kind]) {
            result[kind].add(e.metadata.name.toLowerCase());
          }
        }
      }
    } catch {
      // Catalog may still be bootstrapping
    }
    return result;
  }

  async sync(): Promise<void> {
    if (!this.connection) return;
    try {
      const baseUrl = await this.discovery.getBaseUrl('org-governance');
      const own = await this.auth.getOwnServiceCredentials();
      const { token } = await this.auth.getPluginRequestToken({
        onBehalfOf: own,
        targetPluginId: 'org-governance',
      });
      const res = await fetch(`${baseUrl}/internal/catalog-snapshot`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;

      const snapshot = (await res.json()) as GovernanceCatalogSnapshot;
      const governedNamesByKind = await this.fetchGovernedEntityNames();

      const entities = buildBrownfieldInventoryEntities({
        components: snapshot.components,
        apis: snapshot.apis,
        resources: snapshot.resources,
        governedNamesByKind,
      });

      await this.connection.applyMutation({
        type: 'full',
        entities: entities.map(entity => ({
          entity,
          locationKey: BROWNFIELD_INVENTORY_PROVIDER_ID,
        })),
      });

      this.logger.info(
        `BrownfieldInventoryEntityProvider synced ${entities.length} brownfield entities (components=${snapshot.components.length}, apis=${snapshot.apis.length}, resources=${snapshot.resources.length})`,
      );
    } catch (err) {
      this.logger.debug?.(
        `BrownfieldInventoryEntityProvider sync skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
