import { Icon } from '@blueprintjs/core';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import {
  AppRootWrapperBlueprint,
  ThemeBlueprint,
} from '@backstage/plugin-app-react';
import { UnifiedThemeProvider } from '@backstage/theme';
import { BlueprintRootWrapper } from './BlueprintRootWrapper';
import { blueprintDarkTheme, blueprintLightTheme } from './blueprintTheme';

export const blueprintLightThemeExtension = ThemeBlueprint.make({
  name: 'blueprint-light',
  params: {
    theme: {
      id: 'blueprint-light',
      title: 'Blueprint Light',
      variant: 'light',
      icon: <Icon icon="flash" />,
      Provider: ({ children }) => (
        <UnifiedThemeProvider
          theme={blueprintLightTheme}
          themeName="blueprint-light"
        >
          {children}
        </UnifiedThemeProvider>
      ),
    },
  },
});

export const blueprintDarkThemeExtension = ThemeBlueprint.make({
  name: 'blueprint-dark',
  params: {
    theme: {
      id: 'blueprint-dark',
      title: 'Blueprint Dark',
      variant: 'dark',
      icon: <Icon icon="moon" />,
      Provider: ({ children }) => (
        <UnifiedThemeProvider
          theme={blueprintDarkTheme}
          themeName="blueprint-dark"
        >
          {children}
        </UnifiedThemeProvider>
      ),
    },
  },
});

export const blueprintRootWrapperExtension = AppRootWrapperBlueprint.make({
  name: 'blueprint-provider',
  params: {
    component: BlueprintRootWrapper,
  },
});

export const themeModule = createFrontendModule({
  pluginId: 'app',
  extensions: [
    blueprintLightThemeExtension,
    blueprintDarkThemeExtension,
    blueprintRootWrapperExtension,
  ],
});
