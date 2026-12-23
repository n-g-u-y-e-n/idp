import crypto from 'node:crypto';
import { promisify } from 'node:util';
import knex, { Knex } from 'knex';
import {
  encryptLegacyTestValueV1,
  GovernanceCipher,
  LegacyPortalMigrator,
  LegacyUserConnectionImportItem,
  OrgGovernanceStore,
} from './index';

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

async function makeScryptHash(password: string, salt = 'salt1234') {
  const buf = await scrypt(password, salt, 64);
  return `scrypt:v1:${salt}:${buf.toString('hex')}`;
}

async function seedLegacyTables(db: Knex, legacyKey: string): Promise<void> {
  await db.schema.createTable('platform_domains', t => {
    t.string('name').primary();
    t.string('title');
    t.text('description');
    t.string('owner');
    t.text('systems');
  });
  await db.schema.createTable('platform_groups', t => {
    t.string('name').primary();
    t.string('domain_name');
    t.text('title');
    t.text('description');
    t.string('owner');
  });
  await db.schema.createTable('squads', t => {
    t.string('name').primary();
    t.string('owner');
    t.text('system');
    t.text('project_patterns');
    t.string('domain_name');
    t.string('group_name');
  });
  await db.schema.createTable('platform_systems', t => {
    t.string('name').primary();
    t.string('domain_name');
    t.text('title');
    t.text('description');
  });
  await db.schema.createTable('platform_system_projects', t => {
    t.string('system_name');
    t.text('project_path');
  });
  await db.schema.createTable('squad_component_assignments', t => {
    t.string('squad_name');
    t.string('component_name');
    t.text('project_path');
    t.text('title');
  });
  await db.schema.createTable('portal_users', t => {
    t.string('username').primary();
    t.string('role');
    t.text('password');
    t.boolean('enabled');
    t.text('allowed_sections');
  });
  await db.schema.createTable('portal_sso_users', t => {
    t.string('subject').primary();
    t.string('username');
    t.string('provider');
    t.text('email');
    t.text('display_name');
    t.timestamp('first_login_at');
    t.timestamp('last_login_at');
  });
  await db.schema.createTable('squad_git_users', t => {
    t.string('squad_name');
    t.bigInteger('gitlab_user_id');
    t.string('username');
    t.text('name');
    t.text('email');
    t.text('web_url');
  });
  await db.schema.createTable('info_personal', t => {
    t.increments('id').primary();
    t.string('username');
    t.string('display_name');
    t.string('email');
    t.text('squads');
    t.text('notes');
  });
  await db.schema.createTable('portal_roles', t => {
    t.string('role_name').primary();
    t.integer('role_level');
    t.text('description');
  });
  await db.schema.createTable('portal_user_roles', t => {
    t.string('username').primary();
    t.string('role_name');
  });
  await db.schema.createTable('portal_modules', t => {
    t.string('module_key').primary();
    t.text('label');
    t.boolean('enabled');
  });
  await db.schema.createTable('portal_user_modules', t => {
    t.string('username');
    t.string('module_key');
    t.boolean('can_view');
    t.boolean('can_use');
  });
  await db.schema.createTable('portal_user_projects', t => {
    t.string('username');
    t.text('project_path');
    t.text('component_name');
    t.boolean('can_view');
    t.boolean('can_use');
    t.boolean('can_edit');
  });
  await db.schema.createTable('components', t => {
    t.string('name').primary();
    t.string('title');
    t.string('owner');
    t.string('system');
    t.string('type');
    t.text('description');
    t.text('project_path');
    t.string('catalog_branch');
    t.string('latest_push_by');
    t.string('latest_push_email');
    t.timestamp('latest_push_at');
    t.string('latest_push_branch');
    t.string('version_tag');
    t.text('imported_projects');
    t.text('dependency_graph');
  });
  await db.schema.createTable('component_doc_links', t => {
    t.increments('id').primary();
    t.string('component_name');
    t.text('title');
    t.text('url');
    t.string('icon');
  });
  await db.schema.createTable('apis', t => {
    t.string('name').primary();
    t.string('title');
    t.string('system');
    t.text('project_path');
    t.string('source_component');
    t.string('type');
    t.text('url_list');
    t.text('url_details');
  });
  await db.schema.createTable('gitlab_catalog', t => {
    t.increments('id').primary();
    t.string('status');
    t.integer('component_count');
    t.integer('api_count');
    t.timestamp('finished_at');
  });
  await db.schema.createTable('portal_k8s_clusters', t => {
    t.increments('id').primary();
    t.string('cluster_key');
    t.string('display_name');
    t.text('api_server');
    t.string('auth_type');
    t.string('default_namespace');
    t.text('token');
    t.boolean('skip_tls_verify');
    t.boolean('enabled');
    t.text('metadata');
  });
  await db.schema.createTable('portal_k8s_contexts', t => {
    t.increments('id').primary();
    t.string('cluster_key');
    t.string('context_name');
    t.string('namespace');
    t.string('kube_user');
    t.boolean('is_default');
    t.boolean('enabled');
  });
  await db.schema.createTable('portal_user_integration_credentials', t => {
    t.string('username');
    t.string('integration');
    t.text('credentials');
  });
  await db.schema.createTable('portal_user_jira_config', t => {
    t.string('username').primary();
    t.text('config');
  });
  await db.schema.createTable('info_systems', t => {
    t.increments('id').primary();
    t.string('system_name');
    t.string('environment');
    t.text('url');
    t.string('port');
    t.text('password');
    t.text('token');
    t.text('description');
    t.string('created_by');
  });
  await db.schema.createTable('portal_settings', t => {
    t.string('setting_key').primary();
    t.text('value');
  });
  await db.schema.createTable('portal_setting_versions', t => {
    t.increments('id').primary();
    t.text('environment');
    t.text('settings');
    t.text('updated_by');
    t.timestamp('created_at');
  });
  await db.schema.createTable('portal_audit', t => {
    t.integer('id');
    t.timestamp('at');
    t.string('action');
    t.string('username');
    t.string('role');
    t.boolean('ok');
    t.text('message');
    t.text('data');
  });

  await db('platform_domains').insert({
    name: 'it-division',
    title: 'IT Division',
    description: 'Core IT division',
    systems: 'mcs, aws-ccwebapp',
  });
  await db('platform_groups').insert({
    name: 'ktthud',
    domain_name: 'it-division',
    title: 'Application Engineering',
  });
  await db('platform_systems').insert([
    { name: 'mcs', domain_name: 'it-division', title: 'Multi-Channel System' },
    {
      name: 'aws-ccwebapp',
      domain_name: 'it-division',
      title: 'Credit Card Web App',
    },
  ]);
  await db('squads').insert({
    name: 'Accounts (CASA+TD)',
    owner: 'alice@example.com',
    system: 'mcs, golden-path',
    project_patterns: JSON.stringify(['banking/accounts/**']),
    domain_name: 'it-division',
    group_name: 'ktthud',
  });
  await db('platform_system_projects').insert({
    system_name: 'aws-ccwebapp',
    project_path: 'cards/cc-portal',
  });
  await db('squad_component_assignments').insert({
    squad_name: 'Accounts (CASA+TD)',
    component_name: 'casa-ledger-svc',
    project_path: 'banking/accounts/casa-ledger-svc',
    title: 'CASA Ledger Service',
  });

  const alicePw = await makeScryptHash('alice-secret');
  await db('portal_users').insert([
    {
      username: 'alice@example.com',
      role: 'lead',
      password: alicePw,
      enabled: true,
    },
    {
      username: 'bob',
      role: 'developer',
      password: 'bob-plain-password',
      enabled: true,
    },
  ]);
  await db('portal_sso_users').insert({
    subject: 'entra-oid-alice-1',
    username: 'alice@example.com',
    provider: 'microsoft',
    email: 'alice@example.com',
    display_name: 'Alice Nguyen',
  });
  await db('squad_git_users').insert([
    {
      squad_name: 'Accounts (CASA+TD)',
      gitlab_user_id: 101,
      username: 'aliceng',
      name: 'Alice Nguyen',
      email: 'alice@example.com',
      web_url: 'https://gitlab.example.com/aliceng',
    },
    {
      squad_name: 'Payments Squad',
      gitlab_user_id: 202,
      username: 'charlie_gl',
      name: 'Charlie Tran',
      email: 'charlie@example.com',
      web_url: 'https://gitlab.example.com/charlie_gl',
    },
  ]);
  await db('info_personal').insert({
    username: 'bob',
    display_name: 'Bob Le',
    email: 'bob@example.com',
    squads: JSON.stringify(['Payments Squad']),
    notes: 'Cross-squad integration engineer',
  });

  await db('portal_roles').insert([
    { role_name: 'admin', role_level: 100 },
    { role_name: 'lead', role_level: 50 },
    { role_name: 'security-auditor', role_level: 40, description: 'Custom auditor' },
  ]);
  await db('portal_user_roles').insert({
    username: 'alice@example.com',
    role_name: 'lead',
  });
  await db('portal_modules').insert({
    module_key: 'jenkins',
    label: 'Jenkins CI',
    enabled: true,
  });
  await db('portal_user_modules').insert({
    username: 'bob',
    module_key: 'jenkins',
    can_view: true,
    can_use: true,
  });
  // Bob is in Payments Squad, given cross-squad edit rights on casa-ledger-svc (owned by Accounts)
  await db('portal_user_projects').insert({
    username: 'bob',
    project_path: 'banking/accounts/casa-ledger-svc',
    component_name: 'casa-ledger-svc',
    can_view: true,
    can_use: true,
    can_edit: true,
  });

  await db('components').insert([
    {
      name: 'casa-ledger-svc',
      title: 'CASA Ledger Service',
      owner: 'Accounts (CASA+TD)',
      system: 'mcs',
      type: 'service',
      description: 'Core CASA ledger API',
      project_path: 'banking/accounts/casa-ledger-svc',
      version_tag: 'v2.4.0',
      imported_projects: JSON.stringify(['banking/common/auth-lib']),
      dependency_graph: JSON.stringify({ dependencies: ['audit-sink-svc'] }),
    },
    {
      name: 'orphan-brownfield-worker',
      title: 'Orphan Worker',
      type: 'worker',
      project_path: 'legacy/orphan-worker',
    },
  ]);
  await db('component_doc_links').insert({
    component_name: 'casa-ledger-svc',
    title: 'Architecture Runbook',
    url: 'https://docs.example.com/casa-ledger',
    icon: 'docs',
  });
  await db('apis').insert({
    name: 'casa-accounts-http-api',
    title: 'CASA Accounts HTTP API',
    system: 'mcs',
    project_path: 'banking/accounts/casa-ledger-svc',
    source_component: 'casa-ledger-svc',
    type: 'openapi',
    url_list: JSON.stringify(['GET /v1/accounts', 'POST /v1/accounts/transfer']),
    url_details: JSON.stringify({}),
  });
  await db('gitlab_catalog').insert({
    status: 'done',
    component_count: 1686,
    api_count: 5555,
    finished_at: new Date('2026-12-01T00:00:00Z'),
  });

  const encK8sToken = encryptLegacyTestValueV1('k8s-sa-jwt-token', legacyKey);
  await db('portal_k8s_clusters').insert({
    cluster_key: 'uat-ocp-01',
    display_name: 'UAT OpenShift 01',
    api_server: 'https://api.uat-ocp.example.com:6443',
    auth_type: 'service_account',
    default_namespace: 'banking-uat',
    token: encK8sToken,
    skip_tls_verify: true,
    enabled: true,
    metadata: JSON.stringify({ environment: 'uat' }),
  });
  await db('portal_k8s_contexts').insert({
    cluster_key: 'uat-ocp-01',
    context_name: 'uat-banking-ctx',
    namespace: 'banking-uat',
    kube_user: 'backstage-reader',
    is_default: true,
    enabled: true,
  });

  const encJiraToken = encryptLegacyTestValueV1('jira-pat-secret', legacyKey);
  await db('portal_user_integration_credentials').insert({
    username: 'alice@example.com',
    integration: 'jira',
    credentials: JSON.stringify({
      baseUrl: 'https://jira.example.com',
      username: 'alice@example.com',
      token: encJiraToken,
    }),
  });
  await db('portal_user_jira_config').insert({
    username: 'alice@example.com',
    config: JSON.stringify({ defaultProject: 'CASA', worklogTargetHours: 40 }),
  });

  await db('info_systems').insert({
    system_name: 'mcs',
    environment: 'uat',
    url: 'https://mcs-uat.example.com',
    port: '8443',
    password: 'super-secret-legacy-db-password',
    token: 'raw-legacy-token',
    description: 'MCS UAT Gateway Endpoint',
    created_by: 'alice@example.com',
  });

  await db('portal_settings').insert([
    { setting_key: 'portal.banner', value: 'Welcome to IDP' },
    {
      setting_key: 'gitlab.webhookSecret',
      value: encryptLegacyTestValueV1('gl-secret', legacyKey),
    },
  ]);
  await db('portal_setting_versions').insert({
    environment: 'uat',
    settings: JSON.stringify({
      'portal.banner': 'Welcome',
      adminPassword: 'must-be-redacted',
    }),
    updated_by: 'alice@example.com',
    created_at: new Date('2026-12-10T00:00:00Z'),
  });
  await db('portal_audit').insert({
    id: 501,
    at: new Date('2026-12-15T10:00:00Z'),
    action: 'squad.assign',
    username: 'alice@example.com',
    role: 'lead',
    ok: true,
    message: 'Assigned casa-ledger-svc',
    data: JSON.stringify({ component: 'casa-ledger-svc', apiToken: 'redact-me' }),
  });
}

