import { ReactNode, useEffect, useRef, useState } from 'react';
import {
  AnchorButton,
  Button,
  Callout,
  Collapse,
  Pre,
  ProgressBar,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import {
  formatLoadingDiagnosticLog,
  LOADING_DEADLINE_MS,
  loadingDiagnosticsBus,
} from '@internal/shared-types';

export interface MicroFrontendContainerProps {
  title: string;
  src: string;
  badge?: string;
  leftContent?: ReactNode;
  toolbarContent?: ReactNode;
  onReset?: () => void;
  helpText?: ReactNode;
  minHeight?: number | string;
  frameless?: boolean;
  hideToolbar?: boolean;
  reloadKey?: number;
  fullscreen?: boolean;
  onFullscreenChange?: (fullscreen: boolean) => void;
  showHelp?: boolean;
  sandbox?: string;
}

export const MicroFrontendContainer = ({
  title,
  src,
  badge = 'Micro-Frontend',
  leftContent,
  toolbarContent,
  onReset,
  helpText,
  minHeight = 'calc(100vh - 86px)',
  frameless = false,
  hideToolbar = false,
  reloadKey = 0,
  fullscreen: controlledFullscreen,
  onFullscreenChange,
  showHelp: controlledShowHelp,
  sandbox,
}: MicroFrontendContainerProps) => {
  const [internalFrameKey, setInternalFrameKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [timeoutLog, setTimeoutLog] = useState<string | null>(null);
  const [internalFullscreen, setInternalFullscreen] = useState(false);
  const [internalShowHelp, setInternalShowHelp] = useState(false);
  const loadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isFullscreen = controlledFullscreen ?? internalFullscreen;
  const isHelpVisible = controlledShowHelp ?? internalShowHelp;
  const combinedFrameKey = `${reloadKey}-${internalFrameKey}`;

  const setFullscreen = (next: boolean) => {
    if (onFullscreenChange) {
      onFullscreenChange(next);
    } else {
      setInternalFullscreen(next);
    }
  };

  useEffect(() => {
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    setLoading(true);
    setTimeoutLog(null);

    if (loadTimerRef.current) {
      clearTimeout(loadTimerRef.current);
    }

    loadTimerRef.current = setTimeout(() => {
      loadTimerRef.current = null;
      const elapsedMs = Date.now() - startedAtMs;
      const entry = loadingDiagnosticsBus.emit({
        kind: 'timeout',
        label: `Embedded iframe · ${title}`,
        url: src,
        method: 'IFRAME',
        startedAt,
        elapsedMs,
        deadlineMs: LOADING_DEADLINE_MS,
        message: `Embedded view "${title}" did not finish loading within ${Math.round(LOADING_DEADLINE_MS / 1000)}s.`,
        details: {
          title,
          src,
          hint: 'Check that the backing service is running and permits framing (CSP frame-ancestors / X-Frame-Options).',
        },
      });
      setLoading(false);
      setTimeoutLog(formatLoadingDiagnosticLog(entry));
    }, LOADING_DEADLINE_MS);

    return () => {
      if (loadTimerRef.current) {
        clearTimeout(loadTimerRef.current);
        loadTimerRef.current = null;
      }
    };
  }, [src, combinedFrameKey, title]);

  useEffect(() => {
    if (!isFullscreen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (onFullscreenChange) {
          onFullscreenChange(false);
        } else {
          setInternalFullscreen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen, onFullscreenChange]);

  const shouldRenderToolbar = !hideToolbar || isFullscreen;

  return (
    <div
      data-testid="micro-frontend-container"
      style={{
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--idp-bg-surface)',
        border: frameless || isFullscreen ? 0 : '1px solid var(--idp-border)',
        borderRadius: frameless || isFullscreen ? 0 : 3,
        ...(isFullscreen
          ? {
              position: 'fixed',
              inset: 0,
              zIndex: 40,
              width: '100vw',
              height: '100vh',
            }
          : {}),
      }}
    >
      {shouldRenderToolbar && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            padding: '4px 10px',
            minHeight: 36,
            borderBottom: '1px solid var(--idp-border)',
            background: 'var(--idp-bg-subtle)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              minWidth: 0,
            }}
          >
            {leftContent && !isFullscreen ? (
              leftContent
            ) : (
              <>
                <strong style={{ fontSize: 12.5 }}>{title}</strong>
                {badge && <Tag minimal>{badge}</Tag>}
                <Tooltip content={src}>
                  <span
                    className="idp-mono"
                    data-testid="micro-frontend-url"
                    style={{
                      maxWidth: 340,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      color: 'var(--idp-fg-secondary)',
                      padding: '1px 6px',
                      borderRadius: 3,
                      background: 'var(--idp-bg-surface)',
                      border: '1px solid var(--idp-border)',
                    }}
                  >
                    {src}
                  </span>
                </Tooltip>
              </>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            {toolbarContent}
            {onReset && (
              <Tooltip content="Return to home view">
                <Button
                  variant="minimal"
                  size="small"
                  icon="home"
                  aria-label={`Reset ${title}`}
                  onClick={onReset}
                />
              </Tooltip>
            )}
            <Tooltip content="Reload embedded view">
              <Button
                variant="minimal"
                size="small"
                icon="refresh"
                aria-label={`Reload ${title}`}
                onClick={() => setInternalFrameKey(prev => prev + 1)}
              />
            </Tooltip>
            {helpText && (
              <Tooltip content="Embedding & sign-in info">
                <Button
                  variant="minimal"
                  size="small"
                  icon="info-sign"
                  intent={isHelpVisible ? 'primary' : 'none'}
                  aria-label={`Info for ${title}`}
                  onClick={() => setInternalShowHelp(prev => !prev)}
                />
              </Tooltip>
            )}
            <Tooltip
              content={
                isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand fullscreen'
              }
            >
              <Button
                variant="minimal"
                size="small"
                icon={isFullscreen ? 'minimize' : 'maximize'}
                aria-label={
                  isFullscreen
                    ? `Exit fullscreen ${title}`
                    : `Fullscreen ${title}`
                }
                onClick={() => setFullscreen(!isFullscreen)}
              />
            </Tooltip>
            <Tooltip content={`Open in new tab (${src})`}>
              <AnchorButton
                variant="minimal"
                size="small"
                icon="share"
                aria-label={`Open ${title} in new tab`}
                href={src}
                target="_blank"
                rel="noopener noreferrer"
              />
            </Tooltip>
          </div>
        </div>
      )}

      {helpText && (
        <Collapse isOpen={isHelpVisible}>
          <div
            style={{
              padding: '8px 12px',
              borderBottom: '1px solid var(--idp-border)',
              background: 'var(--idp-bg-surface)',
              fontSize: 12,
            }}
          >
            {helpText}
          </div>
        </Collapse>
      )}

      <div
        style={{
          position: 'relative',
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          ...(isFullscreen ? {} : { height: minHeight, minHeight }),
        }}
      >
        {loading && (
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 2 }}>
            <ProgressBar intent="primary" />
          </div>
        )}
        {timeoutLog && (
          <div style={{ padding: 12, background: 'var(--idp-bg-surface)', borderBottom: '1px solid var(--idp-border)' }}>
            <Callout
              intent="danger"
              icon="error"
              title={`${title} exceeded ${Math.round(LOADING_DEADLINE_MS / 1000)}s loading deadline`}
            >
              <Pre
                style={{
                  margin: '8px 0',
                  maxHeight: 180,
                  overflow: 'auto',
                  fontSize: 11.5,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {timeoutLog}
              </Pre>
              <div style={{ display: 'flex', gap: 6 }}>
                <Button
                  size="small"
                  variant="outlined"
                  icon="refresh"
                  onClick={() => setInternalFrameKey(prev => prev + 1)}
                >
                  Reload
                </Button>
                <AnchorButton
                  size="small"
                  variant="outlined"
                  icon="share"
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in New Tab
                </AnchorButton>
              </div>
            </Callout>
          </div>
        )}
        <iframe
          key={combinedFrameKey}
          title={title}
          src={src}
          style={{
            width: '100%',
            flex: 1,
            border: 0,
            display: 'block',
            background: 'var(--idp-bg-surface)',
          }}
          allow="clipboard-read; clipboard-write; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox={sandbox}
          onLoad={() => {
            if (loadTimerRef.current) {
              clearTimeout(loadTimerRef.current);
              loadTimerRef.current = null;
            }
            setLoading(false);
            setTimeoutLog(null);
          }}
        />
      </div>
    </div>
  );
};
