import { useMemo, useState } from 'react';
import {
  Button,
  ButtonGroup,
  Colors,
  InputGroup,
  Section,
  Tag,
} from '@blueprintjs/core';
import { scaleLinear } from 'd3-scale';
import {
  computeTreemapLayout,
  formatTrafficRate,
  LiveDependencyGraph,
  LiveRankingRow,
  trafficWeight,
} from './liveGraphModel';

interface LiveRankingsViewProps {
  graph: LiveDependencyGraph;
  onSelectNode: (nodeId: string) => void;
}

type SortBy = 'callers' | 'traffic';

/** BlueprintJS Extended Colors (*2 shades for crisp WCAG white-text legibility on tiles) */
const EXTENDED_TILE_PALETTE = [
  Colors.VERMILION2,
  Colors.SEPIA2,
  Colors.GOLD2,
  Colors.TURQUOISE2,
  Colors.INDIGO2,
  Colors.ROSE2,
  Colors.FOREST2,
  Colors.CERULEAN2,
];

function sortRows(rows: LiveRankingRow[], sortBy: SortBy): LiveRankingRow[] {
  const copy = [...rows];
  if (sortBy === 'traffic') {
    return copy.sort(
      (a, b) =>
        trafficWeight(b.inboundRps, b.inboundTcpBps) -
          trafficWeight(a.inboundRps, a.inboundTcpBps) ||
        b.directCallers - a.directCallers,
    );
  }
  return copy.sort(
    (a, b) =>
      b.directCallers - a.directCallers ||
      b.transitiveCallers - a.transitiveCallers ||
      trafficWeight(b.inboundRps, b.inboundTcpBps) -
        trafficWeight(a.inboundRps, a.inboundTcpBps),
  );
}

