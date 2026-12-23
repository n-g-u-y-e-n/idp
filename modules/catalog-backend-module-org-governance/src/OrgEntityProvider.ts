import {
  AuthService,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import {
  ANNOTATION_LOCATION,
  ANNOTATION_ORIGIN_LOCATION,
  DEFAULT_NAMESPACE,
  DomainEntity,
  Entity,
  GroupEntity,
  SystemEntity,
  UserEntity,
} from '@backstage/catalog-model';
import {
  EntityProvider,
  EntityProviderConnection,
} from '@backstage/plugin-catalog-node';
import {
  GovernanceCatalogSnapshot,
  IDP_ANNOTATIONS,
  sanitizeEntityName,
} from '@internal/shared-types';

export const ORG_ENTITY_PROVIDER_ID = 'org-governance-control-plane';

export function buildOrgCatalogEntities(
  snapshot: Pick<
    GovernanceCatalogSnapshot,
    | 'functionalDivisions'
    | 'units'
    | 'users'
    | 'memberships'
    | 'domains'
    | 'systems'
    | 'roles'
    | 'roleSubjects'
  >,
): Entity[] {
  const entities: Entity[] = [];
  const locationKey = `${ORG_ENTITY_PROVIDER_ID}:db`;
  const baseAnnotations = {
    [ANNOTATION_LOCATION]: locationKey,
    [ANNOTATION_ORIGIN_LOCATION]: locationKey,
    [IDP_ANNOTATIONS.PROVENANCE]: 'governed',
  };

  const childrenByParent = new Map<string, string[]>();
  for (const unit of snapshot.units) {
    if (unit.parentSlug) {
      const list = childrenByParent.get(unit.parentSlug) ?? [];
      list.push(unit.slug);
      childrenByParent.set(unit.parentSlug, list);
    }
  }

  const membersByUnit = new Map<string, string[]>();
  const unitsByUser = new Map<string, Set<string>>();
  const leadRolesByUser = new Map<string, Set<string>>();

  const enabledUsers = new Set(
    snapshot.users.filter(u => u.enabled).map(u => u.userSlug),
  );

  for (const m of snapshot.memberships) {
    if (!enabledUsers.has(m.userSlug)) continue;
    const mList = membersByUnit.get(m.unitSlug) ?? [];
    mList.push(m.userSlug);
    membersByUnit.set(m.unitSlug, mList);

    const uSet = unitsByUser.get(m.userSlug) ?? new Set<string>();
    uSet.add(m.unitSlug);
    unitsByUser.set(m.userSlug, uSet);

    if (m.memberRole === 'squad_lead') {
      const leads = leadRolesByUser.get(m.userSlug) ?? new Set<string>();
      leads.add('squad-leads');
      leadRolesByUser.set(m.userSlug, leads);
    } else if (m.memberRole === 'tech_lead') {
      const leads = leadRolesByUser.get(m.userSlug) ?? new Set<string>();
      leads.add('tech-leads');
      leadRolesByUser.set(m.userSlug, leads);
    }
  }

  // Emit functional_divisions as horizontal craft Group entities (fn-<slug>)
  const usersByFunctionalDivision = new Map<string, string[]>();
  for (const user of snapshot.users) {
    if (!user.enabled || !user.functionalDivisionSlug) continue;
    const divSlug = sanitizeEntityName(user.functionalDivisionSlug);
    const list = usersByFunctionalDivision.get(divSlug) ?? [];
    list.push(user.userSlug);
    usersByFunctionalDivision.set(divSlug, list);
  }

  for (const div of snapshot.functionalDivisions ?? []) {
    const fnGroupName = sanitizeEntityName(`fn-${div.slug}`);
    const divMembers = usersByFunctionalDivision.get(div.slug) ?? [];
    for (const userSlug of divMembers) {
      const uSet = unitsByUser.get(userSlug) ?? new Set<string>();
      uSet.add(fnGroupName);
      unitsByUser.set(userSlug, uSet);
    }

    const fnGroup: GroupEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Group',
      metadata: {
        name: fnGroupName,
        namespace: DEFAULT_NAMESPACE,
        title: `${div.code} · ${div.title}`,
        ...(div.description ? { description: div.description } : {}),
        annotations: {
          ...baseAnnotations,
          [IDP_ANNOTATIONS.ORG_UNIT_TYPE]: 'functional-division',
          [IDP_ANNOTATIONS.FUNCTIONAL_DIVISION]: div.slug,
        },
      },
      spec: {
        type: 'functional-division',
        profile: {
          displayName: `${div.code} · ${div.title}`,
        },
        children: [],
        members: divMembers,
      },
    };
    entities.push(fnGroup);
  }

  // Emit org_units as Group entities
  for (const unit of snapshot.units) {
    const annotations: Record<string, string> = {
      ...baseAnnotations,
      [IDP_ANNOTATIONS.ORG_UNIT_TYPE]: unit.unitType,
    };
    if (unit.gitlabGroupPath) {
      annotations[IDP_ANNOTATIONS.GITLAB_GROUP] = unit.gitlabGroupPath;
    }
    if (unit.jiraProjectKey) {
      annotations['jira/project-key'] = unit.jiraProjectKey;
    }

    const groupEntity: GroupEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Group',
      metadata: {
        name: unit.slug,
        namespace: DEFAULT_NAMESPACE,
        title: unit.title,
        ...(unit.description ? { description: unit.description } : {}),
        annotations,
      },
      spec: {
        type: unit.unitType,
        profile: {
          displayName: unit.title,
        },
        ...(unit.parentSlug ? { parent: unit.parentSlug } : {}),
        children: childrenByParent.get(unit.slug) ?? [],
        members: membersByUnit.get(unit.slug) ?? [],
      },
    };
    entities.push(groupEntity);
  }

  // Emit RBAC role groups (role-<slug>) so user tokens & Catalog queries reflect assigned roles
  const directUsersByRole = new Map<string, string[]>();
  for (const rs of snapshot.roleSubjects) {
    if (rs.subjectRef.startsWith('user:default/')) {
      const userSlug = rs.subjectRef.slice('user:default/'.length);
      if (enabledUsers.has(userSlug)) {
        const list = directUsersByRole.get(rs.roleSlug) ?? [];
        list.push(userSlug);
        directUsersByRole.set(rs.roleSlug, list);
      }
    }
  }

  for (const role of snapshot.roles) {
    const roleGroupName = sanitizeEntityName(`role-${role.roleSlug}`);
    const roleMembers = directUsersByRole.get(role.roleSlug) ?? [];
    for (const userSlug of roleMembers) {
      const uSet = unitsByUser.get(userSlug) ?? new Set<string>();
      uSet.add(roleGroupName);
      unitsByUser.set(userSlug, uSet);
    }

    const roleGroup: GroupEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Group',
      metadata: {
        name: roleGroupName,
        namespace: DEFAULT_NAMESPACE,
        title: `Role: ${role.title}`,
        ...(role.description ? { description: role.description } : {}),
        annotations: {
          ...baseAnnotations,
          [IDP_ANNOTATIONS.ORG_UNIT_TYPE]: 'rbac-role',
        },
      },
      spec: {
        type: 'role',
        profile: { displayName: role.title },
        children: [],
        members: roleMembers,
      },
    };
    entities.push(roleGroup);
  }

  // Emit enabled org_users as User entities
  for (const user of snapshot.users) {
    if (!user.enabled) continue;
    const annotations: Record<string, string> = {
      ...baseAnnotations,
    };
    if (user.entraOid) {
      annotations['microsoft.com/user-id'] = user.entraOid;
    }
    if (user.gitlabUsername) {
      annotations['gitlab.com/user-login'] = user.gitlabUsername;
    }
    if (user.gitlabUserId !== null && user.gitlabUserId !== undefined) {
      annotations['gitlab.com/user-id'] = String(user.gitlabUserId);
    }
    if (user.functionalDivisionSlug) {
      const divSlug = sanitizeEntityName(user.functionalDivisionSlug);
      annotations[IDP_ANNOTATIONS.FUNCTIONAL_DIVISION] = divSlug;
    }

    const memberOf = new Set<string>(unitsByUser.get(user.userSlug) ?? []);
    if (user.functionalDivisionSlug) {
      memberOf.add(
        sanitizeEntityName(`fn-${user.functionalDivisionSlug}`),
      );
    }
    for (const leadGroup of leadRolesByUser.get(user.userSlug) ?? []) {
      memberOf.add(leadGroup);
    }

    const userEntity: UserEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'User',
      metadata: {
        name: user.userSlug,
        namespace: DEFAULT_NAMESPACE,
        title: user.displayName,
        ...(user.notes ? { description: user.notes } : {}),
        annotations,
      },
      spec: {
        profile: {
          displayName: user.displayName,
          ...(user.email ? { email: user.email } : {}),
        },
        memberOf: Array.from(memberOf),
      },
    };
    entities.push(userEntity);
  }

  // Emit arch_domains as Domain entities
  for (const dom of snapshot.domains) {
    const domainEntity: DomainEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'Domain',
      metadata: {
        name: dom.slug,
        namespace: DEFAULT_NAMESPACE,
        title: dom.title,
        ...(dom.description ? { description: dom.description } : {}),
        annotations: { ...baseAnnotations },
      },
      spec: {
        owner: dom.ownerUnitSlug
          ? `group:default/${dom.ownerUnitSlug}`
          : 'group:default/architecture',
      },
    };
    entities.push(domainEntity);
  }

  // Emit arch_systems as System entities (all 84 systems)
  for (const sys of snapshot.systems) {
    const systemEntity: SystemEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'System',
      metadata: {
        name: sys.slug,
        namespace: DEFAULT_NAMESPACE,
        title: sys.title,
        ...(sys.description ? { description: sys.description } : {}),
        annotations: { ...baseAnnotations },
      },
      spec: {
        owner: sys.ownerUnitSlug
          ? `group:default/${sys.ownerUnitSlug}`
          : 'group:default/architecture',
        ...(sys.domainSlug ? { domain: sys.domainSlug } : {}),
      },
    };
    entities.push(systemEntity);
  }

  return entities;
}

export class OrgEntityProvider implements EntityProvider {
  private connection?: EntityProviderConnection;

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly auth: AuthService,
    private readonly logger: LoggerService,
  ) {}

  getProviderName(): string {
    return ORG_ENTITY_PROVIDER_ID;
  }

  async connect(connection: EntityProviderConnection): Promise<void> {
    this.connection = connection;
  }

  async fetchSnapshot(): Promise<GovernanceCatalogSnapshot | null> {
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
      if (!res.ok) {
        return null;
      }
      return (await res.json()) as GovernanceCatalogSnapshot;
    } catch (err) {
      this.logger.debug?.(
        `OrgEntityProvider snapshot fetch skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  async sync(): Promise<void> {
    if (!this.connection) return;
    const snapshot = await this.fetchSnapshot();
    if (!snapshot) return;

    const entities = buildOrgCatalogEntities(snapshot);
    await this.connection.applyMutation({
      type: 'full',
      entities: entities.map(entity => ({
        entity,
        locationKey: ORG_ENTITY_PROVIDER_ID,
      })),
    });

    this.logger.info(
      `OrgEntityProvider projected ${entities.length} org/domain/system entities into Software Catalog`,
    );
  }
}
