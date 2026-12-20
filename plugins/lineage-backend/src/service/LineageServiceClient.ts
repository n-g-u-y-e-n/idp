import {
  AuthService,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import {
  ObservedEdgeRecord,
  ObservedNodeRecord,
} from '@internal/shared-types';

/**
 * Service-to-service client used by Stage 1 EntityProviders (uat-k8s, lineage-runtime, gitlab-ast)
 * to push rich evidence-backed observations to the isolated lineage-backend plugin.
 */
export class LineageServiceClient {
  constructor(
    private readonly options: {
      discovery: DiscoveryService;
      auth: AuthService;
      logger: LoggerService;
    },
  ) {}

  async publishBatch(payload: {
    providerName: string;
    nodes: ObservedNodeRecord[];
    edges: ObservedEdgeRecord[];
  }): Promise<void> {
    const baseUrl = await this.options.discovery.getBaseUrl('lineage');
    const { token } = await this.options.auth.getPluginRequestToken({
      onBehalfOf: await this.options.auth.getOwnServiceCredentials(),
      targetPluginId: 'lineage',
    });

    const response = await fetch(`${baseUrl}/ingest/batch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.options.logger.warn(
        `Failed to publish lineage batch from ${payload.providerName} (${response.status}): ${body}`,
      );
      throw new Error(
        `Lineage publish failed (${response.status}) for ${payload.providerName}`,
      );
    }
  }
}
