import { ReactNode, useEffect, useState } from 'react';
import {
  BlueprintProvider,
  Classes,
  FocusStyleManager,
  Intent,
  OverlayToaster,
  Toaster,
} from '@blueprintjs/core';
import {
  alertApiRef,
  appThemeApiRef,
  useApiHolder,
} from '@backstage/frontend-plugin-api';

FocusStyleManager.onlyShowFocusOnTabs();

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolveIsDark(
  themeId: string | undefined,
  themes: Array<{ id: string; variant: 'light' | 'dark' }>,
): boolean {
  if (!themeId) {
    return getSystemPrefersDark();
  }
  const match = themes.find(t => t.id === themeId);
  if (match) {
    return match.variant === 'dark';
  }
  return themeId.toLowerCase().includes('dark');
}

export function syncBlueprintThemeMode(isDark: boolean): void {
  if (typeof document === 'undefined') return;
  const mode = isDark ? 'dark' : 'light';
  document.documentElement.classList.toggle(Classes.DARK, isDark);
  document.body.classList.toggle(Classes.DARK, isDark);
  document.documentElement.setAttribute('data-theme-mode', mode);
  document.body.setAttribute('data-theme-mode', mode);
}

export function useIsDarkTheme(): boolean {
  const apiHolder = useApiHolder();
  const appThemeApi = apiHolder.get(appThemeApiRef);

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (!appThemeApi) return getSystemPrefersDark();
    return resolveIsDark(
      appThemeApi.getActiveThemeId(),
      appThemeApi.getInstalledThemes(),
    );
  });

  useEffect(() => {
    const themes = appThemeApi?.getInstalledThemes() ?? [];
    const recompute = (activeId?: string) => {
      setIsDark(resolveIsDark(activeId, themes));
    };

    recompute(appThemeApi?.getActiveThemeId());

    const sub = appThemeApi?.activeThemeId$().subscribe(activeId => {
      recompute(activeId);
    });

    const mql =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : undefined;
    const onSystemThemeChange = () => {
      if (!appThemeApi?.getActiveThemeId()) {
        recompute(undefined);
      }
    };
    mql?.addEventListener?.('change', onSystemThemeChange);

    return () => {
      sub?.unsubscribe();
      mql?.removeEventListener?.('change', onSystemThemeChange);
    };
  }, [appThemeApi]);

  return isDark;
}

export const BlueprintRootWrapper = ({ children }: { children: ReactNode }) => {
  const apiHolder = useApiHolder();
  const alertApi = apiHolder.get(alertApiRef);
  const isDark = useIsDarkTheme();

  useEffect(() => {
    syncBlueprintThemeMode(isDark);
  }, [isDark]);

  useEffect(() => {
    if (!alertApi || typeof document === 'undefined') return undefined;
    let toasterPromise: Promise<Toaster> | null = null;
    const sub = alertApi.alert$().subscribe(alert => {
      if (!toasterPromise) {
        toasterPromise = OverlayToaster.createAsync({
          position: 'bottom-right',
        });
      }
      const severity = alert.severity ?? 'info';
      let intent: Intent = Intent.PRIMARY;
      if (severity === 'error') intent = Intent.DANGER;
      else if (severity === 'warning') intent = Intent.WARNING;
      else if (severity === 'success') intent = Intent.SUCCESS;
      toasterPromise
        .then(toaster => {
          toaster.show({
            message: alert.message,
            intent,
            timeout: 4500,
          });
        })
        .catch(() => undefined);
    });
    return () => sub.unsubscribe();
  }, [alertApi]);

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
