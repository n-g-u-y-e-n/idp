import {
  createUnifiedTheme,
  PageTheme,
  palettes,
  UnifiedTheme,
} from '@backstage/theme';

const BLUEPRINT_FONT_FAMILY =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, 'Open Sans', 'Helvetica Neue', sans-serif";

const FLAT_HEADER_LIGHT: PageTheme = {
  colors: ['#FFFFFF', '#FFFFFF'],
  shape: 'none',
  backgroundImage: 'none',
  fontColor: '#1C2127',
};

const FLAT_HEADER_DARK: PageTheme = {
  colors: ['#252A31', '#252A31'],
  shape: 'none',
  backgroundImage: 'none',
  fontColor: '#F6F7F9',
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

/**
 * Option-A Backstage UnifiedTheme aligned to BlueprintJS v6 design tokens
 * so embedded third-party community plugins (Jenkins, Argo CD, TechDocs,
 * Scaffolder, Explore, API spec viewers) match the Blueprint workspace shell.
 */
export const blueprintLightTheme: UnifiedTheme = createUnifiedTheme({
  palette: {
    ...palettes.light,
    primary: {
      main: '#2D72D2',
      light: '#4C90F0',
      dark: '#215DB0',
    },
    secondary: {
      main: '#5F6B7C',
    },
    background: {
      default: '#F6F7F9',
      paper: '#FFFFFF',
    },
    text: {
      primary: '#1C2127',
      secondary: '#5F6B7C',
    },
    border: '#DCE0E5',
    textContrast: '#1C2127',
    textSubtle: '#5F6B7C',
    textVerySubtle: '#738091',
    link: '#215DB0',
    linkHover: '#184A90',
    status: {
      ok: '#238551',
      warning: '#C87619',
      error: '#CD4246',
      running: '#2D72D2',
      pending: '#7157D9',
      aborted: '#738091',
    },
    navigation: {
      background: '#FFFFFF',
      indicator: '#2D72D2',
      color: '#1C2127',
      selectedColor: '#215DB0',
      navItem: {
        hoverBackground: '#EDEFF2',
      },
      submenu: {
        background: '#F6F7F9',
      },
    },
    pinSidebarButton: {
      icon: '#5F6B7C',
      background: '#EDEFF2',
    },
    tabbar: {
      indicator: '#2D72D2',
    },
  },
  fontFamily: BLUEPRINT_FONT_FAMILY,
  defaultPageTheme: 'home',
  pageTheme: buildAllPageThemes(FLAT_HEADER_LIGHT),
  components: {
    BackstageHeader: {
      styleOverrides: {
        header: {
          backgroundImage: 'none',
          backgroundColor: '#FFFFFF',
          boxShadow: 'none',
          minHeight: 44,
          padding: '8px 18px',
          borderBottom: '1px solid #DCE0E5',
        },
        title: {
          fontSize: '0.95rem',
          fontWeight: 600,
          color: '#1C2127',
        },
        subtitle: {
          fontSize: '0.78rem',
          color: '#5F6B7C',
          marginTop: 1,
        },
      },
    },
    BackstageContent: {
      styleOverrides: {
        root: {
          backgroundColor: '#F6F7F9',
          padding: '14px 18px',
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          borderRadius: 3,
        },
        elevation1: {
          boxShadow: 'none',
          border: '1px solid #DCE0E5',
        },
        elevation2: {
          boxShadow: 'none',
          border: '1px solid #DCE0E5',
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: 3,
          fontWeight: 500,
          fontSize: '0.8125rem',
          boxShadow: 'none',
        },
        containedPrimary: {
          backgroundColor: '#2D72D2',
          color: '#FFFFFF',
          boxShadow: 'none',
          '&:hover': {
            backgroundColor: '#215DB0',
            boxShadow: 'none',
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 3,
          height: 20,
          fontSize: '0.72rem',
          fontWeight: 500,
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          backgroundColor: '#EDEFF2',
          borderBottom: '1px solid #DCE0E5',
          color: '#5F6B7C',
          fontSize: '0.7rem',
          fontWeight: 600,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          padding: '6px 10px',
        },
        body: {
          borderBottom: '1px solid #EDEFF2',
          padding: '7px 10px',
          fontSize: '0.8125rem',
          color: '#1C2127',
        },
      },
    },
  },
});

export const blueprintDarkTheme: UnifiedTheme = createUnifiedTheme({
  palette: {
    ...palettes.dark,
    primary: {
      main: '#4C90F0',
      light: '#8ABBFF',
      dark: '#2D72D2',
      contrastText: '#101821',
    },
    secondary: {
      main: '#ABB3BF',
      contrastText: '#101821',
    },
    background: {
      default: '#1C2127',
      paper: '#252A31',
    },
    text: {
      primary: '#F6F7F9',
      secondary: '#ABB3BF',
    },
    border: '#383E47',
    textContrast: '#F6F7F9',
    textSubtle: '#ABB3BF',
    textVerySubtle: '#8F99A8',
    link: '#8ABBFF',
    linkHover: '#B3D3FF',
    status: {
      ok: '#32A467',
      warning: '#EC9A3C',
      error: '#E76A6E',
      running: '#4C90F0',
      pending: '#9D84FF',
      aborted: '#8F99A8',
    },
    navigation: {
      background: '#252A31',
      indicator: '#4C90F0',
      color: '#ABB3BF',
      selectedColor: '#8ABBFF',
      navItem: {
        hoverBackground: '#2F343C',
      },
      submenu: {
        background: '#1C2127',
      },
    },
    pinSidebarButton: {
      icon: '#ABB3BF',
      background: '#2F343C',
    },
    tabbar: {
      indicator: '#4C90F0',
    },
  },
  fontFamily: BLUEPRINT_FONT_FAMILY,
  defaultPageTheme: 'home',
  pageTheme: buildAllPageThemes(FLAT_HEADER_DARK),
  components: {
    BackstageHeader: {
      styleOverrides: {
        header: {
          backgroundImage: 'none',
          backgroundColor: '#252A31',
          boxShadow: 'none',
          minHeight: 44,
          padding: '8px 18px',
          borderBottom: '1px solid #383E47',
        },
        title: {
          fontSize: '0.95rem',
          fontWeight: 600,
          color: '#F6F7F9',
        },
        subtitle: {
          fontSize: '0.78rem',
          color: '#ABB3BF',
          marginTop: 1,
        },
      },
    },
    BackstageContent: {
      styleOverrides: {
        root: {
          backgroundColor: '#1C2127',
          padding: '14px 18px',
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          borderRadius: 3,
        },
        elevation1: {
          boxShadow: 'none',
          border: '1px solid #383E47',
        },
        elevation2: {
          boxShadow: 'none',
          border: '1px solid #383E47',
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: 3,
          fontWeight: 500,
          fontSize: '0.8125rem',
          boxShadow: 'none',
        },
        containedPrimary: {
          backgroundColor: '#2D72D2',
          color: '#FFFFFF',
          boxShadow: 'none',
          '&:hover': {
            backgroundColor: '#4C90F0',
            boxShadow: 'none',
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 3,
          height: 20,
          fontSize: '0.72rem',
          fontWeight: 500,
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          backgroundColor: '#2F343C',
          borderBottom: '1px solid #383E47',
          color: '#ABB3BF',
          fontSize: '0.7rem',
          fontWeight: 600,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          padding: '6px 10px',
        },
        body: {
          borderBottom: '1px solid #2F343C',
          padding: '7px 10px',
          fontSize: '0.8125rem',
          color: '#F6F7F9',
        },
      },
    },
  },
});
