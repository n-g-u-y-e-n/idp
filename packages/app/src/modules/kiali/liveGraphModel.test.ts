import { Colors } from '@blueprintjs/core';
import {
  buildLiveIndex,
  classifyNamespaceLayer,
  computeImpact,
  computeSankeyLayout,
  computeTreemapLayout,
  computeWeightedImpactFlow,
  formatTrafficRate,
  KialiRawGraphResponse,
  MeshLayerMappingConfig,
  parseKialiGraph,
  SAMPLE_KIALI_GRAPH,
  searchLiveNodes,
} from './liveGraphModel';

describe('liveGraphModel', () => {
  it('merges versioned pods, skips box nodes, and aggregates live traffic accurately', () => {
    const raw: KialiRawGraphResponse = {
      timestamp: 1_766_700_000,
      duration: 3600,
      elements: {
        nodes: [
          { data: { id: 'box-ns', isBox: 'namespace', namespace: 'atomic-layer' } },
          { data: { id: 'n1', nodeType: 'app', namespace: 'open-banking-hub', app: 'ob-gw', version: 'v1' } },
          { data: { id: 'n2a', nodeType: 'app', namespace: 'composite-domain', app: 'fund-transfer', version: 'v1' } },
          { data: { id: 'n2b', nodeType: 'app', namespace: 'composite-domain', app: 'fund-transfer', version: 'v2' } },
          { data: { id: 'n3', nodeType: 'app', namespace: 'atomic-layer', app: 't24-adapter', version: 'v1' } },
          {
            data: {
              id: 'n4',
              nodeType: 'service',
              namespace: 'atomic-layer',
              service: 'cpd-cp4i.internal.org.vn',
              isServiceEntry: {
                hosts: ['cpd-cp4i.internal.org.vn'],
                location: 'MESH_EXTERNAL',
              },
            },
          },
        ],
        edges: [
          { data: { source: 'n1', target: 'n2a', isMTLS: '100', responseTime: '20', traffic: { protocol: 'http', rates: { http: '10', httpPercentErr: '0' } } } },
          { data: { source: 'n1', target: 'n2b', isMTLS: '100', responseTime: '40', traffic: { protocol: 'http', rates: { http: '5', httpPercentErr: '6' } } } },
          { data: { source: 'n2a', target: 'n3', isMTLS: '100', traffic: { protocol: 'http', rates: { http: '12', httpPercentErr: '1.5' } } } },
          { data: { source: 'n3', target: 'n4', isMTLS: '0', traffic: { protocol: 'http', rates: { http: '11', httpPercentErr: '0.5' } } } },
        ],
      },
    };

    const graph = parseKialiGraph(raw, 'namespace');
    expect(graph.counts.services).toBe(3);
    expect(graph.counts.externals).toBe(1);
    expect(graph.counts.edges).toBe(3);

    const ix = buildLiveIndex(graph);
    const ftIdx = ix.byId['svc:composite-domain/fund-transfer'];
    const edgeToFt = graph.edges[ix.inn[ftIdx][0]];
    expect(edgeToFt.rps).toBeCloseTo(15, 3);
    expect(edgeToFt.errorPct).toBeCloseTo(2, 3);
    expect(edgeToFt.responseTimeMs).toBeCloseTo(30, 3);
  });

  it('computes Sankey flow ribbons across layers and namespaces cleanly', () => {
    const graph = parseKialiGraph(SAMPLE_KIALI_GRAPH, 'layer');
    const sankey = computeSankeyLayout(graph, 'rps', 920, 480);

    expect(sankey.nodes.length).toBe(graph.groups.length);
    expect(sankey.ribbons.length).toBe(graph.groupFlows.length);
    expect(sankey.columnLabels.length).toBeGreaterThanOrEqual(4);
    for (const r of sankey.ribbons) {
      expect(r.path.startsWith('M')).toBe(true);
    }
  });

  it('computes weighted bidirectional impact flow and blast radius counts', () => {
    const graph = parseKialiGraph(SAMPLE_KIALI_GRAPH, 'namespace');
    const ix = buildLiveIndex(graph);
    const t24Idx = ix.byId['svc:atomic-layer/t24-adapter'];

    const impact2 = computeImpact(ix, t24Idx, 2);
    expect(impact2.direct).toHaveLength(3);
    expect(impact2.indirect.length).toBeGreaterThanOrEqual(4);

    const flow = computeWeightedImpactFlow(ix, t24Idx, 2);
    expect(flow.nodes.some(n => n.side === -1)).toBe(true);
    expect(flow.nodes.some(n => n.side === 0)).toBe(true);
    expect(flow.nodes.some(n => n.side === 1)).toBe(true);
    expect(flow.links.length).toBeGreaterThan(0);
  });

  it('computes squarified treemap tiles summing to 100% area and formats rates', () => {
    const graph = parseKialiGraph(SAMPLE_KIALI_GRAPH, 'namespace');
    const tiles = computeTreemapLayout(graph.rankings.externals, 'traffic', 540, 220);

    expect(tiles).toHaveLength(graph.rankings.externals.length);
    const totalShare = tiles.reduce((sum, t) => sum + t.sharePct, 0);
    expect(totalShare).toBeCloseTo(100, 1);
    for (const tile of tiles) {
      expect(tile.w).toBeGreaterThan(0);
      expect(tile.h).toBeGreaterThan(0);
      expect(tile.x + tile.w).toBeLessThanOrEqual(540);
      expect(tile.y + tile.h).toBeLessThanOrEqual(220);
    }

    const hits = searchLiveNodes(graph, 'cp4i');
    expect(hits).toHaveLength(1);
    expect(formatTrafficRate(42.56, 0)).toBe('42.6 req/s');
    expect(formatTrafficRate(0, 184320)).toBe('180.0 KB/s');
  });

  it('applies custom YAML layer mapping rules, wildcard patterns, colors, and column overrides', () => {
    const customMapping: MeshLayerMappingConfig = {
      version: 1,
      columns: { '1': 'Gateway', '2': 'Squads', '3': 'Tools' },
      layers: [
        {
          id: 'gw',
          label: 'Cluster Gateway',
          shortLabel: 'GW',
          rank: 1,
          color: 'CERULEAN3',
          namespaces: ['edge-*'],
        },
        {
          id: 'squads',
          label: 'Product Squads',
          shortLabel: 'Squads',
          rank: 2,
          color: 'ROSE3',
          namespaces: ['squad-*', 'ai-tools'],
          columnOverrides: { 'ai-tools': 3 },
        },
      ],
      defaultNamespaces: ['edge-prod', 'squad-billing', 'ai-tools'],
    };

    const billing = classifyNamespaceLayer('squad-billing', customMapping);
    expect(billing.layerId).toBe('squads');
    expect(billing.color).toBe(Colors.ROSE3);
    expect(billing.columnOverride).toBeUndefined();

    const aiTools = classifyNamespaceLayer('ai-tools', customMapping);
    expect(aiTools.layerId).toBe('squads');
    expect(aiTools.columnOverride).toBe(3);

    const raw: KialiRawGraphResponse = {
      elements: {
        nodes: [
          { data: { id: 'a', nodeType: 'app', namespace: 'edge-prod', app: 'gw' } },
          { data: { id: 'b', nodeType: 'app', namespace: 'squad-billing', app: 'bill' } },
          { data: { id: 'c', nodeType: 'app', namespace: 'ai-tools', app: 'agent' } },
        ],
        edges: [
          { data: { source: 'a', target: 'b', traffic: { protocol: 'http', rates: { http: '10' } } } },
          { data: { source: 'b', target: 'c', traffic: { protocol: 'http', rates: { http: '5' } } } },
        ],
      },
    };

    const graph = parseKialiGraph(raw, 'namespace', customMapping);
    const sankey = computeSankeyLayout(graph, 'rps', 920, 480, customMapping);
    expect(sankey.columnLabels.map(c => c.label)).toEqual([
      'Gateway',
      'Squads',
      'Tools',
    ]);
  });
});
