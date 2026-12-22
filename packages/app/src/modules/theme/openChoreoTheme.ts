import {
  createUnifiedTheme,
  PageTheme,
  palettes,
  UnifiedTheme,
} from '@backstage/theme';

const OPENCHOREO_FONT_FAMILY =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const FLAT_HEADER_LIGHT: PageTheme = {
  colors: ['#5B6ABF', '#5B6ABF'],
  shape: 'none',
  backgroundImage: 'none',
  fontColor: '#FFFFFF',
};

const FLAT_HEADER_DARK: PageTheme = {
  colors: ['#312E81', '#312E81'],
  shape: 'none',
  backgroundImage: 'none',
  fontColor: '#F9FAFB',
};

function buildAllPageThemes(header: PageTheme): Record<string, PageTheme> {
  return {
    home: header,
    service: header,
    website: header,
    library: header,
    documentation: header,
    tool: header,
    other: header,
    app: header,
    apis: header,
  };
}

export const openChoreoLightTheme: UnifiedTheme = createUnifiedTheme({
  palette: {
    ...palettes.light,
    primary: {
      main: '#4F46E5',
      light: '#6366F1',
      dark: '#4338CA',
    },
    secondary: {
      main: '#5B6ABF',
    },
    background: {
      default: '#F5F6FA',
      paper: '#FFFFFF',
    },
    text: {
      primary: '#111827',
      secondary: '#6B7280',
    },
    border: '#E5E7EB',
    textContrast: '#111827',
    textSubtle: '#6B7280',
    textVerySubtle: '#9CA3AF',
    link: '#4F46E5',
    linkHover: '#3730A3',
    status: {
      ok: '#10B981',
      warning: '#F59E0B',
      error: '#EF4444',
      running: '#4F46E5',
      pending: '#8B5CF6',
      aborted: '#6B7280',
    },
    navigation: {
      background: '#FFFFFF',
      indicator: '#4F46E5',
      color: '#4B5563',
      selectedColor: '#4F46E5',
      navItem: {
        hoverBackground: '#F3F4F6',
      },
      submenu: {
        background: '#F9FAFB',
      },
    },
    pinSidebarButton: {
      icon: '#4B5563',
      background: '#F3F4F6',
    },
    tabbar: {
      indicator: '#4F46E5',
    },
  },
  fontFamily: OPENCHOREO_FONT_FAMILY,
  defaultPageTheme: 'home',
  pageTheme: buildAllPageThemes(FLAT_HEADER_LIGHT),
  components: {
    BackstageHeader: {
      styleOverrides: {
        header: {
          backgroundImage: 'none',
          backgroundColor: '#5B6ABF',
          boxShadow: 'none',
          minHeight: 64,
          padding: '14px 32px',
          borderBottom: '1px solid rgba(255, 255, 255, 0.14)',
        },
        title: {
          fontSize: '1.25rem',
          fontWeight: 600,
          letterSpacing: '-0.01em',
          color: '#FFFFFF',
        },
        subtitle: {
          fontSize: '0.85rem',
          color: 'rgba(255, 255, 255, 0.85)',
          marginTop: 2,
        },
      },
    },
    BackstageSidebar: {
      styleOverrides: {
        drawer: {
          backgroundColor: '#FFFFFF',
          borderRight: '1px solid #E5E7EB',
          boxShadow: 'none',
        },
      },
    },
    BackstageSidebarItem: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          margin: '2px 10px',
          width: 'calc(100% - 20px)',
          minHeight: 38,
          color: '#374151',
          transition: 'background-color 120ms ease, color 120ms ease',
        },
        selected: {
          backgroundColor: '#EEF2FF',
          color: '#4F46E5',
          fontWeight: 600,
          '& svg': {
            color: '#4F46E5',
          },
        },
        label: {
          fontSize: '0.875rem',
          fontWeight: 500,
        },
      },
    },
    BackstageSidebarDivider: {
      styleOverrides: {
        root: {
          background: '#E5E7EB',
          margin: '8px 14px',
        },
      },
    },
    BackstageContent: {
      styleOverrides: {
        root: {
          backgroundColor: '#F5F6FA',
          padding: '24px 32px',
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          borderRadius: 10,
        },
        elevation1: {
          boxShadow: '0 1px 2px rgba(16, 24, 40, 0.04)',
          border: '1px solid #E5E7EB',
        },
        elevation2: {
          boxShadow: '0 1px 3px rgba(16, 24, 40, 0.06)',
          border: '1px solid #E5E7EB',
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: 8,
          fontWeight: 600,
          boxShadow: 'none',
        },
        containedPrimary: {
          backgroundColor: '#4F46E5',
          color: '#FFFFFF',
          boxShadow: 'none',
          '&:hover': {
            backgroundColor: '#4338CA',
            boxShadow: 'none',
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 6,
          height: 24,
          fontSize: '0.75rem',
          fontWeight: 500,
        },
        outlined: {
          borderColor: '#D1D5DB',
          backgroundColor: '#F9FAFB',
        },
      },
    },
    MuiTable: {
      styleOverrides: {
        root: {
          borderCollapse: 'separate',
          borderSpacing: '0 8px',
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          backgroundColor: 'transparent',
          borderBottom: 'none',
          color: '#6B7280',
          fontSize: '0.72rem',
          fontWeight: 600,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          padding: '6px 16px',
        },
        body: {
          backgroundColor: '#FFFFFF',
          borderTop: '1px solid #EAECF0',
          borderBottom: '1px solid #EAECF0',
          padding: '12px 16px',
          fontSize: '0.875rem',
          color: '#111827',
          '&:first-of-type': {
            borderLeft: '1px solid #EAECF0',
            borderTopLeftRadius: 8,
            borderBottomLeftRadius: 8,
          },
          '&:last-of-type': {
            borderRight: '1px solid #EAECF0',
            borderTopRightRadius: 8,
            borderBottomRightRadius: 8,
          },
        },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          fontWeight: 600,
          fontSize: '0.875rem',
          minHeight: 44,
        },
      },
    },
  },
});

