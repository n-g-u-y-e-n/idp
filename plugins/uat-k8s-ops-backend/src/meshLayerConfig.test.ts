import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConfigReader } from '@backstage/config';
import { MeshLayerConfigLoader } from './meshLayerConfig';

function createMockLogger() {
  return {
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
    child: jest.fn().mockReturnThis(),
  } as any;
}

describe('MeshLayerConfigLoader', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiali-layer-yaml-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('loads and validates cluster layer mappings from YAML and hot-reloads on file change', () => {
    const filePath = path.join(tmpDir, 'cluster-layers.yaml');
    fs.writeFileSync(
      filePath,
      [
        'version: 1',
        'columns:',
        '  1: Ingress',
        '  2: Squads',
        '  3: Core',
        'layers:',
        '  - id: ingress',
        '    label: Ingress Edge',
        '    shortLabel: Edge',
        '    rank: 1',
        '    color: CERULEAN3',
        '    namespaces: [edge-gw]',
        '  - id: squads',
        '    label: Product Squads',
        '    shortLabel: Squads',
        '    rank: 2',
        '    color: ROSE3',
        '    namespaces: ["squad-*", "ai-tools"]',
        '    columnOverrides:',
        '      ai-tools: 3',
        'defaultNamespaces: [edge-gw, squad-payments, ai-tools]',
      ].join('\n'),
      'utf8',
    );

    const logger = createMockLogger();
    const config = new ConfigReader({ kiali: { layerMappingFile: filePath } });
    const loader = new MeshLayerConfigLoader(config, logger);

    const first = loader.load();
    expect(first.source).toBe('file');
    expect(first.layers).toHaveLength(2);
    expect(first.layers[1].columnOverrides).toEqual({ 'ai-tools': 3 });
    expect(first.columns['2']).toBe('Squads');
    expect(first.defaultNamespaces).toEqual([
      'edge-gw',
      'squad-payments',
      'ai-tools',
    ]);

    // Modify file with bumped mtime to verify hot-reload
    fs.writeFileSync(
      filePath,
      [
        'version: 1',
        'columns:',
        '  1: Gateway',
        'layers:',
        '  - id: gw',
        '    label: Gateway Only',
        '    shortLabel: GW',
        '    rank: 1',
        '    color: FOREST3',
        '    namespaces: [gw]',
      ].join('\n'),
      'utf8',
    );
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(filePath, future, future);

    const second = loader.load();
    expect(second.source).toBe('file');
    expect(second.layers).toHaveLength(1);
    expect(second.layers[0].id).toBe('gw');
    expect(second.columns['1']).toBe('Gateway');
  });

  it('falls back safely to built-in defaults when YAML file is missing or malformed', () => {
    const missingFile = path.join(tmpDir, 'does-not-exist.yaml');
    const logger = createMockLogger();
    const loader = new MeshLayerConfigLoader(
      new ConfigReader({ kiali: { layerMappingFile: missingFile } }),
      logger,
    );

    const fallback = loader.load();
    expect(fallback.source).toBe('default');
    expect(fallback.layers.length).toBeGreaterThanOrEqual(5);
    expect(logger.warn).toHaveBeenCalled();

    const invalidFile = path.join(tmpDir, 'invalid.yaml');
    fs.writeFileSync(invalidFile, 'layers: "not-an-array"', 'utf8');
    const loader2 = new MeshLayerConfigLoader(
      new ConfigReader({ kiali: { layerMappingFile: invalidFile } }),
      logger,
    );
    const fallback2 = loader2.load();
    expect(fallback2.source).toBe('default');
  });
});
