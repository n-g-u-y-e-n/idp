import fs from 'fs/promises';
import path from 'path';
import {
  AuthService,
  coreServices,
  createBackendModule,
  DiscoveryService,
  LoggerService,
  SchedulerService,
} from '@backstage/backend-plugin-api';
import {
  catalogProcessingExtensionPoint,
  EntityProvider,
  EntityProviderConnection,
} from '@backstage/plugin-catalog-node';
import { eventsServiceRef, EventsService } from '@backstage/plugin-events-node';
import {
  AdapterMode,
  ResilientExecutor,
  resolveAdapterMode,
} from '@internal/integration-core';
import { LineageServiceClient } from '@internal/plugin-lineage-backend';
import { analyzeGitLabRepository, GitLabRepoSnapshot } from './analyzer';
import { RepoFileInput } from './extractors/springConfigExtractor';

const AST_RELEVANT_EXTENSIONS = ['.java', '.sql', '.xml', '.yml', '.yaml', '.properties', '.json'];

export interface GitLabAstProviderOptions {
  mode: AdapterMode;
  gitlabApiBaseUrl?: string;
  gitlabToken?: string;
  gitlabGroup?: string;
  targetBranches: string[];
  fixturePath?: string;
  frequencyMinutes: number;
  lineageClient: LineageServiceClient;
  logger: LoggerService;
  scheduler: SchedulerService;
  events: EventsService;
}

export class GitLabAstEntityProvider implements EntityProvider {
  private connection?: EntityProviderConnection;
  private readonly executor: ResilientExecutor;

  constructor(private readonly options: GitLabAstProviderOptions) {
    this.executor = new ResilientExecutor({
      upstream: 'gitlab-ast',
      timeoutMs: 10_000,
      maxRetries: 2,
    });
  }

  getProviderName(): string {
    return 'gitlab-ast-extractor';
  }

  async connect(connection: EntityProviderConnection): Promise<void> {
    this.connection = connection;

    // 1. Subscribe to real-time GitLab webhook events via @backstage/plugin-events-backend-module-gitlab
    await this.options.events.subscribe({
      id: 'idp-gitlab-ast-webhook',
      topics: ['gitlab.push', 'gitlab.merge_request'],
      onEvent: async params => {
        await this.handleGitLabWebhookEvent(params.eventPayload);
      },
    });

    // 2. Scheduled reconciliation via distributed Backstage scheduler
    await this.options.scheduler.scheduleTask({
      id: 'idp:gitlab-ast-reconcile',
      frequency: { minutes: this.options.frequencyMinutes },
      timeout: { minutes: 10 },
      initialDelay: { seconds: 10 },
      fn: async () => {
        await this.refreshAll();
      },
    });
  }

