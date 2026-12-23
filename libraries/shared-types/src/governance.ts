export type OrgUnitType = 'division' | 'department' | 'stream' | 'squad';

export type OrgMemberRole =
  | 'member'
  | 'squad_lead'
  | 'tech_lead'
  | 'contributor';

export type OwnershipMatchType =
  | 'exact_component'
  | 'gitlab_path_glob'
  | 'k8s_namespace';

export type OwnershipProvenanceTier =
  | 'governed'
  | 'claimed'
  | 'rule-matched'
  | 'observed';

export type RbacPolicyEffect = 'allow' | 'conditional_owner' | 'deny';

export interface OrgUnitRecord {
  slug: string;
  unitType: OrgUnitType;
  parentSlug?: string | null;
  title: string;
  description?: string | null;
  defaultDomainSlug?: string | null;
  gitlabGroupPath?: string | null;
  jiraProjectKey?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FunctionalDivisionRecord {
  slug: string;
  code: string;
  title: string;
  description?: string | null;
  color?: string | null;
  displayOrder: number;
  updatedAt: string;
}

export interface OrgUserRecord {
  userSlug: string;
  email?: string | null;
  displayName: string;
  functionalDivisionSlug?: string | null;
  hasPassword?: boolean;
  entraOid?: string | null;
  gitlabUserId?: number | null;
  gitlabUsername?: string | null;
  gitlabWebUrl?: string | null;
  notes?: string | null;
  enabled: boolean;
  firstLoginAt?: string | null;
  lastLoginAt?: string | null;
  updatedAt: string;
}

export interface OrgMembershipRecord {
  unitSlug: string;
  userSlug: string;
  memberRole: OrgMemberRole;
  createdAt: string;
}

export interface ArchDomainRecord {
  slug: string;
  title: string;
  description?: string | null;
  ownerUnitSlug?: string | null;
  updatedAt: string;
}

export interface ArchSystemRecord {
  slug: string;
  domainSlug?: string | null;
  ownerUnitSlug?: string | null;
  title: string;
  description?: string | null;
  updatedAt: string;
}

export interface OwnershipRuleRecord {
  id: number;
  matchType: OwnershipMatchType;
  pattern: string;
  ownerUnitSlug?: string | null;
  systemSlug?: string | null;
  domainSlug?: string | null;
  architectureLayer?: string | null;
  criticality?: string | null;
  dataClassification?: string | null;
  contributorRefs: string[];
  priority: number;
  createdBy: string;
  updatedAt: string;
}

export interface BrownfieldComponentLinkRecord {
  id: number;
  componentSlug: string;
  title: string;
  url: string;
  icon?: string | null;
}

export interface BrownfieldComponentRecord {
  slug: string;
  rawName: string;
  title: string;
  componentType: string;
  description?: string | null;
  legacyOwner?: string | null;
  legacySystem?: string | null;
  projectPath?: string | null;
  catalogBranch?: string | null;
  latestPushBy?: string | null;
  latestPushEmail?: string | null;
  latestPushAt?: string | null;
  latestPushBranch?: string | null;
  versionTag?: string | null;
  importedProjects: string[];
  dependencyGraph: Record<string, unknown>;
  links?: BrownfieldComponentLinkRecord[];
  updatedAt: string;
}

export interface BrownfieldApiRecord {
  slug: string;
  rawName: string;
  title: string;
  apiType: string;
  sourceComponentSlug?: string | null;
  legacySystem?: string | null;
  projectPath?: string | null;
  urlList: unknown[];
  urlDetails: unknown;
  updatedAt: string;
}

export interface BrownfieldResourceRecord {
  id: number;
  slug: string;
  systemSlug?: string | null;
  environment: string;
  endpointUrl?: string | null;
  port?: string | null;
  description?: string | null;
  hasLegacySecretFlagged: boolean;
  createdBy?: string | null;
  updatedAt: string;
}

export interface GovernedK8sContextItem {
  contextName: string;
  namespace?: string | null;
  kubeUser?: string | null;
  isDefault: boolean;
  enabled: boolean;
}

export interface GovernedK8sClusterRecord {
  clusterKey: string;
  displayName: string;
  apiServer: string;
  authType: string;
  defaultNamespace?: string | null;
  caCert?: string | null;
  meshNamespaces: string[];
  contexts: GovernedK8sContextItem[];
  metadata: Record<string, unknown>;
  skipTlsVerify: boolean;
  enabled: boolean;
  updatedAt: string;
}

export interface DecryptedGovernedK8sCluster extends GovernedK8sClusterRecord {
  token?: string;
  clientCert?: string;
  clientKey?: string;
  kubeconfig?: string;
}

export interface PlatformSettingRecord {
  settingKey: string;
  value: string;
  isSecret: boolean;
  updatedAt: string;
}

export interface PlatformSettingVersionRecord {
  id: number;
  environment: string;
  redactedSettings: Record<string, unknown>;
  updatedBy?: string | null;
  createdAt: string;
}

export interface AuditEventRecord {
  eventId: string;
  occurredAt: string;
  actor: string;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  environment: string;
  result: 'SUCCESS' | 'DENIED' | 'FAILURE';
  correlationId: string;
  message?: string | null;
  metadata?: Record<string, unknown>;
}

export interface RbacRoleRecord {
  roleSlug: string;
  title: string;
  description?: string | null;
  isSystem: boolean;
  updatedAt: string;
}

export interface RbacRoleSubjectRecord {
  roleSlug: string;
  subjectRef: string;
  createdAt: string;
}

export interface RbacRolePolicyRecord {
  roleSlug: string;
  permissionName: string;
  effect: RbacPolicyEffect;
  updatedAt: string;
}

export interface DiscoveredPermissionDescriptor {
  name: string;
  pluginId: string;
  action?: 'create' | 'read' | 'update' | 'delete';
  resourceType?: string;
  supportsConditionalOwner: boolean;
  description?: string;
}

export interface JitSignInRequest {
  email: string;
  displayName?: string;
  entraOid?: string;
  requestedSlug?: string;
}

export interface JitSignInResponse {
  userSlug: string;
  userEntityRef: string;
  email: string;
  displayName: string;
  enabled: boolean;
  ownershipEntityRefs: string[];
  roles: string[];
  created: boolean;
}

export interface GovernanceCatalogSnapshot {
  functionalDivisions?: FunctionalDivisionRecord[];
  units: OrgUnitRecord[];
  users: OrgUserRecord[];
  memberships: OrgMembershipRecord[];
  domains: ArchDomainRecord[];
  systems: ArchSystemRecord[];
  roles: RbacRoleRecord[];
  roleSubjects: RbacRoleSubjectRecord[];
  components: BrownfieldComponentRecord[];
  apis: BrownfieldApiRecord[];
  resources: BrownfieldResourceRecord[];
}

export interface LegacyMigrationSummary {
  runId: string;
  checksum: string;
  status: 'completed' | 'skipped_unchanged' | 'failed';
  tableCounts: Record<string, number>;
  gitlabCatalogArchive?: Record<string, unknown> | null;
  startedAt: string;
  finishedAt: string;
  errorMessage?: string | null;
}

export interface GovernanceSummaryStats {
  functionalDivisionCount?: number;
  unitCount: number;
  squadCount: number;
  userCount: number;
  domainCount: number;
  systemCount: number;
  ownershipRuleCount: number;
  brownfieldComponentCount: number;
  brownfieldApiCount: number;
  brownfieldResourceCount: number;
  roleCount: number;
  auditEventCount: number;
  lastMigrationRun?: LegacyMigrationSummary | null;
}
