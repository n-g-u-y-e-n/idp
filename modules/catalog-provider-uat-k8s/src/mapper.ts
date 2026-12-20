import { Entity } from '@backstage/catalog-model';
import {
  canonicalizeExternalSystem,
  IDP_ANNOTATIONS,
  ObservedEdgeRecord,
  ObservedNodeRecord,
  sanitizeEntityName,
} from '@internal/shared-types';
import {
  assertNonProdTarget,
  redactRecord,
} from '@internal/integration-core';
import { UatArgoCdAppSnapshot, UatClusterSnapshot } from './types';

export interface MappedUatClusterResult {
  entities: Entity[];
  nodes: ObservedNodeRecord[];
  edges: ObservedEdgeRecord[];
}

function extractGitLabSlugAndGroup(repoUrl: string): {
  projectSlug?: string;
  gitlabGroup?: string;
} {
  try {
    const cleaned = repoUrl.replace(/\.git$/i, '').trim();
    const url = new URL(cleaned);
    const segments = url.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (segments.length < 2) {
      return {};
    }
    const projectSlug = segments.join('/');
    // GitLab folder group = immediate parent group or top subgroup
    const gitlabGroup =
      segments.length >= 3 ? segments[segments.length - 2] : segments[0];
    return { projectSlug, gitlabGroup };
  } catch {
    return {};
  }
}

