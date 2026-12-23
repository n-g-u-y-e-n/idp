import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { SidebarContent } from './Sidebar';
import { workspaceLayoutOverride } from './WorkspaceLayout';
import { workspacePageLayoutOverride } from './WorkspacePageLayout';

export const navModule = createFrontendModule({
  pluginId: 'app',
  extensions: [
    workspaceLayoutOverride,
    workspacePageLayoutOverride,
    SidebarContent,
  ],
});
