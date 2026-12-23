import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Alignment,
  Button,
  Icon,
  Menu,
  MenuDivider,
  MenuItem,
  Navbar,
  NavbarDivider,
  NavbarGroup,
  Popover,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import {
  appThemeApiRef,
  configApiRef,
  coreExtensionData,
  identityApiRef,
  useApiHolder,
} from '@backstage/frontend-plugin-api';
import appPlugin from '@backstage/plugin-app';
import { OmnibarSearch } from './OmnibarSearch';
import {
  useWorkspaceShell,
  WorkspaceShellProvider,
} from './WorkspaceShellContext';

const SEGMENT_LABELS: Record<string, string> = {
  catalog: 'Catalog',
  'api-docs': 'API Hub',
  squads: 'Squad Hub',
  governance: 'Governance & RBAC',
  'k8s-explorer': 'K8s & Argo CD',
  operations: 'Operations Hub',
  tools: 'Tools',
  defectdojo: 'DefectDojo',
  vault: 'Vault',
  grafana: 'Grafana',
  connections: 'Connections',
  toolbox: 'Dev Toolbox',
  settings: 'Settings',
  create: 'Create',
  docs: 'Docs',
  explore: 'Explore',
};

function buildBreadcrumbs(
  pathname: string,
  search: string,
): Array<{ label: string; to?: string }> {
  if (pathname === '/' || !pathname) {
    return [{ label: 'Workspace' }, { label: 'Home' }];
  }
  const parts = pathname.split('/').filter(Boolean);
  const crumbs: Array<{ label: string; to?: string }> = [
    { label: 'Workspace', to: '/' },
  ];

  // Special handling for /catalog/:namespace/:kind/:name(/...)
  if (parts[0] === 'catalog' && parts.length >= 4) {
    const [_, namespace, kind, name, ...sub] = parts;
    crumbs.push({ label: 'Catalog', to: '/catalog' });
    crumbs.push({
      label: kind.toUpperCase(),
      to: `/catalog?kind=${encodeURIComponent(
        kind.charAt(0).toUpperCase() + kind.slice(1),
      )}`,
    });
    const baseEntityPath = `/catalog/${namespace}/${kind}/${name}`;
    crumbs.push({
      label: name,
      to: sub.length > 0 ? baseEntityPath : undefined,
    });
    if (sub.length > 0) {
      crumbs.push({ label: SEGMENT_LABELS[sub[0]] ?? sub.join('/') });
    }
    return crumbs;
  }

  let acc = '';
  parts.forEach((seg, index) => {
    acc += `/${seg}`;
    const isLast = index === parts.length - 1;
    const label = SEGMENT_LABELS[seg] ?? decodeURIComponent(seg);
    if (seg === 'governance' && search.includes('tab=audit')) {
      crumbs.push({ label: 'Governance & RBAC', to: '/governance' });
      crumbs.push({ label: 'Audit Logs' });
      return;
    }
    crumbs.push({
      label,
      to: isLast ? undefined : acc,
    });
  });

  return crumbs;
}

