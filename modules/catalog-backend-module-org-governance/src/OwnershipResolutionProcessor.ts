import {
  AuthService,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import {
  ANNOTATION_ORIGIN_LOCATION,
  Entity,
} from '@backstage/catalog-model';
import { CatalogProcessor } from '@backstage/plugin-catalog-node';
import {
  IDP_ANNOTATIONS,
  OwnershipRuleRecord,
} from '@internal/shared-types';
import { BROWNFIELD_INVENTORY_PROVIDER_ID } from './BrownfieldInventoryEntityProvider';
import { ORG_ENTITY_PROVIDER_ID } from './OrgEntityProvider';

export function globMatchesPath(globPattern: string, targetPath: string): boolean {
  const pat = globPattern.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  const target = targetPath.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (!pat || !target) return false;
  if (pat === target) return true;

  // Support trailing /** prefix matching cleanly and full glob regex
  if (pat.endsWith('/**')) {
    const prefix = pat.slice(0, -3);
    if (target === prefix || target.startsWith(`${prefix}/`)) {
      return true;
    }
  }

  const escaped = pat
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLE_STAR__/g, '.*');
  const regex = new RegExp(`^${escaped}$`, 'i');
  return regex.test(target);
}

export function applyOwnershipResolutionToEntity(
  entity: Entity,
  rules: OwnershipRuleRecord[],
): Entity {
  if (
    entity.kind !== 'Component' &&
    entity.kind !== 'API' &&
    entity.kind !== 'Resource'
  ) {
    return entity;
  }

  const origin =
    entity.metadata.annotations?.[ANNOTATION_ORIGIN_LOCATION] ?? '';
  if (origin.startsWith(`${ORG_ENTITY_PROVIDER_ID}:`)) {
    return entity;
  }

  const isBrownfieldOrigin =
    origin.startsWith(`${BROWNFIELD_INVENTORY_PROVIDER_ID}:`) ||
    origin.startsWith('uat-k8s-brownfield:');

  const entityName = entity.metadata.name.toLowerCase();
  const projectSlug =
    entity.metadata.annotations?.['gitlab.com/project-slug']?.toLowerCase();
  const k8sNamespace = (
    entity.metadata.annotations?.[IDP_ANNOTATIONS.K8S_NAMESPACE] ??
    entity.metadata.annotations?.['backstage.io/kubernetes-namespace']
  )?.toLowerCase();

  // Sort rules deterministically by priority DESC, id ASC
  const sorted = [...rules].sort(
    (a, b) => b.priority - a.priority || a.id - b.id,
  );

  const exactMatch = sorted.find(
    r =>
      r.matchType === 'exact_component' &&
      r.pattern.toLowerCase() === entityName,
  );

  const globOrNsMatches = sorted.filter(r => {
    if (r.matchType === 'gitlab_path_glob' && projectSlug) {
      return globMatchesPath(r.pattern, projectSlug);
    }
    if (r.matchType === 'k8s_namespace' && k8sNamespace) {
      return r.pattern.trim().toLowerCase() === k8sNamespace;
    }
    return false;
  });

  // Collect cross-squad contributors from any matching rules
  const contributors = new Set<string>();
  const existingContrib =
    entity.metadata.annotations?.[IDP_ANNOTATIONS.CONTRIBUTORS];
  if (existingContrib) {
    for (const ref of existingContrib.split(',')) {
      if (ref.trim()) contributors.add(ref.trim().toLowerCase());
    }
  }
  if (exactMatch) {
    for (const ref of exactMatch.contributorRefs) {
      if (ref.trim()) contributors.add(ref.trim().toLowerCase());
    }
  }
  for (const m of globOrNsMatches) {
    for (const ref of m.contributorRefs) {
      if (ref.trim()) contributors.add(ref.trim().toLowerCase());
    }
  }

  const nextAnnotations: Record<string, string> = {
    ...(entity.metadata.annotations ?? {}),
  };
  if (contributors.size > 0) {
    nextAnnotations[IDP_ANNOTATIONS.CONTRIBUTORS] =
      Array.from(contributors).join(',');
  }

  const nextSpec: NonNullable<Entity['spec']> = {
    ...(entity.spec ?? {}),
  };
  if (contributors.size > 0) {
    nextSpec.contributors = Array.from(contributors);
  }

  // Tier 1: governed (explicit Git catalog-info.yaml or static YAML file)
  if (!isBrownfieldOrigin) {
    nextAnnotations[IDP_ANNOTATIONS.PROVENANCE] = 'governed';
    nextAnnotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'matched';
    return {
      ...entity,
      metadata: {
        ...entity.metadata,
        annotations: nextAnnotations,
      },
      spec: nextSpec,
    };
  }

  // Tier 2: claimed (exact_component rule with owner)
  const ruleOwner =
    exactMatch?.ownerUnitSlug ??
    globOrNsMatches.find(r => Boolean(r.ownerUnitSlug))?.ownerUnitSlug;
  const ruleSystem =
    exactMatch?.systemSlug ??
    globOrNsMatches.find(r => Boolean(r.systemSlug))?.systemSlug;
  const ruleLayer =
    exactMatch?.architectureLayer ??
    globOrNsMatches.find(r => Boolean(r.architectureLayer))?.architectureLayer;
  const ruleCriticality =
    exactMatch?.criticality ??
    globOrNsMatches.find(r => Boolean(r.criticality))?.criticality;
  const ruleDataClass =
    exactMatch?.dataClassification ??
    globOrNsMatches.find(r => Boolean(r.dataClassification))
      ?.dataClassification;

  if (exactMatch && exactMatch.ownerUnitSlug) {
    nextSpec.owner = `group:default/${exactMatch.ownerUnitSlug}`;
    if (ruleSystem) nextSpec.system = ruleSystem;
    if (ruleLayer) nextAnnotations[IDP_ANNOTATIONS.ARCHITECTURE_LAYER] = ruleLayer;
    if (ruleCriticality)
      nextAnnotations[IDP_ANNOTATIONS.CRITICALITY] = ruleCriticality;
    if (ruleDataClass)
      nextAnnotations[IDP_ANNOTATIONS.DATA_CLASSIFICATION] = ruleDataClass;
    nextAnnotations[IDP_ANNOTATIONS.PROVENANCE] = 'claimed';
    nextAnnotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'matched';
    return {
      ...entity,
      metadata: {
        ...entity.metadata,
        annotations: nextAnnotations,
      },
      spec: nextSpec,
    };
  }

  // Tier 3: rule-matched (gitlab_path_glob or k8s_namespace)
  if (ruleOwner || ruleSystem) {
    if (ruleOwner) {
      nextSpec.owner = `group:default/${ruleOwner}`;
    }
    if (ruleSystem) {
      nextSpec.system = ruleSystem;
    }
    if (ruleLayer) nextAnnotations[IDP_ANNOTATIONS.ARCHITECTURE_LAYER] = ruleLayer;
    if (ruleCriticality)
      nextAnnotations[IDP_ANNOTATIONS.CRITICALITY] = ruleCriticality;
    if (ruleDataClass)
      nextAnnotations[IDP_ANNOTATIONS.DATA_CLASSIFICATION] = ruleDataClass;

    if (ruleOwner) {
      nextAnnotations[IDP_ANNOTATIONS.PROVENANCE] = 'rule-matched';
      nextAnnotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'matched';
      return {
        ...entity,
        metadata: {
          ...entity.metadata,
          annotations: nextAnnotations,
        },
        spec: nextSpec,
      };
    }
  }

  // Tier 4: observed / unmatched
  nextAnnotations[IDP_ANNOTATIONS.PROVENANCE] = 'observed';
  const currentOwner = String(nextSpec.owner ?? '');
  if (
    !currentOwner ||
    currentOwner === 'group:default/unassigned' ||
    currentOwner === 'group:default/architecture'
  ) {
    nextAnnotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'unmatched';
  } else {
    nextAnnotations[IDP_ANNOTATIONS.RECONCILIATION_STATUS] = 'legacy-hint';
  }

  return {
    ...entity,
    metadata: {
      ...entity.metadata,
      annotations: nextAnnotations,
    },
    spec: nextSpec,
  };
}

