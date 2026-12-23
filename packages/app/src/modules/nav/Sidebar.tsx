import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import { Collapse, Icon, IconName, Tooltip } from '@blueprintjs/core';
import { identityApiRef, useApi } from '@backstage/core-plugin-api';
import {
  NavContentBlueprint,
  NavContentComponentProps,
  NavContentNavItem,
} from '@backstage/plugin-app-react';
import {
  BasicPermission,
  createPermission,
} from '@backstage/plugin-permission-common';
import { usePermission } from '@backstage/plugin-permission-react';
import LogoFull from './LogoFull';
import LogoIcon from './LogoIcon';
import {
  NavRouteDescriptor,
  useWorkspaceShell,
} from './WorkspaceShellContext';

const rbacReadPermission = createPermission({
  name: 'org.governance.rbac.read',
  attributes: { action: 'read' },
});

const auditReadPermission = createPermission({
  name: 'org.governance.audit.read',
  attributes: { action: 'read' },
});

const uatK8sReadPerm = createPermission({
  name: 'uat.k8s.read',
  attributes: { action: 'read' },
});

const opsIntegrationsReadPerm = createPermission({
  name: 'ops.integrations.read',
  attributes: { action: 'read' },
});

const TOOL_NAV_ITEM_IDS = [
  'page:vault',
  'page:grafana',
  'page:ops-integrations/defectdojo',
  'page:dev-toolbox',
  'page:explore',
];

function resolveBlueprintIcon(id: string, href: string): IconName {
  if (id === 'page:home' || href === '/') return 'home';
  if (id === 'page:catalog' || href.startsWith('/catalog')) return 'cube';
  if (id === 'page:api-docs' || href.startsWith('/api-docs')) return 'code';
  if (id === 'page:squad-hub' || href.startsWith('/squads')) return 'people';
  if (id === 'page:techdocs' || href.startsWith('/docs')) return 'manual';
  if (id === 'page:scaffolder' || href.startsWith('/create')) return 'add-to-artifact';
  if (id === 'page:uat-k8s-ops' || href.startsWith('/uat-k8s')) return 'cloud-server';
  if (id === 'page:ops-integrations' || href === '/ops') return 'pulse';
  if (id === 'page:ops-integrations/defectdojo') return 'warning-sign';
  if (id === 'page:vault' || href.startsWith('/vault')) return 'lock';
  if (id === 'page:grafana' || href.startsWith('/grafana')) return 'timeline-area-chart';
  if (id === 'page:dev-toolbox') return 'wrench';
  if (id === 'page:explore') return 'compass';
  if (id === 'page:org-governance') return 'shield';
  if (id === 'page:user-connections') return 'key';
  if (id === 'page:user-settings') return 'cog';
  return 'application';
}

function resolveNavLabel(item: NavContentNavItem): string {
  const id = item.node.spec.id;
  if (id === 'page:api-docs') return 'APIs';
  if (id === 'page:scaffolder') return 'Create';
  if (id === 'page:techdocs') return 'Docs';
  if (id === 'page:org-governance') return 'Governance & RBAC';
  if (id === 'page:squad-hub') return 'Squads';
  if (id === 'page:uat-k8s-ops') return 'K8s Explorer';
  if (id === 'page:ops-integrations') return 'Operations';
  return item.title;
}

const PermissionGatedNavItem = ({
  permission,
  children,
}: {
  permission: BasicPermission;
  children: ReactNode;
}) => {
  const { allowed, loading } = usePermission({ permission });
  if (loading || !allowed) {
    return null;
  }
  return <>{children}</>;
};