export const openChoreoDarkTheme: UnifiedTheme = createUnifiedTheme({
  palette: {
    ...palettes.dark,
    primary: {
      main: '#818CF8',
      light: '#A5B4FC',
      dark: '#6366F1',
    },
    secondary: {
      main: '#6366F1',
    },
    background: {
      default: '#0B0F19',
      paper: '#111827',
    },
    text: {
      primary: '#F9FAFB',
      secondary: '#9CA3AF',
    },
    border: '#1F2937',
    link: '#818CF8',
    linkHover: '#A5B4FC',
    navigation: {
      background: '#111827',
      indicator: '#818CF8',
      color: '#D1D5DB',
      selectedColor: '#A5B4FC',
      navItem: {
        hoverBackground: '#1F2937',
      },
      submenu: {
        background: '#0F172A',
      },
    },
    pinSidebarButton: {
      icon: '#D1D5DB',
      background: '#1F2937',
    },
    tabbar: {
      indicator: '#818CF8',
    },
  },
  fontFamily: OPENCHOREO_FONT_FAMILY,
  defaultPageTheme: 'home',
  pageTheme: buildAllPageThemes(FLAT_HEADER_DARK),
  components: {
    BackstageHeader: {
      styleOverrides: {
        header: {
          backgroundImage: 'none',
          backgroundColor: '#312E81',
          boxShadow: 'none',
          minHeight: 64,
          padding: '14px 32px',
        },
        title: {
          fontSize: '1.25rem',
          fontWeight: 600,
        },
      },
    },
    BackstageSidebar: {
      styleOverrides: {
        drawer: {
          backgroundColor: '#111827',
          borderRight: '1px solid #1F2937',
        },
      },
    },
    BackstageSidebarItem: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          margin: '2px 10px',
          width: 'calc(100% - 20px)',
          minHeight: 38,
        },
        selected: {
          backgroundColor: 'rgba(99, 102, 241, 0.18)',
          color: '#A5B4FC',
          fontWeight: 600,
        },
      },
    },
    MuiTable: {
      styleOverrides: {
        root: {
          borderCollapse: 'separate',
          borderSpacing: '0 8px',
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          backgroundColor: 'transparent',
          borderBottom: 'none',
          color: '#9CA3AF',
          fontSize: '0.72rem',
          fontWeight: 600,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          padding: '6px 16px',
        },
        body: {
          backgroundColor: '#111827',
          borderTop: '1px solid #1F2937',
          borderBottom: '1px solid #1F2937',
          padding: '12px 16px',
          '&:first-of-type': {
            borderLeft: '1px solid #1F2937',
            borderTopLeftRadius: 8,
            borderBottomLeftRadius: 8,
          },
          '&:last-of-type': {
            borderRight: '1px solid #1F2937',
            borderTopRightRadius: 8,
            borderBottomRightRadius: 8,
          },
        },
      },
    },
  },
});
