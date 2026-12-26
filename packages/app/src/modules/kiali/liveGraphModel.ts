import { Colors } from '@blueprintjs/core';
import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import {
  sankey as createSankey,
  sankeyLinkHorizontal,
  SankeyLink,
  SankeyNode,
} from 'd3-sankey';
import { scaleSqrt } from 'd3-scale';
import { linkHorizontal } from 'd3-shape';

export type LiveNodeType = 'svc' | 'ext';
export type LiveGroupMode = 'layer' | 'namespace';
export type FlowWeightMode = 'rps' | 'pairs';

export interface MeshLayerRuleConfig {
  id: string;
  label: string;
  shortLabel: string;
  rank: number;
  color: string;
  namespaces: string[];
  columnOverrides?: Record<string, number>;
}

export interface MeshLayerMappingConfig {
  version: number;
  columns: Record<string, string>;
  layers: MeshLayerRuleConfig[];
  defaultNamespaces: string[];
  source?: 'file' | 'default';
  filePath?: string;
}

export interface KialiRawServiceEntry {
  hosts?: string[];
  location?: string;
  namespace?: string;
}

export interface KialiRawNodeData {
  id: string;
  nodeType?: string;
  namespace?: string;
  app?: string;
  version?: string;
  workload?: string;
  service?: string;
  isBox?: string;
  isOutside?: boolean;
  isRoot?: boolean;
  isUnused?: boolean;
  isInaccessible?: boolean;
  isServiceEntry?: KialiRawServiceEntry;
}

export interface KialiRawEdgeTraffic {
  protocol?: string;
  rates?: {
    http?: string;
    httpPercentErr?: string;
    grpc?: string;
    grpcPercentErr?: string;
    tcp?: string;
  };
}

export interface KialiRawEdgeData {
  id?: string;
  source: string;
  target: string;
  isMTLS?: string;
  responseTime?: string;
  traffic?: KialiRawEdgeTraffic;
}

export interface KialiRawGraphResponse {
  timestamp?: number;
  duration?: number;
  graphType?: string;
  elements?: {
    nodes?: Array<{ data: KialiRawNodeData }>;
    edges?: Array<{ data: KialiRawEdgeData }>;
  };
}

export interface LiveGraphNode {
  id: string;
  name: string;
  type: LiveNodeType;
  namespace: string;
  layerId: string;
  layerLabel: string;
  layerRank: number;
  color: string;
  groupIndex: number;
  workload?: string;
  app?: string;
  externalKind?: 'service-entry' | 'passthrough' | 'external-caller';
  hosts?: string[];
  isUnused?: boolean;
}

export interface LiveGraphEdge {
  /** Source node index (caller / dependent) */
  a: number;
  /** Target node index (callee / dependency) */
  b: number;
  protocols: string[];
  /** Requests per second (HTTP + gRPC) */
  rps: number;
  /** TCP throughput in bytes/sec (when TCP traffic exists) */
  tcpBps: number;
  /** Error percentage (0..100) */
  errorPct: number;
  /** Latency in ms (if reported by Kiali responseTime appender) */
  responseTimeMs?: number;
  mtlsPct?: number;
}

export interface LiveGroupSummary {
  id: string;
  label: string;
  shortLabel: string;
  subtitle: string;
  layerRank: number;
  columnOverride?: number;
  color: string;
  isExternalGroup: boolean;
  services: number;
  internalPairs: number;
}

export interface LiveGroupFlow {
  a: number;
  b: number;
  pairCount: number;
  totalRps: number;
  totalTcpBps: number;
  maxErrorPct: number;
  edgeIndices: number[];
}

export interface LiveRankingRow {
  nodeIdx: number;
  directCallers: number;
  transitiveCallers: number;
  directDeps: number;
  inboundRps: number;
  inboundTcpBps: number;
  maxErrorPct: number;
  maxLatencyMs: number;
  callerNodeIndices: number[];
}

export interface LiveDependencyGraph {
  generatedAt: string;
  durationSeconds: number;
  groupMode: LiveGroupMode;
  nodes: LiveGraphNode[];
  edges: LiveGraphEdge[];
  groups: LiveGroupSummary[];
  groupFlows: LiveGroupFlow[];
  rankings: {
    services: LiveRankingRow[];
    externals: LiveRankingRow[];
  };
  counts: {
    services: number;
    externals: number;
    groups: number;
    edges: number;
    totalRps: number;
  };
}

export interface LiveGraphIndex {
  graph: LiveDependencyGraph;
  out: number[][];
  inn: number[][];
  byId: Record<string, number>;
}

export interface ImpactTraversal {
  depth: Map<number, number>;
  levels: number[][];
}

export interface ImpactResult {
  direct: number[];
  indirect: number[];
}

export interface SankeyNodeRect {
  groupIdx: number;
  col: number;
  x: number;
  y: number;
  w: number;
  h: number;
  totalWeight: number;
  inWeight: number;
  outWeight: number;
  color: string;
}

export interface SankeyRibbon {
  flowIdx: number;
  sourceGroup: number;
  targetGroup: number;
  weight: number;
  path: string;
  strokeWidth: number;
  isBackEdge: boolean;
  sourceColor: string;
  targetColor: string;
  errorPct: number;
}

export interface SankeyLayoutResult {
  width: number;
  height: number;
  nodes: SankeyNodeRect[];
  ribbons: SankeyRibbon[];
  columnLabels: Array<{ col: number; x: number; label: string }>;
}

export interface TreemapTile {
  nodeIdx: number;
  row: LiveRankingRow;
  x: number;
  y: number;
  w: number;
  h: number;
  sharePct: number;
}

export interface WeightedFlowNode {
  nodeIdx: number;
  side: -1 | 0 | 1;
  hop: number;
  x: number;
  y: number;
  w: number;
  h: number;
  trafficWeight: number;
}

export interface WeightedFlowLink {
  edgeIdx: number;
  sourceIdx: number;
  targetIdx: number;
  path: string;
  strokeWidth: number;
  labelX: number;
  labelY: number;
  errorPct: number;
  rps: number;
  tcpBps: number;
}

export interface WeightedFlowLayout {
  width: number;
  height: number;
  nodes: WeightedFlowNode[];
  links: WeightedFlowLink[];
  columns: Array<{ x: number; title: string; side: -1 | 0 | 1; hop: number }>;
}

export const DEFAULT_MESH_LAYER_MAPPING: MeshLayerMappingConfig = {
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

export function resolveBlueprintColor(tokenOrHex: string): string {
  const trimmed = tokenOrHex.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) {
    return trimmed;
  }
  const key = trimmed.toUpperCase() as keyof typeof Colors;
  if (typeof Colors[key] === 'string') {
    return Colors[key];
  }
  return Colors.GRAY2;
}