const BlueprintNavLink = ({
  to,
  label,
  icon,
  collapsed,
  exact = false,
}: {
  to: string;
  label: string;
  icon: IconName;
  collapsed: boolean;
  exact?: boolean;
}) => {
  const location = useLocation();
  const [targetPath, targetQuery] = to.split('?');
  const isActive = useMemo(() => {
    if (targetQuery) {
      return (
        location.pathname === targetPath &&
        location.search.includes(targetQuery)
      );
    }
    if (exact || targetPath === '/') {
      return location.pathname === targetPath;
    }
    if (
      targetPath === '/governance' &&
      location.search.includes('tab=audit')
    ) {
      return false;
    }
    return (
      location.pathname === targetPath ||
      location.pathname.startsWith(`${targetPath}/`)
    );
  }, [exact, location.pathname, location.search, targetPath, targetQuery]);

  const linkEl = (
    <RouterLink
      to={to}
      className={`idp-nav-link ${isActive ? 'idp-nav-link--active' : ''}`}
      style={collapsed ? { justifyContent: 'center', padding: 0 } : undefined}
    >
      <span className="idp-nav-link-icon">
        <Icon icon={icon} size={14} />
      </span>
      {!collapsed && (
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </span>
      )}
    </RouterLink>
  );

  if (collapsed) {
    return (
      <Tooltip content={label} placement="right">
        {linkEl}
      </Tooltip>
    );
  }
  return linkEl;
};