function extractHttpUrls(value: string): string[] {
  const matches = value.match(/https?:\/\/[a-zA-Z0-9._:-]+(?:\/[^\s"']*)?/g);
  return matches ?? [];
}

function findMatchingArgoApp(
  deploymentName: string,
  namespace: string,
  labels: Record<string, string>,
  argoApps: UatArgoCdAppSnapshot[],
): UatArgoCdAppSnapshot | undefined {
  const explicitApp =
    labels['argocd.argoproj.io/instance'] ?? labels['app.kubernetes.io/instance'];
  if (explicitApp) {
    const exact = argoApps.find(a => a.name === explicitApp);
    if (exact) {
      return exact;
    }
  }
  return argoApps.find(
    a =>
      a.destinationNamespace === namespace &&
      (a.name === deploymentName ||
        a.name.startsWith(`${deploymentName}-`) ||
        a.name.endsWith(`-${deploymentName}`)),
  );
}

/**
 * Pure mapper converting a read-only UAT K8s snapshot (Deployments, Services,
 * redacted ConfigMaps, ArgoCD Applications, Istio CRDs) into clean Backstage entities
 * and directional Stage 1 Observed lineage edges.
 */
export function mapUatClusterSnapshot(
  snapshot: UatClusterSnapshot,
  excludedServices: string[] = [],
): MappedUatClusterResult {
  // Enforce SRS NFR-SEC-021 unconditionally
  assertNonProdTarget(snapshot.clusterName, 'uat-k8s-provider');

  const excludedSet = new Set(excludedServices.map(s => s.toLowerCase()));
  const entities: Entity[] = [];
  const nodes: ObservedNodeRecord[] = [];
  const edges: ObservedEdgeRecord[] = [];

  const serviceNameSet = new Set<string>();
  for (const dep of snapshot.deployments) {
    serviceNameSet.add(sanitizeEntityName(dep.name));
  }
  for (const svc of snapshot.services) {
    serviceNameSet.add(sanitizeEntityName(svc.name));
  }

  const configMapByKey = new Map<string, Record<string, string>>();
  for (const cm of snapshot.configMaps) {
    configMapByKey.set(`${cm.namespace}/${cm.name}`, redactRecord(cm.data));
  }

  const externalSystemsSeen = new Map<
    string,
    { entityName: string; title: string; canonicalName: string }
  >();
  const gitlabGroupsSeen = new Set<string>();

  for (const dep of snapshot.deployments) {
    const componentName = sanitizeEntityName(dep.name);
    const componentRef = `component:default/${componentName}`;
    const isExcluded = excludedSet.has(componentName);

    const argoApp = findMatchingArgoApp(
      dep.name,
      dep.namespace,
      dep.labels,
      snapshot.argoApplications,
    );
    const { projectSlug, gitlabGroup } = argoApp
      ? extractGitLabSlugAndGroup(argoApp.repoUrl)
      : {
          projectSlug: dep.annotations['gitlab.com/project-slug'],
          gitlabGroup:
            dep.labels['idp.ocb.vn/gitlab-group'] ??
            dep.labels['app.kubernetes.io/part-of'] ??
            dep.namespace,
        };

    const resolvedGroup = gitlabGroup ?? dep.namespace;
    gitlabGroupsSeen.add(resolvedGroup);

    const matchingPolicies = snapshot.istioPolicies
      .filter(p => p.namespace === dep.namespace)
      .map(p => `${p.kind}:${p.name}`);

    const dependsOnTargets = new Set<string>();
    const callsExternalTargets = new Set<string>();

    // 1. Inspect redacted ConfigMaps referenced by the Deployment for internal/external endpoints
    for (const cmName of dep.envConfigMapRefs) {
      const cmData = configMapByKey.get(`${dep.namespace}/${cmName}`);
      if (!cmData) {
        continue;
      }
      for (const [key, val] of Object.entries(cmData)) {
        const urls = extractHttpUrls(val);
        for (const rawUrl of urls) {
          let hostname = '';
          try {
            hostname = new URL(rawUrl).hostname.toLowerCase();
          } catch {
            continue;
          }
          const shortHost = sanitizeEntityName(hostname.split('.')[0]);
          if (serviceNameSet.has(shortHost) && shortHost !== componentName) {
            const targetRef = `component:default/${shortHost}`;
            dependsOnTargets.add(targetRef);
            edges.push({
              sourceEntityRef: componentRef,
              targetEntityRef: targetRef,
              relationType: 'dependsOn',
              provenance: 'observed',
              confidence: 'high',
              sources: ['uat-k8s'],
              evidence: [
                {
                  source: 'uat-k8s',
                  extractor: 'k8s-configmap-url',
                  detail: `ConfigMap ${cmName}[${key}] targets internal service ${shortHost}`,
                  location: `${dep.namespace}/configmap/${cmName}`,
                  observedAt: snapshot.collectedAt,
                },
              ],
              lastSeenAt: snapshot.collectedAt,
            });
          } else if (
            !hostname.endsWith('.svc.cluster.local') &&
            hostname !== 'localhost' &&
            hostname !== '127.0.0.1'
          ) {
            const ext = canonicalizeExternalSystem(rawUrl);
            callsExternalTargets.add(ext.entityRef);
            externalSystemsSeen.set(ext.entityRef, {
              entityName: sanitizeEntityName(`ext-${ext.canonicalName}`),
              title: ext.title,
              canonicalName: ext.canonicalName,
            });
            edges.push({
              sourceEntityRef: componentRef,
              targetEntityRef: ext.entityRef,
              relationType: 'callsExternal',
              provenance: 'observed',
              confidence: 'high',
              sources: ['uat-k8s'],
              evidence: [
                {
                  source: 'uat-k8s',
                  extractor: 'k8s-configmap-url',
                  detail: `ConfigMap ${cmName}[${key}] points to external host ${hostname} (${ext.title})`,
                  location: `${dep.namespace}/configmap/${cmName}`,
                  observedAt: snapshot.collectedAt,
                },
              ],
              lastSeenAt: snapshot.collectedAt,
            });
          }
        }
      }
    }

    // 2. Inspect Istio VirtualServices in the same namespace
    for (const vs of snapshot.virtualServices) {
      if (vs.namespace !== dep.namespace) {
        continue;
      }
      const touchesDep = vs.hosts.some(
        h => sanitizeEntityName(h.split('.')[0]) === componentName,
      );
      if (!touchesDep) {
        continue;
      }
      for (const destHost of vs.destinationHosts) {
        const destShort = sanitizeEntityName(destHost.split('.')[0]);
        if (serviceNameSet.has(destShort) && destShort !== componentName) {
          const targetRef = `component:default/${destShort}`;
          dependsOnTargets.add(targetRef);
          edges.push({
            sourceEntityRef: componentRef,
            targetEntityRef: targetRef,
            relationType: 'dependsOn',
            provenance: 'observed',
            confidence: 'high',
            sources: ['uat-k8s'],
            evidence: [
              {
                source: 'uat-k8s',
                extractor: 'istio-virtualservice',
                detail: `VirtualService ${vs.name} routes to ${destHost}`,
                location: `${vs.namespace}/virtualservice/${vs.name}`,
                observedAt: snapshot.collectedAt,
              },
            ],
            lastSeenAt: snapshot.collectedAt,
          });
        }
      }
    }

    // 3. Inspect Istio ServiceEntries in the same namespace (outbound external systems)
    for (const se of snapshot.serviceEntries) {
      if (se.namespace !== dep.namespace) {
        continue;
      }
      for (const host of se.hosts) {
        const ext = canonicalizeExternalSystem(host);
        externalSystemsSeen.set(ext.entityRef, {
          entityName: sanitizeEntityName(`ext-${ext.canonicalName}`),
          title: ext.title,
          canonicalName: ext.canonicalName,
        });
      }
    }

    const annotations: Record<string, string> = {
      'backstage.io/managed-by-location': `uat-k8s:${snapshot.clusterName}/${dep.namespace}/${dep.name}`,
      'backstage.io/managed-by-origin-location': `uat-k8s:${snapshot.clusterName}`,
      'backstage.io/kubernetes-id': dep.labels['backstage.io/kubernetes-id'] ?? dep.name,
      'backstage.io/kubernetes-namespace': dep.namespace,
      [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
      [IDP_ANNOTATIONS.ENVIRONMENT]: 'uat',
      [IDP_ANNOTATIONS.GITLAB_GROUP]: resolvedGroup,
      [IDP_ANNOTATIONS.DEPLOYED_IMAGE]: dep.image,
      [IDP_ANNOTATIONS.K8S_NAMESPACE]: dep.namespace,
      [IDP_ANNOTATIONS.LAST_OBSERVED_AT]: snapshot.collectedAt,
    };
    if (projectSlug) {
      annotations['gitlab.com/project-slug'] = projectSlug;
    }
    if (argoApp) {
      annotations['argocd/app-name'] = argoApp.name;
    }
    if (matchingPolicies.length > 0) {
      annotations[IDP_ANNOTATIONS.ISTIO_POLICIES] = matchingPolicies.join(',');
    }
    if (isExcluded) {
      annotations[IDP_ANNOTATIONS.EXCLUDED] = 'true';
    }

    const componentType = componentName.includes('adapter')
      ? 'adapter'
      : componentName.includes('worker')
        ? 'worker'
        : 'service';

    entities.push({
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Component',
      metadata: {
        name: componentName,
        namespace: 'default',
        title: dep.name,
        description: `Observed live UAT service in namespace "${dep.namespace}" (${dep.image})`,
        annotations,
        tags: ['observed', 'uat', sanitizeEntityName(resolvedGroup)],
      },
      spec: {
        type: componentType,
        lifecycle: 'experimental',
        owner: dep.labels['idp.ocb.vn/owner'] ?? 'group:default/observed-unowned',
        system: `system:default/${sanitizeEntityName(`grp-${resolvedGroup}`)}`,
        dependsOn: Array.from(dependsOnTargets),
        callsExternal: Array.from(callsExternalTargets),
      },
    });

    nodes.push({
      entityRef: componentRef,
      kind: 'Component',
      type: componentType,
      name: componentName,
      title: dep.name,
      gitlabGroup: resolvedGroup,
      provenance: 'observed',
      excluded: isExcluded,
      metadata: {
        namespace: dep.namespace,
        image: dep.image,
        replicas: dep.replicas,
        readyReplicas: dep.readyReplicas,
        hasReadinessProbe: dep.hasReadinessProbe,
        hasResourceLimits: dep.hasResourceLimits,
        argoApp: argoApp?.name,
        argoSyncStatus: argoApp?.syncStatus,
        argoHealthStatus: argoApp?.healthStatus,
        gitlabProjectSlug: projectSlug,
        istioPolicies: matchingPolicies,
      },
      lastSeenAt: snapshot.collectedAt,
    });
  }

  // Emit observed GitLab folder Systems (non-hierarchical grouping per graph.pdf)
  for (const grp of gitlabGroupsSeen) {
    const sysName = sanitizeEntityName(`grp-${grp}`);
    entities.push({
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'System',
      metadata: {
        name: sysName,
        namespace: 'default',
        title: grp,
        description: `GitLab folder group "${grp}" (flat grouping, non-hierarchical)`,
        annotations: {
          'backstage.io/managed-by-location': `uat-k8s:${snapshot.clusterName}/group/${grp}`,
          'backstage.io/managed-by-origin-location': `uat-k8s:${snapshot.clusterName}`,
          [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
        },
      },
      spec: {
        owner: 'group:default/architecture',
        type: 'gitlab-group',
      },
    });
  }

  // Emit observed canonical External Systems
  for (const [extRef, ext] of externalSystemsSeen.entries()) {
    entities.push({
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Resource',
      metadata: {
        name: ext.entityName,
        namespace: 'default',
        title: ext.title,
        description: `Observed external system (${ext.title})`,
        annotations: {
          'backstage.io/managed-by-location': `uat-k8s:${snapshot.clusterName}/external/${ext.canonicalName}`,
          'backstage.io/managed-by-origin-location': `uat-k8s:${snapshot.clusterName}`,
          [IDP_ANNOTATIONS.PROVENANCE]: 'observed',
        },
        tags: ['observed', 'external-system'],
      },
      spec: {
        type: 'external-system',
        owner: 'group:default/architecture',
      },
    });

    nodes.push({
      entityRef: extRef,
      kind: 'Resource',
      type: 'external-system',
      name: ext.entityName,
      title: ext.title,
      provenance: 'observed',
      lastSeenAt: snapshot.collectedAt,
    });
  }

  return { entities, nodes, edges };
}
