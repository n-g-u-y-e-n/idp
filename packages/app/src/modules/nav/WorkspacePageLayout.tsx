import { Link as RouterLink, useLocation } from 'react-router-dom';
import {
  PageLayout as SwappablePageLayout,
  type PageLayoutProps,
} from '@backstage/frontend-plugin-api';
import appPlugin from '@backstage/plugin-app';
import { SwappableComponentBlueprint } from '@backstage/plugin-app-react';

function isSubPageTabActive(
  pathname: string,
  tabHref: string,
  allHrefs: string[],
): boolean {
  const normPath = pathname.replace(/\/+$/, '') || '/';
  const normHref = tabHref.replace(/\/+$/, '') || '/';
  if (normPath === normHref) {
    return true;
  }
  if (!normPath.startsWith(`${normHref}/`)) {
    return false;
  }
  return !allHrefs.some(other => {
    const normOther = other.replace(/\/+$/, '') || '/';
    return (
      normOther.length > normHref.length &&
      (normPath === normOther || normPath.startsWith(`${normOther}/`))
    );
  });
}

export const WorkspacePageLayout = (props: PageLayoutProps) => {
  const { noHeader, tabs, headerActions, children } = props;
  const location = useLocation();

  const visibleTabs = tabs && tabs.length > 0 ? tabs : undefined;
  const visibleActions =
    headerActions && headerActions.length > 0 ? headerActions : undefined;

  if (noHeader || (!visibleTabs && !visibleActions)) {
    return <>{children}</>;
  }

  const allHrefs = visibleTabs?.map(t => t.href) ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, minHeight: 0 }}>
      <div className="idp-subpage-bar" role="navigation" aria-label="Section tabs">
        <div className="idp-subpage-tabs" role="tablist">
          {visibleTabs?.map(tab => {
            const active = isSubPageTabActive(
              location.pathname,
              tab.href,
              allHrefs,
            );
            return (
              <RouterLink
                key={tab.id || tab.href}
                to={tab.href}
                role="tab"
                aria-selected={active}
                className={`idp-subpage-tab ${active ? 'idp-subpage-tab--active' : ''}`}
              >
                {tab.label}
              </RouterLink>
            );
          })}
        </div>
        {visibleActions && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {visibleActions}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, minHeight: 0 }}>
        {children}
      </div>
    </div>
  );
};

export const workspacePageLayoutOverride = appPlugin
  .getExtension('component:app/core-page-layout')
  .override({
    params: define =>
      define({
        component: SwappablePageLayout,
        loader: () => WorkspacePageLayout,
      }),
  });

// Ensure SwappableComponentBlueprint type stays aligned when referenced
export type WorkspacePageLayoutExtension = ReturnType<
  typeof SwappableComponentBlueprint.make
>;
