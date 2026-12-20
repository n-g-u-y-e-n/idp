import { ReactNode, useEffect, useState } from 'react';
import {
  Box,
  Chip,
  Collapse,
  IconButton,
  LinearProgress,
  Paper,
  Tooltip,
  Typography,
} from '@material-ui/core';
import { makeStyles } from '@material-ui/core/styles';
import FullscreenIcon from '@material-ui/icons/Fullscreen';
import FullscreenExitIcon from '@material-ui/icons/FullscreenExit';
import HomeIcon from '@material-ui/icons/Home';
import InfoOutlinedIcon from '@material-ui/icons/InfoOutlined';
import LaunchIcon from '@material-ui/icons/Launch';
import RefreshIcon from '@material-ui/icons/Refresh';

export interface MicroFrontendContainerProps {
  /** Human-readable name of the embedded micro-frontend (used for toolbar & iframe title). */
  title: string;
  /** Target URL loaded inside the embedded viewport. */
  src: string;
  /** Optional subtle label badge shown next to the title (e.g. "Micro-Frontend"). */
  badge?: string;
  /** Optional custom left-side toolbar content (e.g. tabs) that replaces the default title/URL pills. */
  leftContent?: ReactNode;
  /** Optional host-to-micro-frontend controls rendered on the right side of the toolbar. */
  toolbarContent?: ReactNode;
  /** Optional callback for resetting the embedded app back to its root URL. */
  onReset?: () => void;
  /** Optional collapsible note for framing / auth instructions. */
  helpText?: ReactNode;
  /** Minimum/target height of the embedded viewport when not in fullscreen mode. */
  minHeight?: number | string;
  /** Removes outer border and rounded corners for edge-to-edge full-bleed portal embedding. */
  frameless?: boolean;
  /** Hides the built-in toolbar (still displays a slim bar when fullscreen is active). */
  hideToolbar?: boolean;
  /** Optional external reload counter to trigger an iframe reload when hideToolbar is true. */
  reloadKey?: number;
  /** Optional controlled fullscreen state. */
  fullscreen?: boolean;
  /** Optional controlled fullscreen change handler. */
  onFullscreenChange?: (fullscreen: boolean) => void;
  /** Optional controlled help panel visibility. */
  showHelp?: boolean;
  /** Optional iframe sandbox attribute if strict sandboxing is desired for untrusted origins. */
  sandbox?: string;
}

const useStyles = makeStyles(theme => ({
  root: {
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.background.paper,
  },
  framelessRoot: {
    border: 0,
    borderRadius: 0,
  },
  fullscreenRoot: {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: theme.zIndex.modal + 10,
    border: 0,
    borderRadius: 0,
    height: '100vh',
    width: '100vw',
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing(1),
    padding: theme.spacing(0.5, 1.5),
    minHeight: 44,
    borderBottom: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.default,
  },
  titleGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(1),
    minWidth: 0,
  },
  urlPill: {
    maxWidth: 340,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: 'monospace',
    fontSize: '0.75rem',
    color: theme.palette.text.secondary,
    padding: theme.spacing(0.25, 0.75),
    borderRadius: theme.shape.borderRadius,
    backgroundColor: theme.palette.action.hover,
  },
  controlsGroup: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing(0.5),
  },
  helpPanel: {
    padding: theme.spacing(1, 1.5),
    borderBottom: `1px solid ${theme.palette.divider}`,
    backgroundColor: theme.palette.background.paper,
  },
  viewport: {
    position: 'relative',
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    backgroundColor: theme.palette.background.default,
  },
  progressBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  iframe: {
    width: '100%',
    flex: 1,
    border: 0,
    display: 'block',
    backgroundColor: '#ffffff',
  },
}));

