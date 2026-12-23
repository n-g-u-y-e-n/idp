import { ReactNode, useEffect } from 'react';
import { BlueprintProvider, Classes, Icon } from '@blueprintjs/core';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import {
  AppRootWrapperBlueprint,
  ThemeBlueprint,
} from '@backstage/plugin-app-react';
import { UnifiedThemeProvider } from '@backstage/theme';
import {
  BlueprintRootWrapper,
  syncBlueprintThemeMode,
} from './BlueprintRootWrapper';
import { blueprintDarkTheme, blueprintLightTheme } from './blueprintTheme';

const BlueprintThemeSurface = ({
  isDark,
  children,
}: {
  isDark: boolean;
  children: ReactNode;
}) => {
  useEffect(() => {
    syncBlueprintThemeMode(isDark);
  }, [isDark]);

  return (
    <BlueprintProvider portalClassName={isDark ? Classes.DARK : undefined}>
      <div
        className={isDark ? Classes.DARK : undefined}
        style={{ height: '100%', width: '100%' }}
      >
        {children}
      </div>
    </BlueprintProvider>
  );
};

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
          <BlueprintThemeSurface isDark={false}>
            {children}
          </BlueprintThemeSurface>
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
          <BlueprintThemeSurface isDark>{children}</BlueprintThemeSurface>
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