export function matchNamespacePattern(
  namespace: string,
  pattern: string,
): boolean {
  const ns = namespace.trim();
  const pat = pattern.trim();
  if (!pat) return false;
  if (pat === '*') return true;
  if (!pat.includes('*')) return ns === pat;
  const escaped = pat
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`).test(ns);
}

export function classifyNamespaceLayer(
  namespace: string,
  mapping: MeshLayerMappingConfig = DEFAULT_MESH_LAYER_MAPPING,
): {
  layerId: string;
  layerLabel: string;
  shortLabel: string;
  layerRank: number;
  columnOverride?: number;
  color: string;
} {
  for (const rule of mapping.layers) {
    if (rule.namespaces.some(pat => matchNamespacePattern(namespace, pat))) {
      return {
        layerId: rule.id,
        layerLabel: rule.label,
        shortLabel: rule.shortLabel,
        layerRank: rule.rank,
        columnOverride: rule.columnOverrides?.[namespace],
        color: resolveBlueprintColor(rule.color),
      };
    }
  }
  return {
    layerId: 'other',
    layerLabel: `Other (${namespace || 'unknown'})`,
    shortLabel: namespace || 'Other',
    layerRank: 3,
    color: Colors.GRAY2,
  };
}

export function groupColor(group: LiveGroupSummary): string {
  return group.color || (group.isExternalGroup ? Colors.GOLD3 : Colors.CERULEAN3);
}

function parseNum(val: string | undefined): number {
  if (!val) return 0;
  const n = Number.parseFloat(val);
  return Number.isFinite(n) ? n : 0;
}

export function trafficWeight(rps: number, tcpBps: number): number {
  return rps + tcpBps / 10240;
}

export function formatTrafficRate(rps: number, tcpBps: number): string {
  if (rps > 0) {
    if (rps >= 100) return `${rps.toFixed(0)} req/s`;
    if (rps >= 10) return `${rps.toFixed(1)} req/s`;
    return `${rps.toFixed(2)} req/s`;
  }
  if (tcpBps > 0) {
    if (tcpBps >= 1024 * 1024) {
      return `${(tcpBps / (1024 * 1024)).toFixed(1)} MB/s`;
    }
    if (tcpBps >= 1024) {
      return `${(tcpBps / 1024).toFixed(1)} KB/s`;
    }
    return `${tcpBps.toFixed(0)} B/s`;
  }
  return '0 req/s';
}

function canonicalizeRawNode(
  d: KialiRawNodeData,
  mapping: MeshLayerMappingConfig,
): Omit<LiveGraphNode, 'groupIndex'> | null {
  if (d.isBox) return null;

  const ns = d.namespace || 'unknown';
  const serviceName = (d.service || '').trim();
  const appName = (d.app || '').trim();
  const workloadName = (d.workload || '').trim();

  if (d.isServiceEntry) {
    const primaryHost =
      d.isServiceEntry.hosts?.[0] || serviceName || appName || d.id;
    return {
      id: `ext:se:${primaryHost}`,
      name: primaryHost,
      type: 'ext',
      namespace: d.isServiceEntry.namespace || ns,
      layerId: 'external',
      layerLabel: 'External ServiceEntry',
      layerRank: 5,
      color: Colors.GOLD3,
      externalKind: 'service-entry',
      hosts: d.isServiceEntry.hosts ?? [primaryHost],
      isUnused: d.isUnused,
    };
  }

  if (
    serviceName === 'PassthroughCluster' ||
    serviceName === 'BlackHoleCluster'
  ) {
    return {
      id: `ext:passthrough:${serviceName}`,
      name: serviceName,
      type: 'ext',
      namespace: ns,
      layerId: 'external',
      layerLabel: 'External (Unregistered)',
      layerRank: 5,
      color: Colors.RED2,
      externalKind: 'passthrough',
      isUnused: d.isUnused,
    };
  }

  if (
    d.nodeType === 'unknown' ||
    (appName === 'unknown' && !workloadName && !serviceName)
  ) {
    return {
      id: 'ext:caller:unknown',
      name: 'External / Unmeshed Caller',
      type: 'ext',
      namespace: 'external',
      layerId: 'external-caller',
      layerLabel: 'External Caller',
      layerRank: 0,
      color: Colors.GRAY3,
      externalKind: 'external-caller',
    };
  }

  const logicalName = appName || workloadName || serviceName || d.id;
  const layer = classifyNamespaceLayer(ns, mapping);
  return {
    id: `svc:${ns}/${logicalName}`,
    name: logicalName,
    type: 'svc',
    namespace: ns,
    layerId: layer.layerId,
    layerLabel: layer.layerLabel,
    layerRank: layer.layerRank,
    color: layer.color,
    app: appName || undefined,
    workload: workloadName || undefined,
    isUnused: d.isUnused,
  };
}

export function parseKialiGraph(
  raw: KialiRawGraphResponse,
  groupMode: LiveGroupMode = 'namespace',
  mapping: MeshLayerMappingConfig = DEFAULT_MESH_LAYER_MAPPING,
): LiveDependencyGraph {
  const rawNodes = raw.elements?.nodes ?? [];
  const rawEdges = raw.elements?.edges ?? [];

  const rawIdToCanonical = new Map<string, string>();
  const nodeMap = new Map<string, Omit<LiveGraphNode, 'groupIndex'>>();

  for (const item of rawNodes) {
    const d = item?.data;
    if (!d?.id) continue;
    const canon = canonicalizeRawNode(d, mapping);
    if (!canon) continue;
    rawIdToCanonical.set(d.id, canon.id);

    const existing = nodeMap.get(canon.id);
    if (!existing) {
      nodeMap.set(canon.id, canon);
    } else {
      if (!existing.workload && canon.workload) {
        existing.workload = canon.workload;
      }
      if (existing.isUnused && !canon.isUnused) {
        existing.isUnused = false;
      }
      if (canon.hosts?.length) {
        existing.hosts = Array.from(
          new Set([...(existing.hosts ?? []), ...canon.hosts]),
        );
      }
    }
  }

  const nodesList = Array.from(nodeMap.values()).sort((a, b) => {
    if (a.layerRank !== b.layerRank) return a.layerRank - b.layerRank;
    if (a.namespace !== b.namespace) return a.namespace.localeCompare(b.namespace);
    return a.name.localeCompare(b.name);
  });

  const groupKeyToIndex = new Map<string, number>();
  const groups: LiveGroupSummary[] = [];

  const getOrCreateGroup = (node: Omit<LiveGraphNode, 'groupIndex'>): number => {
    if (node.externalKind === 'external-caller') return -1;

    let key: string;
    let label: string;
    let shortLabel: string;
    let subtitle: string;
    let color: string;
    let columnOverride: number | undefined;
    let isExternalGroup = false;

    if (node.type === 'ext') {
      key = 'external';
      label = 'External Systems';
      shortLabel = 'External';
      subtitle = 'ServiceEntry & Egress';
      color = Colors.GOLD3;
      isExternalGroup = true;
    } else if (groupMode === 'layer') {
      const layer = classifyNamespaceLayer(node.namespace, mapping);
      key = layer.layerId;
      label = layer.layerLabel;
      shortLabel = layer.shortLabel;
      subtitle = layer.layerLabel;
      color = layer.color;
    } else {
      const layer = classifyNamespaceLayer(node.namespace, mapping);
      key = node.namespace;
      label = node.namespace;
      shortLabel = node.namespace;
      subtitle = layer.layerLabel;
      color = layer.color;
      columnOverride = layer.columnOverride;
    }

    const existing = groupKeyToIndex.get(key);
    if (existing !== undefined) {
      groups[existing].services += 1;
      return existing;
    }
    const idx = groups.length;
    groupKeyToIndex.set(key, idx);
    groups.push({
      id: key,
      label,
      shortLabel,
      subtitle,
      layerRank: node.layerRank,
      columnOverride,
      color,
      isExternalGroup,
      services: 1,
      internalPairs: 0,
    });
    return idx;
  };

  const nodes: LiveGraphNode[] = nodesList.map(n => ({
    ...n,
    groupIndex: getOrCreateGroup(n),
  }));

  const canonIdToIdx = new Map<string, number>();
  nodes.forEach((n, idx) => canonIdToIdx.set(n.id, idx));

  interface EdgeAcc {
    a: number;
    b: number;
    protocols: Set<string>;
    rps: number;
    tcpBps: number;
    weightedErrSum: number;
    weightedErrDenom: number;
    maxErrPct: number;
    responseTimeSum: number;
    responseTimeCount: number;
    mtlsSum: number;
    mtlsCount: number;
  }

  const edgeAccMap = new Map<string, EdgeAcc>();

  for (const item of rawEdges) {
    const d = item?.data;
    if (!d?.source || !d?.target) continue;
    const srcCanon = rawIdToCanonical.get(d.source);
    const dstCanon = rawIdToCanonical.get(d.target);
    if (!srcCanon || !dstCanon || srcCanon === dstCanon) continue;

    const a = canonIdToIdx.get(srcCanon);
    const b = canonIdToIdx.get(dstCanon);
    if (a === undefined || b === undefined) continue;

    const key = `${a}->${b}`;
    let acc = edgeAccMap.get(key);
    if (!acc) {
      acc = {
        a,
        b,
        protocols: new Set<string>(),
        rps: 0,
        tcpBps: 0,
        weightedErrSum: 0,
        weightedErrDenom: 0,
        maxErrPct: 0,
        responseTimeSum: 0,
        responseTimeCount: 0,
        mtlsSum: 0,
        mtlsCount: 0,
      };
      edgeAccMap.set(key, acc);
    }

    const proto = (d.traffic?.protocol || '').toLowerCase();
    if (proto) acc.protocols.add(proto);

    const httpRate = parseNum(d.traffic?.rates?.http);
    const httpErr = parseNum(d.traffic?.rates?.httpPercentErr);
    const grpcRate = parseNum(d.traffic?.rates?.grpc);
    const grpcErr = parseNum(d.traffic?.rates?.grpcPercentErr);
    const tcpRate = parseNum(d.traffic?.rates?.tcp);

    if (httpRate > 0) {
      acc.rps += httpRate;
      acc.weightedErrSum += httpRate * httpErr;
      acc.weightedErrDenom += httpRate;
      acc.maxErrPct = Math.max(acc.maxErrPct, httpErr);
      acc.protocols.add('http');
    }
    if (grpcRate > 0) {
      acc.rps += grpcRate;
      acc.weightedErrSum += grpcRate * grpcErr;
      acc.weightedErrDenom += grpcRate;
      acc.maxErrPct = Math.max(acc.maxErrPct, grpcErr);
      acc.protocols.add('grpc');
    }
    if (tcpRate > 0) {
      acc.tcpBps += tcpRate;
      acc.protocols.add('tcp');
    }

    const rt = parseNum(d.responseTime);
    if (rt > 0) {
      acc.responseTimeSum += rt;
      acc.responseTimeCount += 1;
    }

    if (d.isMTLS !== undefined && d.isMTLS !== '') {
      acc.mtlsSum += parseNum(d.isMTLS);
      acc.mtlsCount += 1;
    }
  }

  const edges: LiveGraphEdge[] = Array.from(edgeAccMap.values()).map(acc => ({
    a: acc.a,
    b: acc.b,
    protocols: acc.protocols.size > 0 ? Array.from(acc.protocols) : ['http'],
    rps: acc.rps,
    tcpBps: acc.tcpBps,
    errorPct:
      acc.weightedErrDenom > 0
        ? acc.weightedErrSum / acc.weightedErrDenom
        : acc.maxErrPct,
    responseTimeMs:
      acc.responseTimeCount > 0
        ? acc.responseTimeSum / acc.responseTimeCount
        : undefined,
    mtlsPct: acc.mtlsCount > 0 ? acc.mtlsSum / acc.mtlsCount : undefined,
  }));

  // Aggregate cross-group flows (including flows to External Systems)
  const flowMap = new Map<string, LiveGroupFlow>();
  edges.forEach((edge, edgeIdx) => {
    const src = nodes[edge.a];
    const dst = nodes[edge.b];
    if (src.groupIndex < 0 || dst.groupIndex < 0) return;

    if (src.groupIndex === dst.groupIndex) {
      groups[src.groupIndex].internalPairs += 1;
      return;
    }

    const key = `${src.groupIndex}->${dst.groupIndex}`;
    let flow = flowMap.get(key);
    if (!flow) {
      flow = {
        a: src.groupIndex,
        b: dst.groupIndex,
        pairCount: 0,
        totalRps: 0,
        totalTcpBps: 0,
        maxErrorPct: 0,
        edgeIndices: [],
      };
      flowMap.set(key, flow);
    }
    flow.pairCount += 1;
    flow.totalRps += edge.rps;
    flow.totalTcpBps += edge.tcpBps;
    flow.maxErrorPct = Math.max(flow.maxErrorPct, edge.errorPct);
    flow.edgeIndices.push(edgeIdx);
  });

  const groupFlows = Array.from(flowMap.values()).sort(
    (x, y) =>
      trafficWeight(y.totalRps, y.totalTcpBps) -
        trafficWeight(x.totalRps, x.totalTcpBps) || y.pairCount - x.pairCount,
  );
  groupFlows.forEach(f => {
    f.edgeIndices.sort(
      (i, j) =>
        trafficWeight(edges[j].rps, edges[j].tcpBps) -
        trafficWeight(edges[i].rps, edges[i].tcpBps),
    );
  });

  // Adjacency for rankings & transitive caller counts
  const tempOut: number[][] = Array.from({ length: nodes.length }, () => []);
  const tempInn: number[][] = Array.from({ length: nodes.length }, () => []);
  edges.forEach((e, ei) => {
    tempOut[e.a].push(ei);
    tempInn[e.b].push(ei);
  });

  const countTransitiveCallers = (targetIdx: number): number => {
    const visited = new Set<number>([targetIdx]);
    const queue = [targetIdx];
    let count = 0;
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const ei of tempInn[curr]) {
        const caller = edges[ei].a;
        if (!visited.has(caller)) {
          visited.add(caller);
          if (nodes[caller].type === 'svc') count += 1;
          queue.push(caller);
        }
      }
    }
    return count;
  };

  const buildRankingRow = (idx: number): LiveRankingRow => {
    const incoming = tempInn[idx].map(ei => edges[ei]);
    const callers = new Set<number>();
    let inboundRps = 0;
    let inboundTcpBps = 0;
    let maxErrorPct = 0;
    let maxLatencyMs = 0;

    for (const e of incoming) {
      if (nodes[e.a].type === 'svc') callers.add(e.a);
      inboundRps += e.rps;
      inboundTcpBps += e.tcpBps;
      maxErrorPct = Math.max(maxErrorPct, e.errorPct);
      if (e.responseTimeMs !== undefined) {
        maxLatencyMs = Math.max(maxLatencyMs, e.responseTimeMs);
      }
    }

    const directDeps = new Set(tempOut[idx].map(ei => edges[ei].b)).size;

    return {
      nodeIdx: idx,
      directCallers: callers.size,
      transitiveCallers: countTransitiveCallers(idx),
      directDeps,
      inboundRps,
      inboundTcpBps,
      maxErrorPct,
      maxLatencyMs,
      callerNodeIndices: Array.from(callers).sort((x, y) =>
        nodes[x].name.localeCompare(nodes[y].name),
      ),
    };
  };

  const serviceRankings = nodes
    .map((n, idx) => (n.type === 'svc' ? buildRankingRow(idx) : null))
    .filter((r): r is LiveRankingRow => r !== null && r.directCallers > 0)
    .sort(
      (x, y) =>
        y.directCallers - x.directCallers ||
        y.transitiveCallers - x.transitiveCallers ||
        trafficWeight(y.inboundRps, y.inboundTcpBps) -
          trafficWeight(x.inboundRps, x.inboundTcpBps),
    );

  const externalRankings = nodes
    .map((n, idx) =>
      n.type === 'ext' && n.externalKind !== 'external-caller'
        ? buildRankingRow(idx)
        : null,
    )
    .filter((r): r is LiveRankingRow => r !== null && r.directCallers > 0)
    .sort(
      (x, y) =>
        y.directCallers - x.directCallers ||
        trafficWeight(y.inboundRps, y.inboundTcpBps) -
          trafficWeight(x.inboundRps, x.inboundTcpBps),
    );

  const generatedAt = raw.timestamp
    ? new Date(raw.timestamp * 1000).toISOString()
    : new Date().toISOString();

  const totalRps = edges.reduce((sum, e) => sum + e.rps, 0);

  return {
    generatedAt,
    durationSeconds: raw.duration ?? 3600,
    groupMode,
    nodes,
    edges,
    groups,
    groupFlows,
    rankings: {
      services: serviceRankings,
      externals: externalRankings,
    },
    counts: {
      services: nodes.filter(n => n.type === 'svc').length,
      externals: nodes.filter(
        n => n.type === 'ext' && n.externalKind !== 'external-caller',
      ).length,
      groups: groups.length,
      edges: edges.length,
      totalRps,
    },
  };
}

export function buildLiveIndex(graph: LiveDependencyGraph): LiveGraphIndex {
  const n = graph.nodes.length;
  const out: number[][] = Array.from({ length: n }, () => []);
  const inn: number[][] = Array.from({ length: n }, () => []);
  const byId: Record<string, number> = {};

  graph.nodes.forEach((node, idx) => {
    byId[node.id] = idx;
  });
  graph.edges.forEach((edge, idx) => {
    out[edge.a].push(idx);
    inn[edge.b].push(idx);
  });

  return { graph, out, inn, byId };
}

export function traverseLive(
  ix: LiveGraphIndex,
  centerIdx: number,
  side: 'out' | 'in',
  maxDepth: number,
): ImpactTraversal {
  const adj = side === 'out' ? ix.out : ix.inn;
  const depth = new Map<number, number>([[centerIdx, 0]]);
  const levels: number[][] = [[centerIdx]];

  for (let d = 1; d <= maxDepth; d += 1) {
    const next: number[] = [];
    for (const u of levels[d - 1]) {
      for (const ei of adj[u] ?? []) {
        const edge = ix.graph.edges[ei];
        const v = side === 'out' ? edge.b : edge.a;
        if (!depth.has(v)) {
          depth.set(v, d);
          next.push(v);
        }
      }
    }
    levels.push(next);
    if (next.length === 0) break;
  }

  return { depth, levels };
}

export function computeImpact(
  ix: LiveGraphIndex,
  centerIdx: number,
  maxDepth: number,
): ImpactResult {
  const seen = new Set<number>([centerIdx]);
  const direct: number[] = [];
  const indirect: number[] = [];

  const takeServices = (candidates: number[], target: number[]) => {
    for (const v of candidates) {
      if (!seen.has(v) && ix.graph.nodes[v]?.type === 'svc') {
        seen.add(v);
        target.push(v);
      }
    }
  };

  const directCallers = (u: number) =>
    (ix.inn[u] ?? []).map(ei => ix.graph.edges[ei].a);

  takeServices(directCallers(centerIdx), direct);

  let frontier = direct;
  for (let d = 2; d <= maxDepth && frontier.length > 0; d += 1) {
    const next: number[] = [];
    for (const u of frontier) {
      takeServices(directCallers(u), next);
    }
    indirect.push(...next);
    frontier = next;
  }

  return { direct, indirect };
}

export function searchLiveNodes(
  graph: LiveDependencyGraph,
  query: string,
  limit = 20,
): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: number[] = [];
  for (let i = 0; i < graph.nodes.length && hits.length < limit; i += 1) {
    const n = graph.nodes[i];
    const hay = `${n.name} ${n.namespace} ${n.layerLabel} ${n.id} ${(n.hosts ?? []).join(' ')}`.toLowerCase();
    if (hay.includes(q)) hits.push(i);
  }
  return hits;
}

/**
 * D3 Sankey layout (`d3-sankey`) for View 1 (Flow Map).
 * Uses d3-sankey iterative relaxation to minimize crossings, aligns columns to the YAML
 * tier mapping, and generates smooth horizontal flow paths via `sankeyLinkHorizontal()`.
 */
export function computeSankeyLayout(
  graph: LiveDependencyGraph,
  weightMode: FlowWeightMode = 'rps',
  width = 920,
  height = 480,
  mapping: MeshLayerMappingConfig = DEFAULT_MESH_LAYER_MAPPING,
): SankeyLayoutResult {
  const { groups, groupFlows } = graph;
  if (groups.length === 0) {
    return { width, height, nodes: [], ribbons: [], columnLabels: [] };
  }

  const maxServiceRank = Math.max(
    4,
    ...groups
      .filter(g => !g.isExternalGroup)
      .map(g => g.columnOverride ?? g.layerRank),
  );
  const externalCol = maxServiceRank + 1;

  const rawColForGroup = (g: LiveGroupSummary): number => {
    if (g.isExternalGroup) return externalCol;
    if (g.columnOverride !== undefined) return g.columnOverride;
    return Math.max(1, g.layerRank);
  };

  const rawCols = groups.map(rawColForGroup);
  const distinctCols = Array.from(new Set(rawCols)).sort((a, b) => a - b);
  const colIndexMap = new Map<number, number>();
  distinctCols.forEach((rawCol, i) => colIndexMap.set(rawCol, i));

  const groupCol = rawCols.map(c => colIndexMap.get(c) ?? 0);
  const colCount = Math.max(1, distinctCols.length);

  const flowWeight = (f: LiveGroupFlow): number => {
    if (weightMode === 'pairs') return Math.max(1, f.pairCount);
    return Math.max(0.5, trafficWeight(f.totalRps, f.totalTcpBps));
  };

  const padLeft = 18;
  const padRight = 140;
  const padTop = 34;
  const padBottom = 20;
  const nodeW = 16;
  const innerW = width - padLeft - padRight - nodeW;

  const colX = (c: number) =>
    colCount === 1
      ? padLeft + innerW / 2
      : padLeft + (c / (colCount - 1)) * innerW;

  interface SankeyNodeExtra {
    groupIdx: number;
    col: number;
  }
  interface SankeyLinkExtra {
    flowIdx: number;
  }

  type D3SNode = SankeyNode<SankeyNodeExtra, SankeyLinkExtra>;
  type D3SLink = SankeyLink<SankeyNodeExtra, SankeyLinkExtra>;

  const forwardLinks: Array<{
    source: number;
    target: number;
    value: number;
    flowIdx: number;
  }> = [];
  const backFlows: number[] = [];

  groupFlows.forEach((f, flowIdx) => {
    if (groupCol[f.b] > groupCol[f.a]) {
      forwardLinks.push({
        source: f.a,
        target: f.b,
        value: flowWeight(f),
        flowIdx,
      });
    } else {
      backFlows.push(flowIdx);
    }
  });

  const d3NodesInput: SankeyNodeExtra[] = groups.map((_, groupIdx) => ({
    groupIdx,
    col: groupCol[groupIdx],
  }));

  const generator = createSankey<SankeyNodeExtra, SankeyLinkExtra>()
    .nodeWidth(nodeW)
    .nodePadding(16)
    .iterations(24)
    .extent([
      [padLeft, padTop],
      [width - padRight, height - padBottom],
    ])
    .nodeAlign((node, n) => Math.min(node.col, Math.max(0, n - 1)));

  const computed = generator({
    nodes: d3NodesInput.map(n => ({ ...n })),
    links: forwardLinks.map(l => ({ ...l })),
  });

  // Align horizontal positions cleanly to the YAML-defined tier columns
  for (const n of computed.nodes) {
    const x = colX(n.col);
    n.x0 = x;
    n.x1 = x + nodeW;
    const h = (n.y1 ?? 0) - (n.y0 ?? 0);
    if (h < 14) {
      const mid = ((n.y0 ?? padTop) + (n.y1 ?? padTop + 14)) / 2;
      n.y0 = Math.max(padTop, mid - 7);
      n.y1 = n.y0 + 14;
    }
  }

  const nodeRects: SankeyNodeRect[] = new Array(groups.length);
  for (const n of computed.nodes) {
    const g = groups[n.groupIdx];
    const inW = (n.targetLinks ?? []).reduce((s, l) => s + l.value, 0);
    const outW = (n.sourceLinks ?? []).reduce((s, l) => s + l.value, 0);
    nodeRects[n.groupIdx] = {
      groupIdx: n.groupIdx,
      col: n.col,
      x: n.x0 ?? colX(n.col),
      y: n.y0 ?? padTop,
      w: nodeW,
      h: Math.max(14, (n.y1 ?? padTop + 14) - (n.y0 ?? padTop)),
      totalWeight: n.value ?? Math.max(inW, outW, 1),
      inWeight: inW,
      outWeight: outW,
      color: groupColor(g),
    };
  }

  const linkPathGen = sankeyLinkHorizontal<SankeyNodeExtra, SankeyLinkExtra>();
  const ribbons: SankeyRibbon[] = [];

  for (const link of computed.links as D3SLink[]) {
    const srcNode = link.source as D3SNode;
    const dstNode = link.target as D3SNode;
    const f = groupFlows[link.flowIdx];
    const d = linkPathGen(link) ?? '';
    ribbons.push({
      flowIdx: link.flowIdx,
      sourceGroup: srcNode.groupIdx,
      targetGroup: dstNode.groupIdx,
      weight: link.value,
      path: d,
      strokeWidth: Math.max(2, link.width ?? 2),
      isBackEdge: false,
      sourceColor: nodeRects[srcNode.groupIdx].color,
      targetColor: nodeRects[dstNode.groupIdx].color,
      errorPct: f.maxErrorPct,
    });
  }

  // Render any reverse/same-column flows cleanly as dashed overhead arcs
  for (const fi of backFlows) {
    const f = groupFlows[fi];
    const src = nodeRects[f.a];
    const dst = nodeRects[f.b];
    if (!src || !dst) continue;
    const x0 = src.x + src.w / 2;
    const x1 = dst.x + dst.w / 2;
    const archY = Math.max(padTop - 10, Math.min(src.y, dst.y) - 24);
    ribbons.push({
      flowIdx: fi,
      sourceGroup: f.a,
      targetGroup: f.b,
      weight: flowWeight(f),
      path: `M${x0.toFixed(1)},${src.y.toFixed(1)} Q${((x0 + x1) / 2).toFixed(1)},${archY.toFixed(1)} ${x1.toFixed(1)},${dst.y.toFixed(1)}`,
      strokeWidth: 2.5,
      isBackEdge: true,
      sourceColor: src.color,
      targetColor: dst.color,
      errorPct: f.maxErrorPct,
    });
  }

  const columnLabels = distinctCols.map((rawCol, c) => ({
    col: c,
    x: colX(c),
    label:
      mapping.columns[String(rawCol)] ??
      (rawCol === externalCol ? 'External' : `Tier ${rawCol}`),
  }));

  return { width, height, nodes: nodeRects, ribbons, columnLabels };
}

/**
 * Weighted bidirectional dependency flow layout for View 2 (Impact Explorer).
 * Left columns = Upstream dependencies (Depends on); Center = Focused node; Right = Downstream callers.
 * Curve stroke thickness scales smoothly with live traffic weight so heavy dependencies stand out immediately.
 */
export function computeWeightedImpactFlow(
  ix: LiveGraphIndex,
  centerIdx: number,
  depth: number,
  cap = 14,
): WeightedFlowLayout {
  const nodeW = 216;
  const nodeH = 44;
  const colGap = 84;
  const rowGap = 12;
  const padX = 28;
  const padTop = 50;
  const padBottom = 26;

  const nodes: WeightedFlowNode[] = [];
  const rawLinks: Array<{ edgeIdx: number; a: number; b: number }> = [];
  const posMap = new Map<string, WeightedFlowNode>();
  const colSpecs: Array<{
    side: -1 | 0 | 1;
    hop: number;
    nodeIndices: number[];
  }> = [];

  // Upstream (left: side = -1)
  const trOut = traverseLive(ix, centerIdx, 'out', depth);
  for (let h = trOut.levels.length - 1; h >= 1; h -= 1) {
    const list = trOut.levels[h].slice(0, cap);
    if (list.length > 0) {
      colSpecs.push({ side: -1, hop: h, nodeIndices: list });
    }
  }

  // Center (side = 0)
  colSpecs.push({ side: 0, hop: 0, nodeIndices: [centerIdx] });

  // Downstream (right: side = 1)
  const trIn = traverseLive(ix, centerIdx, 'in', depth);
  for (let h = 1; h < trIn.levels.length; h += 1) {
    const list = trIn.levels[h].slice(0, cap);
    if (list.length > 0) {
      colSpecs.push({ side: 1, hop: h, nodeIndices: list });
    }
  }

  const maxRows = Math.max(1, ...colSpecs.map(c => c.nodeIndices.length));
  const contentH = maxRows * nodeH + Math.max(0, maxRows - 1) * rowGap;
  const height = Math.max(260, contentH + padTop + padBottom);
  const contentW =
    colSpecs.length * nodeW + Math.max(0, colSpecs.length - 1) * colGap;
  const width = Math.max(760, contentW + padX * 2);
  const startX = (width - contentW) / 2;

  const columns: WeightedFlowLayout['columns'] = [];

  colSpecs.forEach((spec, cIdx) => {
    const x = startX + cIdx * (nodeW + colGap);
    let title = 'Focused Component';
    if (spec.side === -1) title = `Depends On · Hop ${spec.hop}`;
    else if (spec.side === 1) title = `Depended On By · Hop ${spec.hop}`;

    columns.push({
      x: x + nodeW / 2,
      title,
      side: spec.side,
      hop: spec.hop,
    });

    const sorted = [...spec.nodeIndices].sort((a, b) => {
      const wa = (ix.inn[a] ?? []).reduce(
        (s, ei) => s + trafficWeight(ix.graph.edges[ei].rps, ix.graph.edges[ei].tcpBps),
        0,
      );
      const wb = (ix.inn[b] ?? []).reduce(
        (s, ei) => s + trafficWeight(ix.graph.edges[ei].rps, ix.graph.edges[ei].tcpBps),
        0,
      );
      return wb - wa || ix.graph.nodes[a].name.localeCompare(ix.graph.nodes[b].name);
    });

    const colH = sorted.length * nodeH + Math.max(0, sorted.length - 1) * rowGap;
    const topY = padTop + (contentH - colH) / 2;

    sorted.forEach((nIdx, rIdx) => {
      const y = topY + rIdx * (nodeH + rowGap);
      const item: WeightedFlowNode = {
        nodeIdx: nIdx,
        side: spec.side,
        hop: spec.hop,
        x,
        y,
        w: nodeW,
        h: nodeH,
        trafficWeight: 0,
      };
      nodes.push(item);
      posMap.set(`${spec.side}:${spec.hop}:${nIdx}`, item);
    });
  });

  // Collect edges between adjacent hops on upstream side (out)
  for (let h = 1; h < trOut.levels.length; h += 1) {
    for (const v of trOut.levels[h]) {
      for (const ei of ix.inn[v] ?? []) {
        const e = ix.graph.edges[ei];
        if (trOut.depth.get(e.a) === h - 1) {
          rawLinks.push({ edgeIdx: ei, a: e.a, b: e.b });
        }
      }
    }
  }

  // Collect edges between adjacent hops on downstream side (in)
  for (let h = 1; h < trIn.levels.length; h += 1) {
    for (const u of trIn.levels[h]) {
      for (const ei of ix.out[u] ?? []) {
        const e = ix.graph.edges[ei];
        if (trIn.depth.get(e.b) === h - 1) {
          rawLinks.push({ edgeIdx: ei, a: e.a, b: e.b });
        }
      }
    }
  }

  const maxLinkWeight = Math.max(
    1,
    ...rawLinks.map(l => {
      const e = ix.graph.edges[l.edgeIdx];
      return trafficWeight(e.rps, e.tcpBps);
    }),
  );

  const widthScale = scaleSqrt()
    .domain([0, maxLinkWeight])
    .range([1.8, 9.5])
    .clamp(true);

  const horizontalLink = linkHorizontal<
    { source: [number, number]; target: [number, number] },
    [number, number]
  >()
    .x(d => d[0])
    .y(d => d[1]);

  const seenEdges = new Set<number>();
  const links: WeightedFlowLink[] = [];

  for (const l of rawLinks) {
    if (seenEdges.has(l.edgeIdx)) continue;
    seenEdges.add(l.edgeIdx);

    const e = ix.graph.edges[l.edgeIdx];
    let srcBox: WeightedFlowNode | undefined;
    let dstBox: WeightedFlowNode | undefined;

    const outDepthA = trOut.depth.get(l.a);
    const outDepthB = trOut.depth.get(l.b);
    if (outDepthA !== undefined && outDepthB === outDepthA + 1) {
      srcBox = posMap.get(`${outDepthA === 0 ? 0 : -1}:${outDepthA}:${l.a}`);
      dstBox = posMap.get(`-1:${outDepthB}:${l.b}`);
    } else {
      const inDepthB = trIn.depth.get(l.b);
      const inDepthA = trIn.depth.get(l.a);
      if (inDepthB !== undefined && inDepthA === inDepthB + 1) {
        srcBox = posMap.get(`1:${inDepthA}:${l.a}`);
        dstBox = posMap.get(`${inDepthB === 0 ? 0 : 1}:${inDepthB}:${l.b}`);
      }
    }

    if (!srcBox || !dstBox) continue;

    const leftToRight = srcBox.x < dstBox.x;
    const x1 = leftToRight ? srcBox.x + srcBox.w : srcBox.x;
    const y1 = srcBox.y + srcBox.h / 2;
    const x2 = leftToRight ? dstBox.x : dstBox.x + dstBox.w;
    const y2 = dstBox.y + dstBox.h / 2;

    const w = trafficWeight(e.rps, e.tcpBps);
    const path =
      horizontalLink({ source: [x1, y1], target: [x2, y2] }) ?? '';

    links.push({
      edgeIdx: l.edgeIdx,
      sourceIdx: l.a,
      targetIdx: l.b,
      path,
      strokeWidth: widthScale(w),
      labelX: (x1 + x2) / 2,
      labelY: (y1 + y2) / 2,
      errorPct: e.errorPct,
      rps: e.rps,
      tcpBps: e.tcpBps,
    });
  }

  return { width, height, nodes, links, columns };
}

/**
 * D3 squarified treemap layout (`d3-hierarchy`) for View 4 (External Systems).
 */
export function computeTreemapLayout(
  rows: LiveRankingRow[],
  metric: 'callers' | 'traffic',
  width = 520,
  height = 240,
): TreemapTile[] {
  if (rows.length === 0) return [];

  interface TreeDatum {
    row?: LiveRankingRow;
    value?: number;
    children?: TreeDatum[];
  }

  const children: TreeDatum[] = rows.map(row => ({
    row,
    value:
      metric === 'callers'
        ? Math.max(1, row.directCallers)
        : Math.max(0.5, trafficWeight(row.inboundRps, row.inboundTcpBps)),
  }));

  const root = hierarchy<TreeDatum>({ children })
    .sum(d => d.value ?? 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  const totalValue = root.value || 1;

  const layoutRoot = treemap<TreeDatum>()
    .tile(treemapSquarify)
    .size([width, height])
    .paddingInner(4)
    .round(true)(root);

  return layoutRoot.leaves().map(leaf => ({
    nodeIdx: leaf.data.row!.nodeIdx,
    row: leaf.data.row!,
    x: leaf.x0,
    y: leaf.y0,
    w: Math.max(0, leaf.x1 - leaf.x0),
    h: Math.max(0, leaf.y1 - leaf.y0),
    sharePct: ((leaf.value ?? 0) / totalValue) * 100,
  }));
}

/**
 * Clean enterprise 6-layer mesh snapshot used ONLY as an explicit preview fallback
 * when live Kiali is unreachable or returns an empty graph.
 */
export const SAMPLE_KIALI_GRAPH: KialiRawGraphResponse = {
  duration: 3600,
  graphType: 'versionedApp',
  elements: {
    nodes: [
      { data: { id: 'n-ingress', nodeType: 'app', namespace: 'istio-ingress', app: 'istio-ingressgateway', workload: 'istio-ingressgateway' } },
      { data: { id: 'n-ob-gw', nodeType: 'app', namespace: 'open-banking-hub', app: 'open-banking-gateway', workload: 'open-banking-gateway' } },
      { data: { id: 'n-pay-orch', nodeType: 'app', namespace: 'payment-orchestration', app: 'payment-orchestrator', workload: 'payment-orchestrator' } },
      { data: { id: 'n-mcs', nodeType: 'app', namespace: 'org-new-mcs', app: 'mcs-channel-bff', workload: 'mcs-channel-bff' } },
      { data: { id: 'n-retail', nodeType: 'app', namespace: 'org-retail-squad', app: 'retail-mobile-bff', workload: 'retail-mobile-bff' } },
      { data: { id: 'n-comp-ft', nodeType: 'app', namespace: 'composite-domain', app: 'fund-transfer-domain', workload: 'fund-transfer-domain' } },
      { data: { id: 'n-comp-acct', nodeType: 'app', namespace: 'composite-domain', app: 'current-account-domain', workload: 'current-account-domain' } },
      { data: { id: 'n-comp-cust', nodeType: 'app', namespace: 'composite-customer', app: 'customer-profile-domain', workload: 'customer-profile-domain' } },
      { data: { id: 'n-atom-t24', nodeType: 'app', namespace: 'atomic-layer', app: 't24-adapter', workload: 't24-adapter' } },
      { data: { id: 'n-atom-card', nodeType: 'app', namespace: 'atomic-layer', app: 'card-adapter', workload: 'card-adapter' } },
      { data: { id: 'n-atom-ledger', nodeType: 'app', namespace: 'atomic-layer', app: 'core-ledger-atomic', workload: 'core-ledger-atomic' } },
      { data: { id: 'n-backstage', nodeType: 'app', namespace: 'support-tools', app: 'backstage-portal', workload: 'backstage-portal' } },
      { data: { id: 'n-mcp', nodeType: 'app', namespace: 'mcp', app: 'mcp-postgres-server', workload: 'mcp-postgres-server' } },
      {
        data: {
          id: 'n-ext-cp4i',
          nodeType: 'service',
          namespace: 'atomic-layer',
          service: 'cpd-cp4i.internal.org.vn',
          isServiceEntry: {
            hosts: ['cpd-cp4i.internal.org.vn'],
            location: 'MESH_EXTERNAL',
            namespace: 'atomic-layer',
          },
        },
      },
      {
        data: {
          id: 'n-ext-pg',
          nodeType: 'service',
          namespace: 'atomic-layer',
          service: 'postgres.internal.org.vn',
          isServiceEntry: {
            hosts: ['postgres.internal.org.vn'],
            location: 'MESH_EXTERNAL',
            namespace: 'atomic-layer',
          },
        },
      },
      {
        data: {
          id: 'n-ext-napas',
          nodeType: 'service',
          namespace: 'atomic-layer',
          service: 'napas-gw.external.vn',
          isServiceEntry: {
            hosts: ['napas-gw.external.vn'],
            location: 'MESH_EXTERNAL',
            namespace: 'atomic-layer',
          },
        },
      },
      {
        data: {
          id: 'n-ext-vnpay',
          nodeType: 'service',
          namespace: 'atomic-layer',
          service: 'vnpay-billing.external.vn',
          isServiceEntry: {
            hosts: ['vnpay-billing.external.vn'],
            location: 'MESH_EXTERNAL',
            namespace: 'atomic-layer',
          },
        },
      },
    ],
    edges: [
      { data: { source: 'n-ingress', target: 'n-ob-gw', isMTLS: '100', responseTime: '18', traffic: { protocol: 'http', rates: { http: '42.5', httpPercentErr: '0.2' } } } },
      { data: { source: 'n-ingress', target: 'n-pay-orch', isMTLS: '100', responseTime: '24', traffic: { protocol: 'http', rates: { http: '31.2', httpPercentErr: '0.4' } } } },
      { data: { source: 'n-ingress', target: 'n-mcs', isMTLS: '100', responseTime: '14', traffic: { protocol: 'http', rates: { http: '19.8', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-ingress', target: 'n-retail', isMTLS: '100', responseTime: '16', traffic: { protocol: 'http', rates: { http: '54.0', httpPercentErr: '0.1' } } } },
      { data: { source: 'n-ob-gw', target: 'n-comp-ft', isMTLS: '100', responseTime: '41', traffic: { protocol: 'http', rates: { http: '28.4', httpPercentErr: '0.3' } } } },
      { data: { source: 'n-ob-gw', target: 'n-comp-cust', isMTLS: '100', responseTime: '22', traffic: { protocol: 'http', rates: { http: '14.1', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-pay-orch', target: 'n-comp-ft', isMTLS: '100', responseTime: '49', traffic: { protocol: 'http', rates: { http: '26.7', httpPercentErr: '0.8' } } } },
      { data: { source: 'n-pay-orch', target: 'n-comp-acct', isMTLS: '100', responseTime: '19', traffic: { protocol: 'http', rates: { http: '12.5', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-mcs', target: 'n-comp-acct', isMTLS: '100', responseTime: '21', traffic: { protocol: 'http', rates: { http: '11.4', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-mcs', target: 'n-comp-cust', isMTLS: '100', responseTime: '25', traffic: { protocol: 'http', rates: { http: '8.9', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-retail', target: 'n-comp-acct', isMTLS: '100', responseTime: '17', traffic: { protocol: 'http', rates: { http: '33.6', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-retail', target: 'n-comp-cust', isMTLS: '100', responseTime: '20', traffic: { protocol: 'http', rates: { http: '24.2', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-retail', target: 'n-comp-ft', isMTLS: '100', responseTime: '45', traffic: { protocol: 'http', rates: { http: '18.0', httpPercentErr: '0.4' } } } },
      { data: { source: 'n-comp-ft', target: 'n-atom-t24', isMTLS: '100', responseTime: '68', traffic: { protocol: 'http', rates: { http: '44.0', httpPercentErr: '0.6' } } } },
      { data: { source: 'n-comp-ft', target: 'n-atom-ledger', isMTLS: '100', responseTime: '32', traffic: { protocol: 'http', rates: { http: '39.5', httpPercentErr: '0.2' } } } },
      { data: { source: 'n-comp-ft', target: 'n-atom-card', isMTLS: '100', responseTime: '53', traffic: { protocol: 'http', rates: { http: '11.8', httpPercentErr: '1.4' } } } },
      { data: { source: 'n-comp-acct', target: 'n-atom-t24', isMTLS: '100', responseTime: '55', traffic: { protocol: 'http', rates: { http: '41.2', httpPercentErr: '0.1' } } } },
      { data: { source: 'n-comp-acct', target: 'n-atom-ledger', isMTLS: '100', responseTime: '27', traffic: { protocol: 'http', rates: { http: '29.0', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-comp-cust', target: 'n-atom-t24', isMTLS: '100', responseTime: '48', traffic: { protocol: 'http', rates: { http: '22.5', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-comp-cust', target: 'n-atom-card', isMTLS: '100', responseTime: '40', traffic: { protocol: 'http', rates: { http: '9.4', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-atom-t24', target: 'n-ext-cp4i', isMTLS: '0', responseTime: '61', traffic: { protocol: 'http', rates: { http: '98.2', httpPercentErr: '0.4' } } } },
      { data: { source: 'n-atom-card', target: 'n-ext-cp4i', isMTLS: '0', responseTime: '47', traffic: { protocol: 'http', rates: { http: '16.5', httpPercentErr: '1.2' } } } },
      { data: { source: 'n-atom-card', target: 'n-ext-napas', isMTLS: '0', responseTime: '82', traffic: { protocol: 'http', rates: { http: '8.7', httpPercentErr: '0.5' } } } },
      { data: { source: 'n-atom-card', target: 'n-ext-vnpay', isMTLS: '0', responseTime: '59', traffic: { protocol: 'http', rates: { http: '5.4', httpPercentErr: '0.2' } } } },
      { data: { source: 'n-atom-ledger', target: 'n-ext-pg', isMTLS: '0', traffic: { protocol: 'tcp', rates: { tcp: '184320' } } } },
      { data: { source: 'n-atom-t24', target: 'n-ext-pg', isMTLS: '0', traffic: { protocol: 'tcp', rates: { tcp: '73728' } } } },
      { data: { source: 'n-backstage', target: 'n-mcp', isMTLS: '100', responseTime: '12', traffic: { protocol: 'http', rates: { http: '2.4', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-backstage', target: 'n-comp-acct', isMTLS: '100', responseTime: '15', traffic: { protocol: 'http', rates: { http: '1.1', httpPercentErr: '0.0' } } } },
      { data: { source: 'n-mcp', target: 'n-ext-pg', isMTLS: '0', traffic: { protocol: 'tcp', rates: { tcp: '14336' } } } },
    ],
  },
};