const BlueprintSidebarNav = ({ navItems }: NavContentComponentProps) => {
  const { collapsed, setOmnibarOpen, setNavRoutes } = useWorkspaceShell();
      const identityApi = useApi(identityApiRef);
      const [toolsOpen, setToolsOpen] = useState(true);

      const homeItem = navItems.take('page:home');
      const catalogItem = navItems.take('page:catalog');
      const apiDocsItem = navItems.take('page:api-docs');
      const squadHubItem = navItems.take('page:squad-hub');
      const techdocsItem = navItems.take('page:techdocs');
      const scaffolderItem = navItems.take('page:scaffolder');

      const k8sExplorerItem = navItems.take('page:uat-k8s-ops');
      const opsItem = navItems.take('page:ops-integrations');
      const toolItems = TOOL_NAV_ITEM_IDS.map(id => navItems.take(id)).filter(
        (item): item is NavContentNavItem => Boolean(item),
      );

      const governanceItem = navItems.take('page:org-governance');
      const connectionsItem = navItems.take('page:user-connections');
      const settingsItem = navItems.take('page:user-settings');
      navItems.take('page:search');
      navItems.take('page:catalog-import');

      const remainingItems = navItems.rest();

      const primaryItems = [
        homeItem,
        catalogItem,
        apiDocsItem,
        squadHubItem,
        techdocsItem,
        scaffolderItem,
        ...remainingItems,
      ].filter((item): item is NavContentNavItem => Boolean(item));

      const discoveredRoutes = useMemo<NavRouteDescriptor[]>(() => {
        const all: Array<{ item?: NavContentNavItem; section: string }> = [
          ...primaryItems.map(item => ({ item, section: 'Workspace' })),
          { item: k8sExplorerItem, section: 'Operations' },
          { item: opsItem, section: 'Operations' },
          ...toolItems.map(item => ({ item, section: 'Tools' })),
          { item: governanceItem, section: 'Platform' },
          { item: connectionsItem, section: 'Settings' },
          { item: settingsItem, section: 'Settings' },
        ];
        return all
          .filter((entry): entry is { item: NavContentNavItem; section: string } =>
            Boolean(entry.item),
          )
          .map(({ item, section }) => ({
            id: item.node.spec.id,
            title: resolveNavLabel(item),
            href: item.href,
            section,
          }));
      }, [
        primaryItems,
        k8sExplorerItem,
        opsItem,
        toolItems,
        governanceItem,
        connectionsItem,
        settingsItem,
      ]);

      useEffect(() => {
        setNavRoutes(discoveredRoutes);
      }, [discoveredRoutes, setNavRoutes]);

      return (
        <aside
          className={`idp-sidebar ${collapsed ? 'idp-sidebar--collapsed' : ''}`}
          aria-label="Primary workspace navigation"
        >
          <RouterLink
            to="/"
            className="idp-sidebar-brand"
            style={
              collapsed ? { justifyContent: 'center', padding: 0 } : undefined
            }
          >
            {collapsed ? <LogoIcon /> : <LogoFull />}
          </RouterLink>

          <div className="idp-sidebar-scroll">
            <button
              type="button"
              className="idp-nav-link"
              onClick={() => setOmnibarOpen(true)}
              style={
                collapsed
                  ? { justifyContent: 'center', padding: 0, marginBottom: 6 }
                  : {
                      justifyContent: 'space-between',
                      background: 'var(--idp-bg-subtle)',
                      border: '1px solid var(--idp-border)',
                      marginBottom: 6,
                    }
              }
              aria-label="Quick Jump (Cmd+K)"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span className="idp-nav-link-icon">
                  <Icon icon="search" size={13} />
                </span>
                {!collapsed && (
                  <span style={{ color: 'var(--idp-fg-secondary)' }}>
                    Quick Jump...
                  </span>
                )}
              </span>
              {!collapsed && (
                <span
                  className="idp-mono"
                  style={{ fontSize: 10, color: 'var(--idp-fg-muted)' }}
                >
                  ⌘K
                </span>
              )}
            </button>

            {!collapsed && (
              <div className="idp-nav-section-label">Workspace</div>
            )}
            {primaryItems.map(item => (
              <BlueprintNavLink
                key={item.node.spec.id}
                to={item.href}
                label={resolveNavLabel(item)}
                icon={resolveBlueprintIcon(item.node.spec.id, item.href)}
                collapsed={collapsed}
                exact={item.href === '/'}
              />
            ))}

            {!collapsed ? (
              <button
                type="button"
                className="idp-nav-section-label"
                onClick={() => setToolsOpen(o => !o)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  width: '100%',
                  background: 'transparent',
                  border: 0,
                  cursor: 'pointer',
                }}
              >
                <span>Operations & Tools</span>
                <Icon
                  icon={toolsOpen ? 'chevron-down' : 'chevron-right'}
                  size={11}
                />
              </button>
            ) : (
              <div
                style={{
                  borderTop: '1px solid var(--idp-border)',
                  margin: '6px 4px',
                }}
              />
            )}

            <Collapse isOpen={collapsed || toolsOpen} keepChildrenMounted>
              {k8sExplorerItem && (
                <PermissionGatedNavItem permission={uatK8sReadPerm}>
                  <BlueprintNavLink
                    to={k8sExplorerItem.href}
                    label="K8s Explorer"
                    icon="cloud-server"
                    collapsed={collapsed}
                  />
                </PermissionGatedNavItem>
              )}
              {opsItem && (
                <PermissionGatedNavItem permission={opsIntegrationsReadPerm}>
                  <BlueprintNavLink
                    to={opsItem.href}
                    label="Operations"
                    icon="pulse"
                    collapsed={collapsed}
                    exact
                  />
                </PermissionGatedNavItem>
              )}
              {toolItems.map(item => (
                <BlueprintNavLink
                  key={item.node.spec.id}
                  to={item.href}
                  label={resolveNavLabel(item)}
                  icon={resolveBlueprintIcon(item.node.spec.id, item.href)}
                  collapsed={collapsed}
                />
              ))}
            </Collapse>

            {!collapsed && (
              <div className="idp-nav-section-label">Platform</div>
            )}
            {governanceItem && (
              <PermissionGatedNavItem permission={rbacReadPermission}>
                <BlueprintNavLink
                  to={governanceItem.href}
                  label="Governance & RBAC"
                  icon="shield"
                  collapsed={collapsed}
                />
              </PermissionGatedNavItem>
            )}
            <PermissionGatedNavItem permission={auditReadPermission}>
              <BlueprintNavLink
                to="/governance?tab=audit"
                label="Audit Logs"
                icon="history"
                collapsed={collapsed}
              />
            </PermissionGatedNavItem>
          </div>

          <div className="idp-sidebar-footer">
            {connectionsItem && (
              <BlueprintNavLink
                to={connectionsItem.href}
                label="Connections"
                icon="key"
                collapsed={collapsed}
              />
            )}
            {settingsItem && (
              <BlueprintNavLink
                to={settingsItem.href}
                label="Settings"
                icon="cog"
                collapsed={collapsed}
              />
            )}
            <button
              type="button"
              className="idp-nav-link"
              onClick={() => {
                identityApi.signOut().catch(() => undefined);
              }}
              style={
                collapsed ? { justifyContent: 'center', padding: 0 } : undefined
              }
            >
              <span className="idp-nav-link-icon">
                <Icon icon="log-out" size={14} />
              </span>
              {!collapsed && <span>Sign Out</span>}
            </button>
          </div>
        </aside>
  );
};

export const SidebarContent = NavContentBlueprint.make({
  params: {
    component: BlueprintSidebarNav,
  },
});