describe('OrgGovernanceStore & LegacyPortalMigrator (Phase 1 Gate)', () => {
  let db: Knex;
  let store: OrgGovernanceStore;
  const legacyKey = 'legacy-master-encryption-key-test';

  beforeEach(async () => {
    db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    store = new OrgGovernanceStore(
      db,
      new GovernanceCipher('test-governance-cipher-secret'),
    );
    await seedLegacyTables(db, legacyKey);
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('migrates all legacy tables idempotently, redacts secrets, deduplicates users, and decrypts credentials', async () => {
    const importedConnections: LegacyUserConnectionImportItem[] = [];
    const migrator = new LegacyPortalMigrator({
      sourceDb: db,
      store,
      legacyEncryptionKey: legacyKey,
      existingClaims: [
        {
          workloadName: 'claimed-runtime-svc',
          owner: 'group:default/payments-squad',
          system: 'mcs',
          claimedBy: 'user:default/bob',
          claimedAt: '2026-12-20T00:00:00Z',
        },
      ],
      onImportUserConnections: async items => {
        importedConnections.push(...items);
        return items.length;
      },
    });

    const firstRun = await migrator.run();
    expect(firstRun.status).toBe('completed');
    expect(firstRun.gitlabCatalogArchive).toMatchObject({
      componentCount: 1686,
      apiCount: 5555,
    });

    // Org hierarchy: it-division -> ktthud -> accounts-casa-td
    const units = await store.listOrgUnits();
    const accountsSquad = units.find(u => u.slug === 'accounts-casa-td');
    expect(accountsSquad).toMatchObject({
      unitType: 'squad',
      parentSlug: 'ktthud',
    });
    const dept = units.find(u => u.slug === 'ktthud');
    expect(dept).toMatchObject({
      unitType: 'department',
      parentSlug: 'it-division',
    });

    // Systems split from comma-separated list ("mcs, golden-path")
    const systems = await store.listSystems();
    expect(systems.map(s => s.slug)).toEqual(
      expect.arrayContaining(['mcs', 'aws-ccwebapp', 'golden-path']),
    );
    expect(systems.find(s => s.slug === 'mcs')?.ownerUnitSlug).toBe(
      'accounts-casa-td',
    );

    // User deduplication across portal_users + portal_sso_users + squad_git_users
    const users = await store.listOrgUsers();
    const alice = users.find(u => u.userSlug === 'alice');
    expect(alice).toMatchObject({
      email: 'alice@example.com',
      entraOid: 'entra-oid-alice-1',
      gitlabUserId: 101,
      gitlabUsername: 'aliceng',
      hasPassword: true,
    });

    // Cross-squad contributor from portal_user_projects
    const rules = await store.listOwnershipRules();
    const casaRule = rules.find(
      r => r.matchType === 'exact_component' && r.pattern === 'casa-ledger-svc',
    );
    expect(casaRule?.ownerUnitSlug).toBe('accounts-casa-td');
    expect(casaRule?.contributorRefs).toContain('user:default/bob');

    // Absorbed catalog_claims at priority 110
    const claimRule = rules.find(r => r.pattern === 'claimed-runtime-svc');
    expect(claimRule?.priority).toBe(110);

    // Brownfield components + links + APIs
    const comps = await store.listBrownfieldComponents();
    expect(comps).toHaveLength(2);
    expect(comps.find(c => c.slug === 'casa-ledger-svc')?.links).toHaveLength(1);

    const apis = await store.listBrownfieldApis();
    expect(apis).toHaveLength(1);
    expect(apis[0].sourceComponentSlug).toBe('casa-ledger-svc');

    // info_systems -> brownfield_resources: flags secret without storing raw password/token
    const resources = await store.listBrownfieldResources();
    expect(resources).toHaveLength(1);
    expect(resources[0].hasLegacySecretFlagged).toBe(true);
    expect(JSON.stringify(resources[0])).not.toContain(
      'super-secret-legacy-db-password',
    );
    expect(JSON.stringify(resources[0])).not.toContain('raw-legacy-token');

    // Governed K8s clusters decrypted cleanly
    const clusters = await store.listGovernedK8sClustersDecrypted();
    expect(clusters).toHaveLength(1);
    expect(clusters[0].token).toBe('k8s-sa-jwt-token');
    expect(clusters[0].contexts[0].contextName).toBe('uat-banking-ctx');

    // User connections decrypted & paired with Jira config
    expect(importedConnections).toHaveLength(1);
    expect(importedConnections[0]).toMatchObject({
      userEntityRef: 'user:default/alice',
      provider: 'jira',
      token: 'jira-pat-secret',
      status: 'CONNECTED',
      configJson: { defaultProject: 'CASA', worklogTargetHours: 40 },
    });

    // Settings & setting versions redact sensitive fields
    const settings = await store.listPlatformSettingsRedacted();
    expect(
      settings.find(s => s.settingKey === 'gitlab.webhookSecret')?.value,
    ).toBe('[REDACTED]');
    const versions = await store.listPlatformSettingVersions();
    expect(versions[0].redactedSettings.adminPassword).toBe('[REDACTED]');

    // Audit events imported & redacted
    const audits = await store.listAuditEvents();
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata?.apiToken).toBe('[REDACTED]');

    // Second run without force -> skipped_unchanged
    const secondRun = await migrator.run();
    expect(secondRun.status).toBe('skipped_unchanged');

    // Third run with force: true -> completed with zero duplicate rows
    const forcedMigrator = new LegacyPortalMigrator({
      sourceDb: db,
      store,
      legacyEncryptionKey: legacyKey,
      force: true,
    });
    const thirdRun = await forcedMigrator.run();
    expect(thirdRun.status).toBe('completed');
    expect(await store.listBrownfieldComponents()).toHaveLength(2);
    expect(await store.listOrgUsers()).toHaveLength(3); // alice, bob, charlie
  });

  it('supports Entra JIT sign-in (new user provisioning + pre-migrated GitLab user OID linking + transitive group hierarchy)', async () => {
    const migrator = new LegacyPortalMigrator({
      sourceDb: db,
      store,
      legacyEncryptionKey: legacyKey,
    });
    await migrator.run();

    // Pre-migrated GitLab-only user charlie@example.com logs in with Entra SSO for the first time
    const charlieJit = await store.jitSignIn({
      email: 'Charlie@example.com',
      displayName: 'Charlie Tran (SSO)',
      entraOid: 'entra-oid-charlie-999',
    });
    expect(charlieJit.created).toBe(false);
    expect(charlieJit.userEntityRef).toBe('user:default/charlie');
    expect(charlieJit.ownershipEntityRefs).toEqual(
      expect.arrayContaining([
        'user:default/charlie',
        'group:default/payments-squad',
        'group:default/idp-developers',
      ]),
    );

    // Pre-migrated squad lead Alice gets full transitive hierarchy: squad -> ktthud -> it-division
    const aliceJit = await store.jitSignIn({
      email: 'alice@example.com',
      entraOid: 'entra-oid-alice-1',
    });
    expect(aliceJit.ownershipEntityRefs).toEqual(
      expect.arrayContaining([
        'user:default/alice',
        'group:default/accounts-casa-td',
        'group:default/ktthud',
        'group:default/it-division',
        'group:default/squad-leads',
        'group:default/role-squad-lead',
      ]),
    );

    // Brand-new Entra SSO employee gets auto-provisioned immediately
    const brandNew = await store.jitSignIn({
      email: 'newhire@example.com',
      displayName: 'New Hire',
      entraOid: 'entra-oid-newhire-1',
    });
    expect(brandNew.created).toBe(true);
    expect(brandNew.enabled).toBe(true);
    expect(brandNew.userEntityRef).toBe('user:default/newhire');
    expect(brandNew.roles).toContain('developer');

    // Migrated scrypt credential verification works for auth-superadmin
    const verifiedAlice = await store.verifyUserCredentials(
      'alice@example.com',
      'alice-secret',
    );
    expect(verifiedAlice?.userEntityRef).toBe('user:default/alice');
    expect(
      await store.verifyUserCredentials('alice@example.com', 'wrong-pw'),
    ).toBeUndefined();
  });

  it('persists DB-backed functional divisions, binds one primary division per user, and resolves fn-<slug> identity claims', async () => {
    await store.ensureSchema();
    const initialDivs = await store.listFunctionalDivisions();
    expect(initialDivs.map(d => d.code)).toEqual([
      'SA',
      'BA',
      'IT',
      'QC',
      'DEVOPS',
    ]);

    // Admin adds a custom division in DB
    const secDiv = await store.upsertFunctionalDivision({
      slug: 'sec',
      code: 'SEC',
      title: 'Application Security',
      displayOrder: 55,
    });
    expect(secDiv.code).toBe('SEC');

    // Assign user one primary functional division + two vertical squads
    await store.upsertOrgUnit({
      slug: 'payments-squad',
      unitType: 'squad',
      title: 'Payments Squad',
    });
    await store.upsertOrgUnit({
      slug: 'cards-squad',
      unitType: 'squad',
      title: 'Cards Squad',
    });
    const user = await store.upsertOrgUser({
      userSlug: 'dana',
      email: 'dana@example.com',
      displayName: 'Dana Pham',
      functionalDivisionSlug: 'sec',
    });
    expect(user.functionalDivisionSlug).toBe('sec');

    await store.upsertMembership({
      unitSlug: 'payments-squad',
      userSlug: 'dana',
      memberRole: 'contributor',
    });
    await store.upsertMembership({
      unitSlug: 'cards-squad',
      userSlug: 'dana',
      memberRole: 'member',
    });

    const claims = await store.resolveUserIdentityClaims('dana');
    expect(claims.ownershipEntityRefs).toEqual(
      expect.arrayContaining([
        'user:default/dana',
        'group:default/fn-sec',
        'group:default/payments-squad',
        'group:default/cards-squad',
      ]),
    );

    // Deleting the functional division clears the user's primary division FK cleanly
    await store.deleteFunctionalDivision('sec');
    const updatedUsers = await store.listOrgUsers();
    const danaAfter = updatedUsers.find(u => u.userSlug === 'dana');
    expect(danaAfter?.functionalDivisionSlug).toBeNull();
  });
});