export const LiveRankingsView = ({
  graph,
  onSelectNode,
}: LiveRankingsViewProps) => {
  const [filterText, setFilterText] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('callers');

  const query = filterText.trim().toLowerCase();

  const serviceRows = useMemo(() => {
    const filtered = graph.rankings.services.filter(r => {
      if (!query) return true;
      const n = graph.nodes[r.nodeIdx];
      return `${n.name} ${n.namespace} ${n.layerLabel}`.toLowerCase().includes(query);
    });
    return sortRows(filtered, sortBy);
  }, [graph.rankings.services, graph.nodes, query, sortBy]);

  const externalRows = useMemo(() => {
    const filtered = graph.rankings.externals.filter(r => {
      if (!query) return true;
      const n = graph.nodes[r.nodeIdx];
      return `${n.name} ${(n.hosts ?? []).join(' ')}`.toLowerCase().includes(query);
    });
    return sortRows(filtered, sortBy);
  }, [graph.rankings.externals, graph.nodes, query, sortBy]);

  const callerScale = useMemo(() => {
    const maxVal = Math.max(1, ...serviceRows.map(r => r.transitiveCallers));
    return scaleLinear().domain([0, maxVal]).range([0, 100]).clamp(true);
  }, [serviceRows]);

  const trafficScale = useMemo(() => {
    const maxVal = Math.max(
      1,
      ...serviceRows.map(r => trafficWeight(r.inboundRps, r.inboundTcpBps)),
    );
    return scaleLinear().domain([0, maxVal]).range([0, 100]).clamp(true);
  }, [serviceRows]);

  const serviceTrafficShare = useMemo(() => {
    const total = serviceRows.reduce(
      (sum, r) => sum + trafficWeight(r.inboundRps, r.inboundTcpBps),
      0,
    );
    if (total <= 0) return [];
    const top = serviceRows.slice(0, 5).map(r => {
      const node = graph.nodes[r.nodeIdx];
      const w = trafficWeight(r.inboundRps, r.inboundTcpBps);
      return {
        id: node.id,
        name: node.name,
        pct: (w / total) * 100,
        color: node.color,
      };
    });
    const usedPct = top.reduce((s, t) => s + t.pct, 0);
    if (usedPct < 99.5 && serviceRows.length > 5) {
      top.push({
        id: '__other__',
        name: `+${serviceRows.length - 5}`,
        pct: 100 - usedPct,
        color: Colors.GRAY3,
      });
    }
    return top;
  }, [serviceRows, graph.nodes]);

  const treemapTiles = useMemo(
    () => computeTreemapLayout(externalRows, sortBy, 540, 210),
    [externalRows, sortBy],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <InputGroup
          size="small"
          leftIcon="search"
          placeholder="Filter…"
          value={filterText}
          onChange={e => setFilterText(e.target.value)}
          style={{ width: 200 }}
        />
        <ButtonGroup>
          <Button
            size="small"
            active={sortBy === 'callers'}
            intent={sortBy === 'callers' ? 'primary' : 'none'}
            onClick={() => setSortBy('callers')}
          >
            Callers
          </Button>
          <Button
            size="small"
            active={sortBy === 'traffic'}
            intent={sortBy === 'traffic' ? 'primary' : 'none'}
            onClick={() => setSortBy('traffic')}
          >
            Traffic
          </Button>
        </ButtonGroup>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(440px, 1fr))',
          gap: 14,
          alignItems: 'start',
        }}
      >
        <Section
          compact
          title={`Services (${serviceRows.length})`}
        >
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {serviceTrafficShare.length > 0 && (
              <div>
                <div
                  style={{
                    display: 'flex',
                    height: 12,
                    borderRadius: 3,
                    overflow: 'hidden',
                    gap: 1,
                  }}
                >
                  {serviceTrafficShare.map(seg => (
                    <div
                      key={seg.id}
                      title={`${seg.name}: ${seg.pct.toFixed(1)}%`}
                      style={{
                        width: `${Math.max(2, seg.pct)}%`,
                        background: seg.color,
                      }}
                    />
                  ))}
                </div>
                <div
                  style={{
                    display: 'flex',
                    gap: 10,
                    flexWrap: 'wrap',
                    marginTop: 5,
                    fontSize: 11,
                    color: 'var(--idp-fg-muted)',
                  }}
                >
                  {serviceTrafficShare.map(seg => (
                    <span
                      key={seg.id}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 2,
                          background: seg.color,
                          display: 'inline-block',
                        }}
                      />
                      {seg.name} {seg.pct.toFixed(0)}%
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {serviceRows.map((row, idx) => {
                const node = graph.nodes[row.nodeIdx];
                const directPct = Math.round(callerScale(row.directCallers));
                const transPct = Math.round(callerScale(row.transitiveCallers));
                const loadPct = Math.round(
                  trafficScale(trafficWeight(row.inboundRps, row.inboundTcpBps)),
                );
                const color = node.color;

                return (
                  <div
                    key={node.id}
                    style={{
                      padding: '7px 9px',
                      borderRadius: 4,
                      background: 'var(--idp-bg-subtle)',
                      border: '1px solid var(--idp-border)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        marginBottom: 4,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, color: 'var(--idp-fg-muted)', minWidth: 16 }}>
                          {idx + 1}
                        </span>
                        <Button
                          variant="minimal"
                          size="small"
                          intent="primary"
                          onClick={() => onSelectNode(node.id)}
                          style={{ padding: '0 2px', fontWeight: 600 }}
                        >
                          {node.name}
                        </Button>
                        <span
                          className="idp-mono"
                          style={{ fontSize: 11, color: 'var(--idp-fg-muted)' }}
                        >
                          {node.namespace}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 11, color: 'var(--idp-fg-secondary)' }}>
                          {formatTrafficRate(row.inboundRps, row.inboundTcpBps)}
                        </span>
                        {row.maxErrorPct >= 1 && (
                          <Tag minimal intent="danger">
                            {row.maxErrorPct.toFixed(1)}%
                          </Tag>
                        )}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr auto 84px',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <div
                        style={{
                          height: 7,
                          borderRadius: 3,
                          background: 'var(--idp-border)',
                          position: 'relative',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            bottom: 0,
                            width: `${Math.max(4, transPct)}%`,
                            background: color,
                            opacity: 0.3,
                          }}
                        />
                        <div
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            bottom: 0,
                            width: `${Math.max(4, directPct)}%`,
                            background: color,
                          }}
                        />
                      </div>
                      <span
                        style={{
                          fontSize: 11,
                          color: 'var(--idp-fg-muted)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <strong style={{ color: 'var(--idp-fg-primary)' }}>
                          {row.directCallers}
                        </strong>{' '}
                        / {row.transitiveCallers}
                      </span>
                      <div
                        style={{
                          height: 5,
                          borderRadius: 3,
                          background: 'var(--idp-border)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            width: `${Math.max(6, loadPct)}%`,
                            height: '100%',
                            background: Colors.TURQUOISE3,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              {serviceRows.length === 0 && (
                <div style={{ padding: 14, textAlign: 'center', color: 'var(--idp-fg-muted)' }}>
                  No matching services
                </div>
              )}
            </div>
          </div>
        </Section>

        <Section
          compact
          title={`External Systems (${externalRows.length})`}
        >
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {treemapTiles.length > 0 ? (
              <svg
                viewBox="0 0 540 210"
                width="100%"
                style={{ display: 'block', borderRadius: 4 }}
                role="img"
                aria-label="External systems treemap"
              >
                {treemapTiles.map((tile, idx) => {
                  const node = graph.nodes[tile.nodeIdx];
                  const isPassthrough = node.externalKind === 'passthrough';
                  const fill = isPassthrough
                    ? Colors.RED2
                    : EXTENDED_TILE_PALETTE[idx % EXTENDED_TILE_PALETTE.length];
                  const rx = tile.x;
                  const ry = tile.y;
                  const rw = tile.w;
                  const rh = tile.h;
                  const showDetails = rw >= 104 && rh >= 52;
                  const showTitle = rw >= 72 && rh >= 30;

                  return (
                    <g
                      key={node.id}
                      style={{ cursor: 'pointer' }}
                      role="button"
                      tabIndex={0}
                      aria-label={node.name}
                      onClick={() => onSelectNode(node.id)}
                      onKeyDown={ev => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault();
                          onSelectNode(node.id);
                        }
                      }}
                    >
                      <title>{`${node.name} · ${tile.row.directCallers} callers · ${formatTrafficRate(tile.row.inboundRps, tile.row.inboundTcpBps)}`}</title>
                      <rect
                        x={rx}
                        y={ry}
                        width={rw}
                        height={rh}
                        rx={4}
                        fill={fill}
                      />
                      {showTitle && (
                        <text
                          x={rx + 9}
                          y={ry + 21}
                          fontSize={12}
                          fontWeight={600}
                          fill={Colors.WHITE}
                        >
                          {node.name.length > Math.floor(rw / 7.5)
                            ? `${node.name.slice(0, Math.max(6, Math.floor(rw / 7.5) - 1))}…`
                            : node.name}
                        </text>
                      )}
                      {showDetails && (
                        <>
                          <text
                            x={rx + 9}
                            y={ry + 37}
                            fontSize={11}
                            fill="rgba(255,255,255,0.9)"
                          >
                            {tile.row.directCallers} · {tile.sharePct.toFixed(0)}%
                          </text>
                          <text
                            x={rx + 9}
                            y={ry + 52}
                            fontSize={10}
                            fill="rgba(255,255,255,0.8)"
                          >
                            {formatTrafficRate(
                              tile.row.inboundRps,
                              tile.row.inboundTcpBps,
                            )}
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}
              </svg>
            ) : (
              <div style={{ padding: 14, textAlign: 'center', color: 'var(--idp-fg-muted)' }}>
                No external traffic in window
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {externalRows.map(row => {
                const node = graph.nodes[row.nodeIdx];
                const isPassthrough = node.externalKind === 'passthrough';
                return (
                  <div
                    key={node.id}
                    style={{
                      padding: '7px 9px',
                      borderRadius: 4,
                      background: 'var(--idp-bg-subtle)',
                      border: '1px solid var(--idp-border)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        marginBottom: 4,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Button
                          variant="minimal"
                          size="small"
                          intent={isPassthrough ? 'danger' : 'warning'}
                          onClick={() => onSelectNode(node.id)}
                          style={{ padding: '0 2px', fontWeight: 600 }}
                        >
                          {node.name}
                        </Button>
                        {isPassthrough && (
                          <Tag minimal intent="danger">
                            Passthrough
                          </Tag>
                        )}
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--idp-fg-secondary)' }}>
                        {formatTrafficRate(row.inboundRps, row.inboundTcpBps)}
                      </span>
                    </div>

                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {row.callerNodeIndices.map(cIdx => {
                        const caller = graph.nodes[cIdx];
                        return (
                          <Button
                            key={caller.id}
                            size="small"
                            variant="outlined"
                            onClick={() => onSelectNode(caller.id)}
                            style={{ fontSize: 11, minHeight: 20, padding: '0 6px' }}
                          >
                            {caller.name}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Section>
      </div>
    </div>
  );
};
