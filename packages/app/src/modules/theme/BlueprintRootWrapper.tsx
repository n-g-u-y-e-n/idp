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

function resolveIsDark(
  themeId: string | undefined,
  themes: Array<{ id: string; variant: 'light' | 'dark' }>,
): boolean {
  if (!themeId) {
    return false;
  }
  const match = themes.find(t => t.id === themeId);
  if (match) {
    return match.variant === 'dark';
  }
  return themeId.toLowerCase().includes('dark');
}

export const BlueprintRootWrapper = ({ children }: { children: ReactNode }) => {
  const apiHolder = useApiHolder();
  const appThemeApi = apiHolder.get(appThemeApiRef);
  const alertApi = apiHolder.get(alertApiRef);

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (!appThemeApi) return false;
    return resolveIsDark(
      appThemeApi.getActiveThemeId(),
      appThemeApi.getInstalledThemes(),
    );
  });

  useEffect(() => {
    if (!appThemeApi) return undefined;
    const themes = appThemeApi.getInstalledThemes();
    const sub = appThemeApi.activeThemeId$().subscribe(activeId => {
      setIsDark(resolveIsDark(activeId, themes));
    });
    return () => sub.unsubscribe();
  }, [appThemeApi]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle(Classes.DARK, isDark);
    document.documentElement.setAttribute(
      'data-theme-mode',
      isDark ? 'dark' : 'light',
    );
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
