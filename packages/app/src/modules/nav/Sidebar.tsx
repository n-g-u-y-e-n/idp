import {
  Sidebar,
  SidebarDivider,
  SidebarGroup,
  SidebarItem,
  SidebarScrollWrapper,
  SidebarSpace,
} from '@backstage/core-components';
import {
  NavContentBlueprint,
  NavContentNavItem,
} from '@backstage/plugin-app-react';
import { SidebarLogo } from './SidebarLogo';
import { SidebarCollapsibleSection } from './SidebarCollapsibleSection';
import BuildIcon from '@material-ui/icons/Build';
import MenuIcon from '@material-ui/icons/Menu';
import SearchIcon from '@material-ui/icons/Search';
import { SidebarSearchModal } from '@backstage/plugin-search';
import { UserSettingsSignInAvatar } from '@backstage/plugin-user-settings';
import { NotificationsSidebarItem } from '@backstage/plugin-notifications';

const TOOL_NAV_ITEM_IDS = [
  'page:vault',
  'page:grafana',
  'page:ops-integrations/defectdojo',
  'page:uat-k8s-ops',
  'page:ops-integrations',
  'page:dev-toolbox',
  'page:explore',
];

export const SidebarContent = NavContentBlueprint.make({
  params: {
    component: ({ navItems }) => {
      // Take tool items before binding withComponent so they only appear under Tools
      const toolItems = TOOL_NAV_ITEM_IDS.map(id => navItems.take(id)).filter(
        (item): item is NavContentNavItem => Boolean(item),
      );

      const nav = navItems.withComponent(item => {
        const text =
          item.title === 'Register Existing Component'
            ? 'Register Component'
            : item.title;
        return <SidebarItem icon={() => item.icon} to={item.href} text={text} />;
      });

      // Handled via dedicated sidebar widgets
      nav.take('page:search');
      nav.take('page:notifications');

      return (
        <Sidebar>
          <SidebarLogo />
          <SidebarGroup label="Search" icon={<SearchIcon />} to="/search">
            <SidebarSearchModal />
          </SidebarGroup>
          <SidebarDivider />
          <SidebarGroup label="Platform" icon={<MenuIcon />}>
            {nav.take('page:home')}
            {nav.take('page:squad-hub')}
            {nav.take('page:catalog')}
            {nav.take('page:api-docs')}
            {nav.take('page:techdocs')}
            {nav.take('page:scaffolder')}
            <SidebarDivider />
            <SidebarScrollWrapper>
              <SidebarCollapsibleSection
                label="Tools"
                icon={BuildIcon}
                items={toolItems}
                defaultExpanded
              />
              {nav.rest({ sortBy: 'title' })}
            </SidebarScrollWrapper>
          </SidebarGroup>
          <SidebarSpace />
          <SidebarDivider />
          <NotificationsSidebarItem />
          <SidebarDivider />
          <SidebarGroup
            label="Profile & Settings"
            icon={<UserSettingsSignInAvatar />}
            to="/settings"
          >
            {nav.take('page:user-connections')}
            {nav.take('page:app-visualizer')}
            {nav.take('page:user-settings')}
          </SidebarGroup>
        </Sidebar>
      );
    },
  },
});
