import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { SidebarContent } from './Sidebar';
import { workspaceLayoutOverride } from './WorkspaceLayout';

export const navModule = createFrontendModule({
  pluginId: 'app',
  extensions: [workspaceLayoutOverride, SidebarContent],
});
