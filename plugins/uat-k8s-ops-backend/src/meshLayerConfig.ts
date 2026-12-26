import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type {
  LoggerService,
  RootConfigService,
} from '@backstage/backend-plugin-api';

const layerRuleSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(128),
  shortLabel: z.string().min(1).max(64),
  rank: z.number().int().min(1).max(10),
  color: z.string().min(1).max(32),
  namespaces: z.array(z.string().min(1).max(128)).min(1),
  columnOverrides: z.record(z.string(), z.number().int().min(1).max(10)).optional(),
});

const meshLayerYamlSchema = z.object({
  version: z.number().int().min(1).default(1),
  columns: z.record(z.string(), z.string().min(1).max(64)).default({}),
  layers: z.array(layerRuleSchema).min(1),
  defaultNamespaces: z.array(z.string().min(1).max(128)).default([]),
});

export type MeshLayerRuleDto = z.infer<typeof layerRuleSchema>;

export interface MeshLayerMappingResponse {
  source: 'file' | 'default';
  filePath?: string;
  loadedAt: string;
  version: number;
  columns: Record<string, string>;
  layers: MeshLayerRuleDto[];
  defaultNamespaces: string[];
}

export const DEFAULT_MESH_LAYER_YAML_DATA: Omit<
  MeshLayerMappingResponse,
  'source' | 'filePath' | 'loadedAt'
> = {
  version: 1,
  columns: {
    '1': 'Edge / Entry',
    '2': 'Channel & DevEx',
    '3': 'Composite / Domain',
    '4': 'Core / Atomic',
    '5': 'External',
  },
  layers: [
    {
      id: 'l1-edge',
      label: 'L1 · Edge / Ingress',
      shortLabel: 'L1 Edge',
      rank: 1,
      color: 'CERULEAN3',
      namespaces: ['istio-ingress', 'istio-system'],
    },
    {
      id: 'l2-channel',
      label: 'L2 · Channel / Squads',
      shortLabel: 'L2 Channel',
      rank: 2,
      color: 'TURQUOISE3',
      namespaces: ['open-banking-hub', 'payment-orchestration', 'org-*'],
    },
    {
      id: 'l3-composite',
      label: 'L3 · Domain / Composite',
      shortLabel: 'L3 Composite',
      rank: 3,
      color: 'INDIGO3',
      namespaces: ['composite-*'],
    },
    {
      id: 'l4-atomic',
      label: 'L4 · Core / Atomic',
      shortLabel: 'L4 Atomic',
      rank: 4,
      color: 'VIOLET3',
      namespaces: ['atomic-layer', 'atomic-*'],
    },
    {
      id: 'l6-devex',
      label: 'L6 · DevEx / AI',
      shortLabel: 'L6 DevEx/AI',
      rank: 2,
      color: 'FOREST3',
      namespaces: ['support-tools', 'mcp'],
      columnOverrides: { mcp: 3 },
    },
    {
      id: 'l5-platform',
      label: 'L5 · Platform',
      shortLabel: 'L5 Platform',
      rank: 5,
      color: 'GRAY2',
      namespaces: [
        'vault',
        'keycloak',
        'argocd',
        'temporal',
        'airflow',
        'devlake',
        'logging',
      ],
    },
  ],
  defaultNamespaces: [
    'istio-ingress',
    'open-banking-hub',
    'payment-orchestration',
    'org-new-mcs',
    'org-retail-squad',
    'composite-domain',
    'composite-customer',
    'atomic-layer',
    'support-tools',
    'mcp',
  ],
};

function resolveCandidateFilePath(configuredPath: string): string | undefined {
  const candidates = path.isAbsolute(configuredPath)
    ? [configuredPath]
    : [
        path.resolve(process.cwd(), configuredPath),
        // In Backstage dev mode, backend cwd is packages/backend
        path.resolve(process.cwd(), '../..', configuredPath),
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return undefined;
}

export class MeshLayerConfigLoader {
  private cachedMtimeMs = -1;
  private cachedFilePath: string | undefined;
  private cachedResponse: MeshLayerMappingResponse | undefined;

  constructor(
    private readonly config: RootConfigService,
    private readonly logger: LoggerService,
  ) {}

  load(): MeshLayerMappingResponse {
    const configuredPath =
      this.config.getOptionalString('kiali.layerMappingFile')?.trim() ||
      process.env.KIALI_LAYER_MAPPING_FILE?.trim() ||
      'config/kiali-layer-mapping.yaml';

    const resolved = resolveCandidateFilePath(configuredPath);
    if (!resolved) {
      if (this.cachedFilePath !== undefined || !this.cachedResponse) {
        this.logger.warn(
          `Kiali layer mapping YAML not found at "${configuredPath}"; using built-in default layer mapping`,
        );
      }
      this.cachedFilePath = undefined;
      this.cachedMtimeMs = -1;
      this.cachedResponse = {
        ...DEFAULT_MESH_LAYER_YAML_DATA,
        source: 'default',
        loadedAt: new Date().toISOString(),
      };
      return this.cachedResponse;
    }

    try {
      const stat = fs.statSync(resolved);
      if (
        this.cachedResponse &&
        this.cachedFilePath === resolved &&
        this.cachedMtimeMs === stat.mtimeMs
      ) {
        return this.cachedResponse;
      }

      const rawYaml = fs.readFileSync(resolved, 'utf8');
      const parsedRaw = parseYaml(rawYaml);
      const validated = meshLayerYamlSchema.parse(parsedRaw);

      // Normalize numeric YAML column keys into string keys
      const normalizedColumns: Record<string, string> = {};
      for (const [k, v] of Object.entries(validated.columns)) {
        normalizedColumns[String(k)] = v;
      }

      this.cachedFilePath = resolved;
      this.cachedMtimeMs = stat.mtimeMs;
      this.cachedResponse = {
        source: 'file',
        filePath: configuredPath,
        loadedAt: new Date().toISOString(),
        version: validated.version,
        columns:
          Object.keys(normalizedColumns).length > 0
            ? normalizedColumns
            : DEFAULT_MESH_LAYER_YAML_DATA.columns,
        layers: validated.layers,
        defaultNamespaces:
          validated.defaultNamespaces.length > 0
            ? validated.defaultNamespaces
            : DEFAULT_MESH_LAYER_YAML_DATA.defaultNamespaces,
      };
      this.logger.info(
        `Loaded Kiali layer mapping (${validated.layers.length} layers) from ${resolved}`,
      );
      return this.cachedResponse;
    } catch (err) {
      this.logger.warn(
        `Failed to parse Kiali layer mapping YAML at "${resolved}": ${err instanceof Error ? err.message : String(err)}. Falling back to built-in defaults.`,
      );
      return {
        ...DEFAULT_MESH_LAYER_YAML_DATA,
        source: 'default',
        filePath: configuredPath,
        loadedAt: new Date().toISOString(),
      };
    }
  }
}