  async handleGitLabWebhookEvent(payload: unknown): Promise<void> {
    if (!this.connection || this.options.mode === 'fixture') {
      return;
    }
    const event = payload as {
      project?: { id?: number; path_with_namespace?: string; name?: string };
      ref?: string;
      checkout_sha?: string;
    };
    const projectId = event.project?.id;
    const projectSlug = event.project?.path_with_namespace;
    if (!projectId || !projectSlug) {
      return;
    }
    const branch = (event.ref ?? '').replace(/^refs\/heads\//, '') || 'uat';
    if (!this.options.targetBranches.includes(branch)) {
      return;
    }

    this.options.logger.info(
      `Processing GitLab webhook AST extraction for ${projectSlug}@${branch}`,
    );
    const snapshot = await this.fetchLiveRepoSnapshot(
      projectId,
      projectSlug,
      event.project?.name ?? projectSlug.split('/').pop() ?? 'unknown',
      branch,
      event.checkout_sha ?? 'HEAD',
    );
    await this.publishRepoSnapshots([snapshot], 'delta');
  }

  async refreshAll(): Promise<void> {
    if (!this.connection) {
      return;
    }

    if (this.options.mode === 'fixture') {
      const fixtureFile =
        this.options.fixturePath ??
        path.resolve(process.cwd(), 'catalog/fixtures/gitlab-ast-repos.json');
      const raw = await fs.readFile(fixtureFile, 'utf8');
      const repos = JSON.parse(raw) as GitLabRepoSnapshot[];
      await this.publishRepoSnapshots(repos, 'full');
      return;
    }

    if (!this.options.gitlabApiBaseUrl || !this.options.gitlabToken || !this.options.gitlabGroup) {
      this.options.logger.info(
        'GitLab AST live scan skipped: gitlabApiBaseUrl, gitlabToken, or gitlabGroup not configured',
      );
      return;
    }

    const repos = await this.fetchGroupReposLive();
    await this.publishRepoSnapshots(repos, 'full');
  }

  private async publishRepoSnapshots(
    repos: GitLabRepoSnapshot[],
    mutationType: 'full' | 'delta',
  ): Promise<void> {
    if (!this.connection) {
      return;
    }

    const knownNames = new Set(repos.map(r => r.serviceName.toLowerCase()));
    const allEntities = new Map<string, ReturnType<typeof analyzeGitLabRepository>['entities'][number]>();
    const allNodes = new Map<string, ReturnType<typeof analyzeGitLabRepository>['nodes'][number]>();
    const allEdges: ReturnType<typeof analyzeGitLabRepository>['edges'] = [];

    for (const repo of repos) {
      const analyzed = analyzeGitLabRepository(repo, new Date().toISOString(), knownNames);
      for (const ent of analyzed.entities) {
        const key = `${ent.kind}:${ent.metadata.namespace ?? 'default'}/${ent.metadata.name}`;
        allEntities.set(key, ent);
      }
      for (const node of analyzed.nodes) {
        allNodes.set(node.entityRef, node);
      }
      allEdges.push(...analyzed.edges);
    }

    if (mutationType === 'full') {
      await this.connection.applyMutation({
        type: 'full',
        entities: Array.from(allEntities.values()).map(entity => ({
          entity,
          locationKey: this.getProviderName(),
        })),
      });
    } else {
      await this.connection.applyMutation({
        type: 'delta',
        added: Array.from(allEntities.values()).map(entity => ({
          entity,
          locationKey: this.getProviderName(),
        })),
        removed: [],
      });
    }

    try {
      await this.options.lineageClient.publishBatch({
        providerName: this.getProviderName(),
        nodes: Array.from(allNodes.values()),
        edges: allEdges,
      });
    } catch (error) {
      this.options.logger.warn(
        `GitLab AST entities applied to catalog, lineage publish deferred: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    this.options.logger.info(
      `GitLab AST extractor processed ${repos.length} repos -> ${allEntities.size} entities, ${allEdges.length} edges`,
    );
  }

  private async fetchGroupReposLive(): Promise<GitLabRepoSnapshot[]> {
    const base = this.options.gitlabApiBaseUrl!.replace(/\/+$/, '');
    const groupEncoded = encodeURIComponent(this.options.gitlabGroup!);
    const projects = await this.executor.executeRead(async signal => {
      const res = await fetch(
        `${base}/groups/${groupEncoded}/projects?include_subgroups=true&per_page=100&archived=false`,
        {
          headers: { 'PRIVATE-TOKEN': this.options.gitlabToken! },
          signal,
        },
      );
      if (!res.ok) {
        throw new Error(`GitLab group projects API failed: HTTP ${res.status}`);
      }
      return (await res.json()) as Array<{
        id: number;
        path_with_namespace: string;
        name: string;
        default_branch?: string;
      }>;
    });

    const snapshots: GitLabRepoSnapshot[] = [];
    for (const proj of projects) {
      const branch = this.options.targetBranches[0] ?? proj.default_branch ?? 'main';
      try {
        snapshots.push(
          await this.fetchLiveRepoSnapshot(
            proj.id,
            proj.path_with_namespace,
            proj.name,
            branch,
            'HEAD',
          ),
        );
      } catch (err) {
        this.options.logger.warn(
          `Skipping repo ${proj.path_with_namespace} during AST scan: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return snapshots;
  }

  private async fetchLiveRepoSnapshot(
    projectId: number,
    projectSlug: string,
    serviceName: string,
    branch: string,
    commitSha: string,
  ): Promise<GitLabRepoSnapshot> {
    const base = this.options.gitlabApiBaseUrl!.replace(/\/+$/, '');
    const headers = { 'PRIVATE-TOKEN': this.options.gitlabToken! };

    const tree = await this.executor.executeRead(async signal => {
      const res = await fetch(
        `${base}/projects/${projectId}/repository/tree?recursive=true&ref=${encodeURIComponent(branch)}&per_page=100`,
        { headers, signal },
      );
      if (!res.ok) {
        throw new Error(`GitLab tree API failed: HTTP ${res.status}`);
      }
      return (await res.json()) as Array<{ type: string; path: string }>;
    });

    const targetFiles = tree
      .filter(
        entry =>
          entry.type === 'blob' &&
          AST_RELEVANT_EXTENSIONS.some(ext =>
            entry.path.toLowerCase().endsWith(ext),
          ),
      )
      .slice(0, 60);

    const files: RepoFileInput[] = [];
    for (const f of targetFiles) {
      try {
        const content = await this.executor.executeRead(async signal => {
          const res = await fetch(
            `${base}/projects/${projectId}/repository/files/${encodeURIComponent(f.path)}/raw?ref=${encodeURIComponent(branch)}`,
            { headers, signal },
          );
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          return res.text();
        });
        files.push({ path: f.path, content });
      } catch {
        // Ignore single unreadable blob
      }
    }

    const segments = projectSlug.split('/');
    const gitlabGroup =
      segments.length >= 2 ? segments[segments.length - 2] : segments[0];

    return {
      projectId,
      projectSlug,
      serviceName,
      gitlabGroup,
      branch,
      commitSha,
      files,
    };
  }
}

export const catalogModuleGitLabAstProvider = createBackendModule({
  pluginId: 'catalog',
  moduleId: 'gitlab-ast-entity-provider',
  register(env) {
    env.registerInit({
      deps: {
        catalog: catalogProcessingExtensionPoint,
        config: coreServices.rootConfig,
        logger: coreServices.logger,
        scheduler: coreServices.scheduler,
        discovery: coreServices.discovery,
        auth: coreServices.auth,
        events: eventsServiceRef,
      },
      async init({
        catalog,
        config,
        logger,
        scheduler,
        discovery,
        auth,
        events,
      }) {
        const enabled =
          config.getOptionalBoolean('idp.observed.gitlabAst.enabled') ?? true;
        if (!enabled) {
          return;
        }

        const mode = resolveAdapterMode(
          config.getOptionalString('idp.observed.mode'),
        );
        const targetBranches = config.getOptionalStringArray(
          'idp.observed.gitlabAst.targetBranches',
        ) ?? ['uat', 'release/uat', 'main'];
        const frequencyMinutes =
          config.getOptionalNumber(
            'idp.observed.gitlabAst.frequencyMinutes',
          ) ?? 30;

        const lineageClient = new LineageServiceClient({
          discovery: discovery as DiscoveryService,
          auth: auth as AuthService,
          logger,
        });

        catalog.addEntityProvider(
          new GitLabAstEntityProvider({
            mode,
            gitlabApiBaseUrl: config.getOptionalString(
              'idp.observed.gitlabAst.apiBaseUrl',
            ),
            gitlabToken: config.getOptionalString(
              'idp.observed.gitlabAst.token',
            ),
            gitlabGroup: config.getOptionalString(
              'idp.observed.gitlabAst.group',
            ),
            targetBranches,
            fixturePath: config.getOptionalString(
              'idp.observed.gitlabAst.fixturePath',
            ),
            frequencyMinutes,
            lineageClient,
            logger,
            scheduler,
            events,
          }),
        );
      },
    });
  },
});

export default catalogModuleGitLabAstProvider;
export { analyzeGitLabRepository } from './analyzer';
export type { GitLabRepoSnapshot, AnalyzedRepoResult } from './analyzer';
export { extractJavaLineage } from './extractors/javaAstExtractor';
export { extractSqlLineage, extractMyBatisXmlLineage } from './extractors/sqlAstExtractor';
export { extractSpringConfig, resolveSpringPlaceholder } from './extractors/springConfigExtractor';
export { extractApiEntities } from './extractors/openApiExtractor';
