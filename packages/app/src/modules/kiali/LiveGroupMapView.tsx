import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, ButtonGroup, Colors, Tag } from '@blueprintjs/core';
import { select } from 'd3-selection';
import { zoom as d3Zoom, zoomIdentity, ZoomTransform } from 'd3-zoom';
import {
  computeSankeyLayout,
  DEFAULT_MESH_LAYER_MAPPING,
  FlowWeightMode,
  formatTrafficRate,
  LiveDependencyGraph,
  LiveGroupMode,
  MeshLayerMappingConfig,
} from './liveGraphModel';

interface LiveGroupMapViewProps {
  graph: LiveDependencyGraph;
  groupMode: LiveGroupMode;
  layerMapping?: MeshLayerMappingConfig;
  onGroupModeChange: (mode: LiveGroupMode) => void;
  onSelectNode: (nodeId: string) => void;
}

type FlowSelection =
  | { type: 'group'; idx: number }
  | { type: 'flow'; idx: number }
  | null;

export const LiveGroupMapView = ({
  graph,
  groupMode,
  layerMapping = DEFAULT_MESH_LAYER_MAPPING,
  onGroupModeChange,
  onSelectNode,
}: LiveGroupMapViewProps) => {
  const [weightMode, setWeightMode] = useState<FlowWeightMode>('rps');
  const [selection, setSelection] = useState<FlowSelection>(null);
  const [hoveredGroup, setHoveredGroup] = useState<number | null>(null);
  const [hoveredFlow, setHoveredFlow] = useState<number | null>(null);
  const [transform, setTransform] = useState<ZoomTransform>(zoomIdentity);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<ReturnType<
    typeof d3Zoom<SVGSVGElement, unknown>
  > | null>(null);

  const sankey = useMemo(
    () => computeSankeyLayout(graph, weightMode, 920, 480, layerMapping),
    [graph, weightMode, layerMapping],
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const behavior = d3Zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.6, 3])
      .on('zoom', event => setTransform(event.transform));
    zoomBehaviorRef.current = behavior;
    const sel = select(svg);
    sel.call(behavior);
    return () => {
      sel.on('.zoom', null);
    };
  }, [sankey.nodes.length]);

  const resetZoom = () => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    select(svgRef.current).call(
      zoomBehaviorRef.current.transform,
      zoomIdentity,
    );
  };

  const activeSelection = useMemo<FlowSelection>(() => {
    if (!selection) return null;
    if (selection.type === 'group' && selection.idx < graph.groups.length) {
      return selection;
    }
    if (selection.type === 'flow' && selection.idx < graph.groupFlows.length) {
      return selection;
    }
    return null;
  }, [selection, graph.groups.length, graph.groupFlows.length]);

  const selectedGroup =
    activeSelection?.type === 'group' ? graph.groups[activeSelection.idx] : null;
  const selectedFlow =
    activeSelection?.type === 'flow'
      ? graph.groupFlows[activeSelection.idx]
      : null;

  const selectedGroupNodes = useMemo(() => {
    if (!activeSelection || activeSelection.type !== 'group') return [];
    const gi = activeSelection.idx;
    return graph.nodes
      .map((node, idx) => ({ node, idx }))
      .filter(item => item.node.groupIndex === gi)
      .sort((a, b) => a.node.name.localeCompare(b.node.name));
  }, [activeSelection, graph.nodes]);

  const topFlows = useMemo(() => graph.groupFlows.slice(0, 10), [graph.groupFlows]);

  const isRibbonHighlighted = (
    flowIdx: number,
    srcGroup: number,
    dstGroup: number,
  ): boolean => {
    if (hoveredFlow !== null) return hoveredFlow === flowIdx;
    if (hoveredGroup !== null) {
      return srcGroup === hoveredGroup || dstGroup === hoveredGroup;
    }
    if (activeSelection?.type === 'flow') {
      return activeSelection.idx === flowIdx;
    }
    if (activeSelection?.type === 'group') {
      return (
        srcGroup === activeSelection.idx || dstGroup === activeSelection.idx
      );
    }
    return true;
  };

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
        <div style={{ color: 'var(--idp-fg-muted)', fontSize: 12 }}>
          {graph.counts.services} services · {graph.counts.groups} groups ·{' '}
          {graph.counts.edges} edges · {formatTrafficRate(graph.counts.totalRps, 0)}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ButtonGroup>
            <Button
              size="small"
              active={groupMode === 'namespace'}
              intent={groupMode === 'namespace' ? 'primary' : 'none'}
              onClick={() => {
                setSelection(null);
                onGroupModeChange('namespace');
              }}
            >
              Namespaces
            </Button>
            <Button
              size="small"
              active={groupMode === 'layer'}
              intent={groupMode === 'layer' ? 'primary' : 'none'}
              onClick={() => {
                setSelection(null);
                onGroupModeChange('layer');
              }}
            >
              Layers
            </Button>
          </ButtonGroup>

          <ButtonGroup>
            <Button
              size="small"
              active={weightMode === 'rps'}
              intent={weightMode === 'rps' ? 'primary' : 'none'}
              onClick={() => setWeightMode('rps')}
            >
              Traffic
            </Button>
            <Button
              size="small"
              active={weightMode === 'pairs'}
              intent={weightMode === 'pairs' ? 'primary' : 'none'}
              onClick={() => setWeightMode('pairs')}
            >
              Pairs
            </Button>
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
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div
          style={{
            flex: '1 1 600px',
            minWidth: 0,
            background: 'var(--idp-bg-surface)',
            border: '1px solid var(--idp-border)',
            borderRadius: 4,
            padding: 12,
            overflow: 'auto',
          }}
        >
          {sankey.nodes.length === 0 ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--idp-fg-muted)' }}>
              No traffic in window
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`0 0 ${sankey.width} ${sankey.height}`}
              width="100%"
              style={{ display: 'block', maxHeight: '68vh', cursor: 'grab' }}
              role="img"
              aria-label="Service mesh Sankey flow"
            >
              <defs>
                {sankey.ribbons.map(ribbon => (
                  <linearGradient
                    key={`grad-${ribbon.flowIdx}`}
                    id={`sankey-grad-${ribbon.flowIdx}`}
                    gradientUnits="userSpaceOnUse"
                    x1={sankey.nodes[ribbon.sourceGroup]?.x ?? 0}
                    x2={sankey.nodes[ribbon.targetGroup]?.x ?? sankey.width}
                  >
                    <stop offset="0%" stopColor={ribbon.sourceColor} />
                    <stop offset="100%" stopColor={ribbon.targetColor} />
                  </linearGradient>
                ))}
              </defs>

              <g transform={transform.toString()}>
                {sankey.columnLabels.map(col => (
                  <text
                    key={col.col}
                    x={col.x}
                    y={16}
                    fontSize={11}
                    fontWeight={600}
                    fill="var(--idp-fg-muted)"
                  >
                    {col.label}
                  </text>
                ))}

                <g>
                  {sankey.ribbons.map(ribbon => {
                    const flow = graph.groupFlows[ribbon.flowIdx];
                    const highlighted = isRibbonHighlighted(
                      ribbon.flowIdx,
                      ribbon.sourceGroup,
                      ribbon.targetGroup,
                    );
                    const isSel =
                      activeSelection?.type === 'flow' &&
                      activeSelection.idx === ribbon.flowIdx;
                    const srcLabel = graph.groups[ribbon.sourceGroup].shortLabel;
                    const dstLabel = graph.groups[ribbon.targetGroup].shortLabel;
                    const tip = `${srcLabel} → ${dstLabel} · ${flow.pairCount} pairs · ${formatTrafficRate(flow.totalRps, flow.totalTcpBps)}`;

                    let ribbonOpacity = 0.36;
                    if (isSel || hoveredFlow === ribbon.flowIdx) {
                      ribbonOpacity = 0.78;
                    } else if (!highlighted) {
                      ribbonOpacity = 0.08;
                    } else if (hoveredGroup !== null || activeSelection !== null) {
                      ribbonOpacity = 0.6;
                    }

                    const stroke =
                      ribbon.errorPct >= 1
                        ? Colors.RED3
                        : `url(#sankey-grad-${ribbon.flowIdx})`;

                    return (
                      <path
                        key={ribbon.flowIdx}
                        d={ribbon.path}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={ribbon.strokeWidth}
                        strokeDasharray={ribbon.isBackEdge ? '5 3' : undefined}
                        opacity={ribbonOpacity}
                        style={{ cursor: 'pointer', transition: 'opacity 100ms ease' }}
                        role="button"
                        tabIndex={0}
                        aria-label={tip}
                        onMouseEnter={() => setHoveredFlow(ribbon.flowIdx)}
                        onMouseLeave={() => setHoveredFlow(null)}
                        onClick={() =>
                          setSelection({ type: 'flow', idx: ribbon.flowIdx })
                        }
                        onKeyDown={ev => {
                          if (ev.key === 'Enter' || ev.key === ' ') {
                            ev.preventDefault();
                            setSelection({ type: 'flow', idx: ribbon.flowIdx });
                          }
                        }}
                      >
                        <title>{tip}</title>
                      </path>
                    );
                  })}
                </g>

                <g>
                  {sankey.nodes.map(rect => {
                    const g = graph.groups[rect.groupIdx];
                    const isSel =
                      activeSelection?.type === 'group' &&
                      activeSelection.idx === rect.groupIdx;
                    const labelX = rect.x + rect.w + 8;
                    const labelY = rect.y + rect.h / 2;

                    return (
                      <g
                        key={g.id}
                        style={{ cursor: 'pointer' }}
                        role="button"
                        tabIndex={0}
                        aria-label={`${g.label} (${g.services})`}
                        onMouseEnter={() => setHoveredGroup(rect.groupIdx)}
                        onMouseLeave={() => setHoveredGroup(null)}
                        onClick={() =>
                          setSelection({ type: 'group', idx: rect.groupIdx })
                        }
                        onKeyDown={ev => {
                          if (ev.key === 'Enter' || ev.key === ' ') {
                            ev.preventDefault();
                            setSelection({ type: 'group', idx: rect.groupIdx });
                          }
                        }}
                      >
                        <title>{`${g.label} (${g.services})`}</title>
                        <rect
                          x={rect.x}
                          y={rect.y}
                          width={rect.w}
                          height={rect.h}
                          rx={3}
                          fill={rect.color}
                          stroke={isSel ? 'var(--idp-fg-primary)' : 'none'}
                          strokeWidth={isSel ? 2 : 0}
                        />
                        <text
                          x={labelX}
                          y={labelY - 2}
                          fontSize={12}
                          fontWeight={isSel ? 700 : 600}
                          fill="var(--idp-fg-primary)"
                          stroke="var(--idp-bg-surface)"
                          strokeWidth={3}
                          paintOrder="stroke"
                        >
                          {g.shortLabel}
                        </text>
                        <text
                          x={labelX}
                          y={labelY + 11}
                          fontSize={10}
                          fill="var(--idp-fg-muted)"
                          stroke="var(--idp-bg-surface)"
                          strokeWidth={2.5}
                          paintOrder="stroke"
                        >
                          {g.services}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </g>
            </svg>
          )}
        </div>

        <div
          style={{
            width: 320,
            flex: '0 0 320px',
            background: 'var(--idp-bg-surface)',
            border: '1px solid var(--idp-border)',
            borderRadius: 4,
            padding: 12,
            maxHeight: '68vh',
            overflow: 'auto',
          }}
        >
          {selectedGroup && (
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 8,
                }}
              >
                <strong style={{ fontSize: 13 }}>
                  {selectedGroup.label} ({selectedGroup.services})
                </strong>
                <Button
                  size="small"
                  variant="minimal"
                  icon="cross"
                  onClick={() => setSelection(null)}
                />
              </div>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {selectedGroupNodes.map(({ node }) => (
                  <li
                    key={node.id}
                    style={{
                      padding: '4px 0',
                      borderBottom: '1px solid var(--idp-border)',
                    }}
                  >
                    <Button
                      variant="minimal"
                      size="small"
                      intent={node.type === 'ext' ? 'warning' : 'primary'}
                      onClick={() => onSelectNode(node.id)}
                      style={{ paddingLeft: 2, fontWeight: 600 }}
                    >
                      {node.name}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {selectedFlow && (
            <div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: 6,
                }}
              >
                <strong style={{ fontSize: 13 }}>
                  {graph.groups[selectedFlow.a].shortLabel} →{' '}
                  {graph.groups[selectedFlow.b].shortLabel}
                </strong>
                <Button
                  size="small"
                  variant="minimal"
                  icon="cross"
                  onClick={() => setSelection(null)}
                />
              </div>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                <Tag minimal>{selectedFlow.pairCount} pairs</Tag>
                <Tag minimal>
                  {formatTrafficRate(
                    selectedFlow.totalRps,
                    selectedFlow.totalTcpBps,
                  )}
                </Tag>
                {selectedFlow.maxErrorPct > 0 && (
                  <Tag
                    minimal
                    intent={selectedFlow.maxErrorPct >= 1 ? 'danger' : 'warning'}
                  >
                    {selectedFlow.maxErrorPct.toFixed(1)}% err
                  </Tag>
                )}
              </div>

              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {selectedFlow.edgeIndices.map(ei => {
                  const e = graph.edges[ei];
                  const src = graph.nodes[e.a];
                  const dst = graph.nodes[e.b];
                  return (
                    <li
                      key={ei}
                      style={{
                        padding: '6px 0',
                        borderBottom: '1px solid var(--idp-border)',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 3 }}>
                        <Button
                          variant="minimal"
                          size="small"
                          intent="primary"
                          onClick={() => onSelectNode(src.id)}
                          style={{ padding: '0 2px', minHeight: 20, fontWeight: 600 }}
                        >
                          {src.name}
                        </Button>
                        <span style={{ color: 'var(--idp-fg-muted)' }}>→</span>
                        <Button
                          variant="minimal"
                          size="small"
                          intent={dst.type === 'ext' ? 'warning' : 'primary'}
                          onClick={() => onSelectNode(dst.id)}
                          style={{ padding: '0 2px', minHeight: 20, fontWeight: 600 }}
                        >
                          {dst.name}
                        </Button>
                      </div>
                      <div
                        style={{
                          marginTop: 2,
                          display: 'flex',
                          gap: 8,
                          fontSize: 11,
                          color: 'var(--idp-fg-muted)',
                        }}
                      >
                        <span>{formatTrafficRate(e.rps, e.tcpBps)}</span>
                        {e.responseTimeMs !== undefined && (
                          <span>{e.responseTimeMs.toFixed(0)} ms</span>
                        )}
                        {e.errorPct > 0 && (
                          <span
                            style={{
                              color: e.errorPct >= 1 ? Colors.RED3 : Colors.ORANGE3,
                              fontWeight: 600,
                            }}
                          >
                            {e.errorPct.toFixed(1)}%
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {!activeSelection && (
            <div>
              <strong style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>
                Top Flows
              </strong>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {topFlows.map((flow, idx) => (
                  <li
                    key={`${flow.a}-${flow.b}`}
                    style={{
                      padding: '5px 0',
                      borderBottom: '1px solid var(--idp-border)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Button
                      variant="minimal"
                      size="small"
                      onClick={() => setSelection({ type: 'flow', idx })}
                      style={{ paddingLeft: 2, textAlign: 'left', fontSize: 12 }}
                    >
                      {graph.groups[flow.a].shortLabel} →{' '}
                      {graph.groups[flow.b].shortLabel}
                    </Button>
                    <span
                      style={{
                        fontSize: 11,
                        color: 'var(--idp-fg-muted)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {formatTrafficRate(flow.totalRps, flow.totalTcpBps)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