export const MicroFrontendContainer = ({
  title,
  src,
  badge = 'Micro-Frontend',
  leftContent,
  toolbarContent,
  onReset,
  helpText,
  minHeight = 'calc(100vh - 96px)',
  frameless = false,
  hideToolbar = false,
  reloadKey = 0,
  fullscreen: controlledFullscreen,
  onFullscreenChange,
  showHelp: controlledShowHelp,
  sandbox,
}: MicroFrontendContainerProps) => {
  const classes = useStyles();
  const [internalFrameKey, setInternalFrameKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [internalFullscreen, setInternalFullscreen] = useState(false);
  const [internalShowHelp, setInternalShowHelp] = useState(false);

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
    setLoading(true);
  }, [src, combinedFrameKey]);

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

  const handleReload = () => {
    setInternalFrameKey(prev => prev + 1);
  };

  const shouldRenderToolbar = !hideToolbar || isFullscreen;

  return (
    <Paper
      variant={frameless ? 'elevation' : 'outlined'}
      elevation={0}
      className={`${classes.root} ${frameless ? classes.framelessRoot : ''} ${
        isFullscreen ? classes.fullscreenRoot : ''
      }`}
      data-testid="micro-frontend-container"
    >
      {shouldRenderToolbar && (
        <Box className={classes.toolbar}>
          <Box className={classes.titleGroup}>
            {leftContent && !isFullscreen ? (
              leftContent
            ) : (
              <>
                <Typography variant="subtitle2" component="span">
                  <strong>{title}</strong>
                </Typography>
                {badge && (
                  <Chip size="small" variant="outlined" label={badge} />
                )}
                <Tooltip title={src}>
                  <span
                    className={classes.urlPill}
                    data-testid="micro-frontend-url"
                  >
                    {src}
                  </span>
                </Tooltip>
              </>
            )}
          </Box>

          <Box className={classes.controlsGroup}>
            {toolbarContent}
            {onReset && (
              <Tooltip title="Return to home view">
                <IconButton
                  size="small"
                  aria-label={`Reset ${title}`}
                  onClick={onReset}
                >
                  <HomeIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip title="Reload embedded view">
              <IconButton
                size="small"
                aria-label={`Reload ${title}`}
                onClick={handleReload}
              >
                <RefreshIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            {helpText && (
              <Tooltip title="Embedding & sign-in info">
                <IconButton
                  size="small"
                  aria-label={`Info for ${title}`}
                  color={isHelpVisible ? 'primary' : 'default'}
                  onClick={() => setInternalShowHelp(prev => !prev)}
                >
                  <InfoOutlinedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip
              title={
                isFullscreen ? 'Exit fullscreen (Esc)' : 'Expand fullscreen'
              }
            >
              <IconButton
                size="small"
                aria-label={
                  isFullscreen
                    ? `Exit fullscreen ${title}`
                    : `Fullscreen ${title}`
                }
                onClick={() => setFullscreen(!isFullscreen)}
              >
                {isFullscreen ? (
                  <FullscreenExitIcon fontSize="small" />
                ) : (
                  <FullscreenIcon fontSize="small" />
                )}
              </IconButton>
            </Tooltip>
            <Tooltip title={`Open in new tab (${src})`}>
              <IconButton
                size="small"
                aria-label={`Open ${title} in new tab`}
                component="a"
                href={src}
                target="_blank"
                rel="noopener noreferrer"
              >
                <LaunchIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>
      )}

      {helpText && (
        <Collapse in={isHelpVisible}>
          <Box className={classes.helpPanel}>{helpText}</Box>
        </Collapse>
      )}

      <Box
        className={classes.viewport}
        style={isFullscreen ? undefined : { height: minHeight, minHeight }}
      >
        {loading && <LinearProgress className={classes.progressBar} />}
        <iframe
          key={combinedFrameKey}
          title={title}
          src={src}
          className={classes.iframe}
          allow="clipboard-read; clipboard-write; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox={sandbox}
          onLoad={() => setLoading(false)}
        />
      </Box>
    </Paper>
  );
};
