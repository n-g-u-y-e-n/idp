import { ReactNode } from 'react';
import {
  Sidebar,
  SidebarDivider,
  SidebarGroup,
  SidebarItem,
  SidebarScrollWrapper,
  SidebarSpace,
  useSidebarOpenState,
} from '@backstage/core-components';
import { identityApiRef, useApi } from '@backstage/core-plugin-api';
import {
  NavContentBlueprint,
  NavContentNavItem,
} from '@backstage/plugin-app-react';
import { BasicPermission, createPermission } from '@backstage/plugin-permission-common';
import { usePermission } from '@backstage/plugin-permission-react';
import { NotificationsSidebarItem } from '@backstage/plugin-notifications';
import { SidebarSearchModal } from '@backstage/plugin-search';
import { makeStyles, Typography } from '@material-ui/core';
import BuildIcon from '@material-ui/icons/Build';
import ExitToAppIcon from '@material-ui/icons/ExitToApp';
import GavelIcon from '@material-ui/icons/Gavel';
import HistoryIcon from '@material-ui/icons/History';
import MenuIcon from '@material-ui/icons/Menu';
import SearchIcon from '@material-ui/icons/Search';
import SettingsIcon from '@material-ui/icons/Settings';
import { SidebarCollapsibleSection } from './SidebarCollapsibleSection';
import { SidebarLogo } from './SidebarLogo';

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

const useSidebarSectionStyles = makeStyles(theme => ({
  sectionHeader: {
    padding: '8px 20px 4px',
    fontSize: '0.68rem',
    fontWeight: 700,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: theme.palette.text.secondary,
  },
}));

const SidebarSectionLabel = ({ label }: { label: string }) => {
  const classes = useSidebarSectionStyles();
  const { isOpen } = useSidebarOpenState();
  if (!isOpen) return null;
  return (
    <Typography component="div" className={classes.sectionHeader}>
      {label}
    </Typography>
  );
};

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

const SignOutSidebarItem = () => {
  const identityApi = useApi(identityApiRef);
  return (
    <SidebarItem
      icon={ExitToAppIcon}
      text="Sign Out"
      onClick={() => {
        identityApi.signOut().catch(() => undefined);
      }}
    />
  );
};

const TOOL_NAV_ITEM_IDS = [
  'page:vault',
  'page:grafana',
  'page:ops-integrations/defectdojo',
  'page:dev-toolbox',
  'page:explore',
];

export const SidebarContent = NavContentBlueprint.make({
  params: {
    component: ({ navItems }) => {
      const toolItems = TOOL_NAV_ITEM_IDS.map(id => navItems.take(id)).filter(
        (item): item is NavContentNavItem => Boolean(item),
      );

      const governanceItem = navItems.take('page:org-governance');
      const k8sExplorerItem = navItems.take('page:uat-k8s-ops');
      const opsItem = navItems.take('page:ops-integrations');

      const nav = navItems.withComponent(item => {
        const text =
          item.title === 'Register Existing Component'
            ? 'Register'
            : item.title;
        return (
          <SidebarItem icon={() => item.icon} to={item.href} text={text} />
        );
      });

      // Consumed by dedicated widgets or footer groups
      nav.take('page:search');
      nav.take('page:notifications');
      nav.take('page:app-visualizer');
      const connectionsNode = nav.take('page:user-connections');
      nav.take('page:user-settings');

      return (
        <Sidebar>
          <SidebarLogo />
          <SidebarGroup label="Search" icon={<SearchIcon />} to="/search">
            <SidebarSearchModal />
          </SidebarGroup>
          <SidebarDivider />

          {/* Primary OpenChoreo-style developer workspace links */}
          <SidebarGroup label="Navigation" icon={<MenuIcon />}>
            {nav.take('page:home')}
            {nav.take('page:catalog')}
            {nav.take('page:api-docs')}
            {nav.take('page:squad-hub')}
            {nav.take('page:techdocs')}
            {nav.take('page:scaffolder')}
          </SidebarGroup>

          <SidebarDivider />
          <SidebarSectionLabel label="Platform" />
          <SidebarScrollWrapper>
            <PermissionGatedNavItem permission={rbacReadPermission}>
              {governanceItem ? (
                <SidebarItem
                  icon={() => governanceItem.icon}
                  to={governanceItem.href}
                  text="Governance & RBAC"
                />
              ) : (
                <SidebarItem
                  icon={GavelIcon}
                  to="/governance"
                  text="Governance & RBAC"
                />
              )}
            </PermissionGatedNavItem>

            {k8sExplorerItem && (
              <PermissionGatedNavItem permission={uatK8sReadPerm}>
                <SidebarItem
                  icon={() => k8sExplorerItem.icon}
                  to={k8sExplorerItem.href}
                  text="K8s Explorer"
                />
              </PermissionGatedNavItem>
            )}

            {opsItem && (
              <PermissionGatedNavItem permission={opsIntegrationsReadPerm}>
                <SidebarItem
                  icon={() => opsItem.icon}
                  to={opsItem.href}
                  text="Operations"
                />
              </PermissionGatedNavItem>
            )}

            <PermissionGatedNavItem permission={auditReadPermission}>
              <SidebarItem
                icon={HistoryIcon}
                to="/governance?tab=audit"
                text="Audit Logs"
              />
            </PermissionGatedNavItem>

            <SidebarCollapsibleSection
              label="Tools"
              icon={BuildIcon}
              items={toolItems}
              defaultExpanded={false}
            />
            {nav.rest({ sortBy: 'title' })}
          </SidebarScrollWrapper>

          <SidebarSpace />
          <SidebarDivider />
          <NotificationsSidebarItem />
          {connectionsNode}
          <SidebarItem icon={SettingsIcon} to="/settings" text="Settings" />
          <SignOutSidebarItem />
        </Sidebar>
      );
    },
  },
});
