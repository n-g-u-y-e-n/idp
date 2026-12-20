/**
 * Non-production environments permitted for runtime access per SRS NFR-SEC-021.
 */
export type NonProdEnvironment = 'dev' | 'sit' | 'uat';

export type ConnectionStatus =
  | 'NOT_CONFIGURED'
  | 'VALIDATING'
  | 'CONNECTED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'INVALID'
  | 'INSUFFICIENT_PERMISSION'
  | 'UNAVAILABLE'
  | 'ORGANIZATION_MANAGED';

export type SrsModuleId =
  | 'M01'
  | 'M02'
  | 'M03'
  | 'M04'
  | 'M05'
  | 'M06'
  | 'M07'
  | 'M08'
  | 'M09'
  | 'M10'
  | 'M11'
  | 'M12';

export interface SrsModuleDescriptor {
  id: SrsModuleId;
  name: string;
  route: string;
  stage: 'foundation' | 'stage-1-observed' | 'stage-2-claimed' | 'stage-3-governed';
  status: 'active' | 'planned';
  summary: string;
}

export const SRS_MODULES: readonly SrsModuleDescriptor[] = [
  {
    id: 'M01',
    name: 'My Workspace',
    route: '/workspace',
    stage: 'stage-2-claimed',
    status: 'planned',
    summary: 'Personal Jira & Redmine tasks, MRs, pipelines, and alerts.',
  },
  {
    id: 'M02',
    name: 'Squad Hub',
    route: '/squads',
    stage: 'stage-2-claimed',
    status: 'planned',
    summary: 'Squad ownership, DORA metrics, vulnerabilities, and scorecards.',
  },
  {
    id: 'M03',
    name: 'Software Catalog',
    route: '/catalog',
    stage: 'foundation',
    status: 'active',
    summary: 'Official Backstage catalog + Stage 1 Observed UAT services & lineage.',
  },
  {
    id: 'M04',
    name: 'API Hub',
    route: '/api-docs',
    stage: 'foundation',
    status: 'active',
    summary: 'Real OpenAPI 3.x / Swagger 2.0 / AsyncAPI specs extracted from repos.',
  },
  {
    id: 'M05',
    name: 'Documentation Hub',
    route: '/docs',
    stage: 'foundation',
    status: 'active',
    summary: 'TechDocs (MkDocs, Mermaid, C4, ADRs, runbooks) built from GitLab.',
  },
  {
    id: 'M06',
    name: 'Software Delivery',
    route: '/create',
    stage: 'foundation',
    status: 'active',
    summary: 'Scaffolder Golden Paths (Java 21 Spring Boot), GitLab CI, and ArgoCD.',
  },
  {
    id: 'M07',
    name: 'Runtime & Observability',
    route: '/lineage',
    stage: 'stage-1-observed',
    status: 'active',
    summary: 'UAT Kubernetes, Istio CRDs, Kafka topics, DB lineage, and impact map.',
  },
  {
    id: 'M08',
    name: 'Security Center',
    route: '/security',
    stage: 'stage-3-governed',
    status: 'planned',
    summary: 'DefectDojo findings, CVE/CVSS SLAs, and remediation tracking.',
  },
  {
    id: 'M09',
    name: 'Secrets Management',
    route: '/secrets',
    stage: 'stage-3-governed',
    status: 'planned',
    summary: 'Vault KV v2 metadata & CAS updates with strict masking and re-auth.',
  },
  {
    id: 'M10',
    name: 'Developer Toolbox',
    route: '/toolbox',
    stage: 'stage-2-claimed',
    status: 'planned',
    summary: '100% client-side JSON/YAML/JWT/UUID/Cron/OpenAPI developer utilities.',
  },
  {
    id: 'M11',
    name: 'My Profile & Connections',
    route: '/settings',
    stage: 'foundation',
    status: 'active',
    summary: 'Entra SSO identity, user preferences, and per-instance connections.',
  },
  {
    id: 'M12',
    name: 'Administration & Governance',
    route: '/governance',
    stage: 'stage-3-governed',
    status: 'planned',
    summary: 'Declared-vs-Observed drift, GOV-01..GOV-20 scorecards, and audit logs.',
  },
];