const WorkspaceTopBar = () => {
  const { collapsed, toggleCollapsed, setOmnibarOpen } = useWorkspaceShell();
  const location = useLocation();
  const navigate = useNavigate();
  const apiHolder = useApiHolder();
  const appThemeApi = apiHolder.get(appThemeApiRef);
  const identityApi = apiHolder.get(identityApiRef);
  const configApi = apiHolder.get(configApiRef);

  const defaultEnv = (
    configApi?.getOptionalString('portal.defaultEnvironment') ?? 'uat'
  ).toUpperCase();

  const [activeThemeId, setActiveThemeId] = useState<string | undefined>(() =>
    appThemeApi?.getActiveThemeId(),
  );
  const [userLabel, setUserLabel] = useState<string>('Operator');

  useEffect(() => {
    if (!appThemeApi) return undefined;
    const sub = appThemeApi.activeThemeId$().subscribe(setActiveThemeId);
    return () => sub.unsubscribe();
  }, [appThemeApi]);

  useEffect(() => {
    if (!identityApi) return undefined;
    let cancelled = false;
    Promise.all([
      identityApi.getProfileInfo().catch(() => ({ displayName: undefined })),
      identityApi.getBackstageIdentity().catch(() => undefined),
    ]).then(([profile, identity]) => {
      if (cancelled) return;
      if (profile?.displayName) {
        setUserLabel(profile.displayName);
      } else if (identity?.userEntityRef) {
        setUserLabel(identity.userEntityRef.replace(/^user:default\//, ''));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [identityApi]);

  const isDark = Boolean(activeThemeId?.includes('dark'));
  const toggleTheme = () => {
    if (!appThemeApi) return;
    appThemeApi.setActiveThemeId(
      isDark ? 'blueprint-light' : 'blueprint-dark',
    );
  };

  const breadcrumbs = useMemo(
    () => buildBreadcrumbs(location.pathname, location.search),
    [location.pathname, location.search],
  );

  return (
    <Navbar className="idp-topbar">
      <NavbarGroup align={Alignment.START}>
        <Tooltip
          content={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          placement="bottom"
        >
          <Button
            variant="minimal"
            size="small"
            icon={collapsed ? 'menu-open' : 'menu-closed'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleCollapsed}
          />
        </Tooltip>
        <NavbarDivider />
        <nav
          aria-label="Breadcrumb"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12.5,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <span
                key={`${crumb.label}-${idx}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                {idx > 0 && (
                  <Icon
                    icon="chevron-right"
                    size={11}
                    style={{ color: 'var(--idp-fg-muted)' }}
                  />
                )}
                {crumb.to && !isLast ? (
                  <RouterLink
                    to={crumb.to}
                    style={{
                      color: 'var(--idp-fg-secondary)',
                      textDecoration: 'none',
                    }}
                  >
                    {crumb.label}
                  </RouterLink>
                ) : (
                  <span
                    style={{
                      fontWeight: 600,
                      color: 'var(--idp-fg-primary)',
                    }}
                  >
                    {crumb.label}
                  </span>
                )}
              </span>
            );
          })}
        </nav>
      </NavbarGroup>

      <NavbarGroup align={Alignment.END} style={{ gap: 6 }}>
        <Button
          variant="outlined"
          size="small"
          icon="search"
          onClick={() => setOmnibarOpen(true)}
          aria-label="Open command omnibar"
          style={{
            minWidth: 210,
            justifyContent: 'space-between',
            color: 'var(--idp-fg-secondary)',
            fontWeight: 400,
          }}
          endIcon={
            <Tag minimal className="idp-mono" style={{ fontSize: 10 }}>
              ⌘K
            </Tag>
          }
        >
          Search entities & pages...
        </Button>

        <Tag
          minimal
          intent="primary"
          icon="shield"
          title="Non-production operational boundary enforced"
        >
          ENV: {defaultEnv}
        </Tag>

        <Tooltip
          content={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
          placement="bottom"
        >
          <Button
            variant="minimal"
            size="small"
            icon={isDark ? 'flash' : 'moon'}
            aria-label="Toggle color theme"
            onClick={toggleTheme}
          />
        </Tooltip>

        <Popover
          placement="bottom-end"
          content={
            <Menu>
              <MenuItem
                icon="key"
                text="Integration Connections"
                onClick={() => navigate('/connections')}
              />
              <MenuItem
                icon="cog"
                text="Portal Settings"
                onClick={() => navigate('/settings')}
              />
              <MenuDivider />
              <MenuItem
                icon="log-out"
                intent="danger"
                text="Sign Out"
                onClick={() => {
                  identityApi?.signOut().catch(() => undefined);
                }}
              />
            </Menu>
          }
        >
          <Button
            variant="minimal"
            size="small"
            icon="user"
            endIcon="caret-down"
          >
            {userLabel}
          </Button>
        </Popover>
      </NavbarGroup>
    </Navbar>
  );
};

export const BlueprintWorkspaceShell = ({
  nav,
  content,
}: {
  nav: ReactNode;
  content: ReactNode;
}) => {
  return (
    <WorkspaceShellProvider>
      <div className="idp-shell">
        {nav}
        <div className="idp-main">
          <WorkspaceTopBar />
          <div className="idp-canvas">{content}</div>
        </div>
        <OmnibarSearch />
      </div>
    </WorkspaceShellProvider>
  );
};

export const workspaceLayoutOverride = appPlugin
  .getExtension('app/layout')
  .override({
    factory(_originalFactory, { inputs }) {
      return [
        coreExtensionData.reactElement(
          <BlueprintWorkspaceShell
            nav={inputs.nav.get(coreExtensionData.reactElement)}
            content={inputs.content.get(coreExtensionData.reactElement)}
          />,
        ),
      ];
    },
  });
