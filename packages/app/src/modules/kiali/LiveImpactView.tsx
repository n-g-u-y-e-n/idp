import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  ButtonGroup,
  Colors,
  InputGroup,
  Tag,
} from '@blueprintjs/core';
import { select } from 'd3-selection';
import { zoom as d3Zoom, zoomIdentity, ZoomTransform } from 'd3-zoom';
import {
  computeImpact,
  computeWeightedImpactFlow,
  formatTrafficRate,
  LiveDependencyGraph,
  LiveGraphIndex,
  searchLiveNodes,
} from './liveGraphModel';

interface LiveImpactViewProps {
  graph: LiveDependencyGraph;
  index: LiveGraphIndex;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onInspectInKiali?: (namespace: string, workload: string) => void;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function nodeAccentColor(node: LiveDependencyGraph['nodes'][number]): string {
  return node.color || (node.type === 'ext' ? Colors.GOLD3 : Colors.CERULEAN3);
}

function edgeStrokeColor(
  isSelected: boolean,
  isHighlighted: boolean,
  errorPct: number,
): string {
  if (isSelected) return Colors.VERMILION3;
  if (errorPct >= 1) return Colors.RED3;
  if (isHighlighted) return Colors.CERULEAN4;
  return Colors.GRAY3;
}

export const LiveImpactView = ({
  graph,
  index,
  selectedNodeId,
  onSelectNode,
  onInspectInKiali,
}: LiveImpactViewProps) => {
  const [depth, setDepth] = useState<1 | 2 | 3>(2);
  const [selectedEdgeIdx, setSelectedEdgeIdx] = useState<number | null>(null);
  const [hoveredEdgeIdx, setHoveredEdgeIdx] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [trail, setTrail] = useState<string[]>([]);
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<ReturnType<
    typeof d3Zoom<SVGSVGElement, unknown>
  > | null>(null);

  const centerIdx = useMemo(() => {
    if (selectedNodeId && index.byId[selectedNodeId] !== undefined) {
      return index.byId[selectedNodeId];
    }
    if (graph.rankings.services.length > 0) {
      return graph.rankings.services[0].nodeIdx;
    }
    return graph.nodes.length > 0 ? 0 : -1;
  }, [selectedNodeId, index.byId, graph.rankings.services, graph.nodes.length]);

  const centerId = centerIdx >= 0 ? graph.nodes[centerIdx].id : null;

  useEffect(() => {
    setSelectedEdgeIdx(null);
    if (!centerId) return;
    setTrail(prev => {
      if (prev[prev.length - 1] === centerId) return prev;
      const existing = prev.indexOf(centerId);
      if (existing >= 0) return prev.slice(0, existing + 1);
      return [...prev.slice(-5), centerId];
    });
  }, [centerId]);

  const searchHits = useMemo(
    () => searchLiveNodes(graph, searchQuery, 16),
    [graph, searchQuery],
  );

  const flowData = useMemo(() => {
    if (centerIdx < 0) return null;
    const impact = computeImpact(index, centerIdx, depth);
    const layout = computeWeightedImpactFlow(index, centerIdx, depth);
    return { impact, layout };
  }, [centerIdx, depth, index]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const behavior = d3Zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.5, 3])
      .on('zoom', event => setTransform(event.transform));
    zoomBehaviorRef.current = behavior;
    const sel = select(svg);
    sel.call(behavior);
    sel.call(behavior.transform, zoomIdentity);
    return () => {
      sel.on('.zoom', null);
    };
  }, [centerIdx, depth]);

  const resetZoom = () => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    select(svgRef.current).call(
      zoomBehaviorRef.current.transform,
      zoomIdentity,
    );
  };

  if (centerIdx < 0 || !flowData) {
    return (
      <div style={{ padding: 32, textAlign: 'center', color: 'var(--idp-fg-muted)' }}>
        No traffic in window
      </div>
    );
  }

  const centerNode = graph.nodes[centerIdx];
  const { impact, layout } = flowData;
  const activeEdgeIdx = selectedEdgeIdx ?? hoveredEdgeIdx;
  const activeEdge = activeEdgeIdx !== null ? graph.edges[activeEdgeIdx] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', width: 260 }}>
            <InputGroup
              size="small"
              leftIcon="search"
              placeholder="Service or external host…"
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 160)}
            />
            {searchOpen && searchQuery.trim().length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  top: '100%',
                  marginTop: 4,
                  maxHeight: 240,
                  overflowY: 'auto',
                  background: 'var(--idp-bg-surface)',
                  border: '1px solid var(--idp-border-strong)',
                  borderRadius: 4,
                  boxShadow: '0 6px 16px rgba(0,0,0,0.2)',
                  zIndex: 20,
                }}
              >
                {searchHits.length === 0 ? (
                  <div style={{ padding: '6px 8px', fontSize: 12, color: 'var(--idp-fg-muted)' }}>
                    No match
                  </div>
                ) : (
                  searchHits.map(idx => {
                    const n = graph.nodes[idx];
                    return (
                      <button
                        key={n.id}
                        type="button"
                        onMouseDown={ev => {
                          ev.preventDefault();
                          onSelectNode(n.id);
                          setSearchQuery('');
                          setSearchOpen(false);
                        }}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          width: '100%',
                          padding: '6px 8px',
                          border: 0,
                          borderBottom: '1px solid var(--idp-border)',
                          background: 'transparent',
                          color: 'var(--idp-fg-primary)',
                          cursor: 'pointer',
                          fontSize: 12,
                        }}
                      >
                        <strong>{n.name}</strong>
                        <span style={{ color: 'var(--idp-fg-muted)', fontSize: 11 }}>
                          {n.type === 'ext' ? 'external' : n.namespace}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <strong>{centerNode.name}</strong>
            <Tag minimal intent={centerNode.type === 'ext' ? 'warning' : 'primary'}>
              {centerNode.type === 'ext' ? 'External' : centerNode.namespace}
            </Tag>
            <span style={{ color: 'var(--idp-fg-secondary)' }}>
              {impact.direct.length} direct
              {depth > 1 ? ` · ${impact.indirect.length} indirect` : ''}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ButtonGroup>
            {([1, 2, 3] as const).map(d => (
              <Button
                key={d}
                size="small"
                active={depth === d}
                intent={depth === d ? 'primary' : 'none'}
                onClick={() => setDepth(d)}
              >
                {d}h
              </Button>
            ))}
          </ButtonGroup>

          {transform.k !== 1 || transform.x !== 0 || transform.y !== 0 ? (
            <Button
              size="small"
              variant="outlined"
              icon="zoom-to-fit"
              onClick={resetZoom}
            >
              Reset
            </Button>
          ) : null}

          {centerNode.type === 'svc' && onInspectInKiali && (
            <Button
              size="small"
              variant="outlined"
              icon="share"
              onClick={() =>
                onInspectInKiali(
                  centerNode.namespace,
                  centerNode.workload || centerNode.app || centerNode.name,
                )
              }
            >
              Kiali
            </Button>
          )}
        </div>
      </div>

      {trail.length > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            flexWrap: 'wrap',
            fontSize: 12,
          }}
        >
          {trail.map((id, i) => {
            const idx = index.byId[id];
            if (idx === undefined) return null;
            const n = graph.nodes[idx];
            const isCurrent = i === trail.length - 1;
            return (
              <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {i > 0 && <span style={{ color: 'var(--idp-fg-muted)' }}>/</span>}
                {isCurrent ? (
                  <span>{n.name}</span>
                ) : (
                  <Button
                    variant="minimal"
                    size="small"
                    intent="primary"
                    onClick={() => onSelectNode(id)}
                    style={{ padding: '0 3px', minHeight: 20 }}
                  >
                    {n.name}
                  </Button>
                )}
              </span>
            );
          })}
        </div>
      )}

      <div
        style={{
          background: 'var(--idp-bg-surface)',
          border: '1px solid var(--idp-border)',
          borderRadius: 4,
          padding: 12,
          overflow: 'auto',
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width="100%"
          style={{
            display: 'block',
            minWidth: Math.min(layout.width, 720),
            maxHeight: '64vh',
            cursor: 'grab',
          }}
          role="img"
          aria-label={`Dependency flow for ${centerNode.name}`}
        >
          <g transform={transform.toString()}>
            {layout.columns.map(col => (
              <text
                key={`${col.side}-${col.hop}`}
                x={col.x}
                y={20}
                textAnchor="middle"
                fontSize={11}
                fontWeight={600}
                fill="var(--idp-fg-muted)"
              >
                {col.title}
              </text>
            ))}

            <g>
              {layout.links.map(link => {
                const isSel = selectedEdgeIdx === link.edgeIdx;
                const isHov = hoveredEdgeIdx === link.edgeIdx;
                const dimmed =
                  activeEdgeIdx !== null && activeEdgeIdx !== link.edgeIdx;
                const stroke = edgeStrokeColor(isSel, isHov, link.errorPct);
                const tip = `${graph.nodes[link.sourceIdx].name} → ${graph.nodes[link.targetIdx].name} · ${formatTrafficRate(link.rps, link.tcpBps)}`;

                return (
                  <g key={link.edgeIdx}>
                    <path
                      d={link.path}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isSel || isHov ? link.strokeWidth + 1.5 : link.strokeWidth}
                      strokeLinecap="round"
                      opacity={dimmed ? 0.16 : 0.65}
                      style={{ transition: 'opacity 100ms ease' }}
                    />
                    <path
                      d={link.path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={16}
                      style={{ cursor: 'pointer' }}
                      role="button"
                      tabIndex={0}
                      aria-label={tip}
                      onMouseEnter={() => setHoveredEdgeIdx(link.edgeIdx)}
                      onMouseLeave={() => setHoveredEdgeIdx(null)}
                      onClick={() =>
                        setSelectedEdgeIdx(prev =>
                          prev === link.edgeIdx ? null : link.edgeIdx,
                        )
                      }
                      onKeyDown={ev => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault();
                          setSelectedEdgeIdx(prev =>
                            prev === link.edgeIdx ? null : link.edgeIdx,
                          );
                        }
                      }}
                    >
                      <title>{tip}</title>
                    </path>
                  </g>
                );
              })}
            </g>

            <g>
              {layout.nodes.map(box => {
                const node = graph.nodes[box.nodeIdx];
                const isCenter = box.side === 0;
                const accent = nodeAccentColor(node);

                return (
                  <g
                    key={`${box.side}-${box.hop}-${node.id}`}
                    style={{ cursor: isCenter ? 'default' : 'pointer' }}
                    role={isCenter ? undefined : 'button'}
                    tabIndex={isCenter ? undefined : 0}
                    aria-label={node.name}
                    onClick={isCenter ? undefined : () => onSelectNode(node.id)}
                    onKeyDown={
                      isCenter
                        ? undefined
                        : ev => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              onSelectNode(node.id);
                            }
                          }
                    }
                  >
                    <title>{`${node.name} (${node.namespace})`}</title>
                    <rect
                      x={box.x}
                      y={box.y}
                      width={box.w}
                      height={box.h}
                      rx={node.type === 'ext' ? 20 : 4}
                      fill="var(--idp-bg-subtle)"
                      stroke={isCenter ? accent : 'var(--idp-border-strong)'}
                      strokeWidth={isCenter ? 2 : 1}
                    />
                    {node.type === 'svc' && (
                      <rect
                        x={box.x}
                        y={box.y}
                        width={4}
                        height={box.h}
                        rx={2}
                        fill={accent}
                      />
                    )}
                    <text
                      x={box.x + box.w / 2 + (node.type === 'svc' ? 2 : 0)}
                      y={box.y + 19}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={isCenter ? 700 : 600}
                      fill="var(--idp-fg-primary)"
                    >
                      {truncate(node.name, 26)}
                    </text>
                    <text
                      x={box.x + box.w / 2 + (node.type === 'svc' ? 2 : 0)}
                      y={box.y + 34}
                      textAnchor="middle"
                      fontSize={10}
                      fill="var(--idp-fg-muted)"
                    >
                      {truncate(
                        node.type === 'ext' ? 'ServiceEntry' : node.namespace,
                        30,
                      )}
                    </text>
                  </g>
                );
              })}
            </g>
          </g>
        </svg>

        {activeEdge && (
          <div
            style={{
              marginTop: 8,
              padding: '6px 10px',
              borderRadius: 4,
              background: 'var(--idp-bg-subtle)',
              border: '1px solid var(--idp-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              fontSize: 12,
            }}
          >
            <div>
              <strong>{graph.nodes[activeEdge.a].name}</strong> →{' '}
              <strong>{graph.nodes[activeEdge.b].name}</strong>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Tag minimal>{activeEdge.protocols.join('/').toUpperCase()}</Tag>
              <Tag minimal>
                {formatTrafficRate(activeEdge.rps, activeEdge.tcpBps)}
              </Tag>
              {activeEdge.responseTimeMs !== undefined && (
                <Tag minimal>{activeEdge.responseTimeMs.toFixed(0)} ms</Tag>
              )}
              <Tag
                minimal
                intent={activeEdge.errorPct >= 1 ? 'danger' : 'success'}
              >
                {activeEdge.errorPct.toFixed(1)}% err
              </Tag>
              {activeEdge.mtlsPct !== undefined && (
                <Tag
                  minimal
                  intent={activeEdge.mtlsPct > 0 ? 'success' : 'none'}
                >
                  {activeEdge.mtlsPct > 0
                    ? `mTLS ${activeEdge.mtlsPct.toFixed(0)}%`
                    : 'No mTLS'}
                </Tag>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
