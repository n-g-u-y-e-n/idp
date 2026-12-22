import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { ThemeBlueprint } from '@backstage/plugin-app-react';
import { UnifiedThemeProvider } from '@backstage/theme';
import Brightness7Icon from '@material-ui/icons/Brightness7';
import Brightness4Icon from '@material-ui/icons/Brightness4';
import {
  openChoreoDarkTheme,
  openChoreoLightTheme,
} from './openChoreoTheme';

export const openChoreoLightThemeExtension = ThemeBlueprint.make({
  name: 'openchoreo-light',
  params: {
    theme: {
      id: 'openchoreo-light',
      title: 'OpenChoreo Light',
      variant: 'light',
      icon: <Brightness7Icon />,
      Provider: ({ children }) => (
        <UnifiedThemeProvider
          theme={openChoreoLightTheme}
          themeName="openchoreo-light"
        >
          {children}
        </UnifiedThemeProvider>
      ),
    },
  },
});

export const openChoreoDarkThemeExtension = ThemeBlueprint.make({
  name: 'openchoreo-dark',
  params: {
    theme: {
      id: 'openchoreo-dark',
      title: 'OpenChoreo Dark',
      variant: 'dark',
      icon: <Brightness4Icon />,
      Provider: ({ children }) => (
        <UnifiedThemeProvider
          theme={openChoreoDarkTheme}
          themeName="openchoreo-dark"
        >
          {children}
        </UnifiedThemeProvider>
      ),
    },
  },
});

export const themeModule = createFrontendModule({
  pluginId: 'app',
  extensions: [openChoreoLightThemeExtension, openChoreoDarkThemeExtension],
});