export class OwnershipResolutionProcessor implements CatalogProcessor {
  private cachedRules: OwnershipRuleRecord[] = [];
  private cacheExpiresAt = 0;
  private inFlight?: Promise<OwnershipRuleRecord[]>;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly auth: AuthService,
    private readonly logger: LoggerService,
    private readonly cacheTtlMs = 15_000,
  ) {}

  getProcessorName(): string {
    return 'OwnershipResolutionProcessor';
  }

  invalidateCache(): void {
    this.cacheExpiresAt = 0;
  }

  private async getRules(): Promise<OwnershipRuleRecord[]> {
    const now = Date.now();
    if (now < this.cacheExpiresAt) {
      return this.cachedRules;
    }
    if (!this.inFlight) {
      this.inFlight = (async () => {
        try {
          const baseUrl = await this.discovery.getBaseUrl('org-governance');
          const own = await this.auth.getOwnServiceCredentials();
          const { token } = await this.auth.getPluginRequestToken({
            onBehalfOf: own,
            targetPluginId: 'org-governance',
          });
          const res = await fetch(`${baseUrl}/internal/ownership-rules`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const body = (await res.json()) as {
              items?: OwnershipRuleRecord[];
            };
            this.cachedRules = Array.isArray(body.items) ? body.items : [];
            this.cacheExpiresAt = Date.now() + this.cacheTtlMs;
          }
        } catch (err) {
          this.logger.debug?.(
            `OwnershipResolutionProcessor rules fetch skipped: ${err instanceof Error ? err.message : String(err)}`,
          );
        } finally {
          this.inFlight = undefined;
        }
        return this.cachedRules;
      })();
    }
    return this.inFlight;
  }

  async preProcessEntity(entity: Entity): Promise<Entity> {
    if (
      entity.kind !== 'Component' &&
      entity.kind !== 'API' &&
      entity.kind !== 'Resource'
    ) {
      return entity;
    }
    const rules = await this.getRules();
    return applyOwnershipResolutionToEntity(entity, rules);
  }
}
