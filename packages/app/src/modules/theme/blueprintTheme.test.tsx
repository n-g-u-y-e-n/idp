import { render, screen } from '@testing-library/react';
import { Classes } from '@blueprintjs/core';
import { TestApiProvider } from '@backstage/frontend-test-utils';
import { appThemeApiRef } from '@backstage/frontend-plugin-api';
import { BlueprintRootWrapper } from './BlueprintRootWrapper';
import { blueprintDarkTheme, blueprintLightTheme } from './blueprintTheme';

describe('blueprintTheme & BlueprintRootWrapper', () => {
  it('configures BlueprintJS v6 light and dark UnifiedThemes without wave headers', () => {
    const lightV5 = blueprintLightTheme.getTheme('v5') as any;
    const darkV5 = blueprintDarkTheme.getTheme('v5') as any;

    expect(lightV5.palette.primary.main).toBe('#2D72D2');
    expect(lightV5.palette.background.default).toBe('#F6F7F9');
    expect(lightV5.page.backgroundImage).toBe('none');

    expect(darkV5.palette.primary.main).toBe('#4C90F0');
    expect(darkV5.palette.background.default).toBe('#1C2127');
    expect(darkV5.page.backgroundImage).toBe('none');
  });

  it('syncs bp6-dark onto document.body when blueprint-dark is active', () => {
    const mockThemeApi = {
      getInstalledThemes: () => [
        { id: 'blueprint-light', title: 'Blueprint Light', variant: 'light' },
        { id: 'blueprint-dark', title: 'Blueprint Dark', variant: 'dark' },
      ],
      getActiveThemeId: () => 'blueprint-dark',
      activeThemeId$: () => ({
        subscribe: (fn: (id: string) => void) => {
          fn('blueprint-dark');
          return { unsubscribe: jest.fn() };
        },
      }),
      setActiveThemeId: jest.fn(),
    };

    render(
      <TestApiProvider apis={[[appThemeApiRef, mockThemeApi as any]]}>
        <BlueprintRootWrapper>
          <div>Workspace Child</div>
        </BlueprintRootWrapper>
      </TestApiProvider>,
    );

    expect(screen.getByText('Workspace Child')).toBeInTheDocument();
    expect(document.body.classList.contains(Classes.DARK)).toBe(true);
    expect(document.documentElement.classList.contains(Classes.DARK)).toBe(
      true,
    );
  });

  it('syncs bp6-dark in Auto mode when OS prefers-color-scheme is dark', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }));

    const mockThemeApi = {
      getInstalledThemes: () => [
        { id: 'blueprint-light', title: 'Blueprint Light', variant: 'light' },
        { id: 'blueprint-dark', title: 'Blueprint Dark', variant: 'dark' },
      ],
      getActiveThemeId: () => undefined,
      activeThemeId$: () => ({
        subscribe: (fn: (id: string | undefined) => void) => {
          fn(undefined);
          return { unsubscribe: jest.fn() };
        },
      }),
      setActiveThemeId: jest.fn(),
    };

    try {
      render(
        <TestApiProvider apis={[[appThemeApiRef, mockThemeApi as any]]}>
          <BlueprintRootWrapper>
            <div>Auto Dark Child</div>
          </BlueprintRootWrapper>
        </TestApiProvider>,
      );

      expect(screen.getByText('Auto Dark Child')).toBeInTheDocument();
      expect(document.body.classList.contains(Classes.DARK)).toBe(true);
      expect(document.documentElement.getAttribute('data-theme-mode')).toBe(
        'dark',
      );
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
