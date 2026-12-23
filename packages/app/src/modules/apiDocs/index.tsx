import { Icon } from '@blueprintjs/core';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import apiDocsPlugin from '@backstage/plugin-api-docs/alpha';

const blueprintApiExplorerPage = apiDocsPlugin
  .getExtension('page:api-docs')
  .override({
    params: {
      path: '/api-docs',
      title: 'APIs',
      icon: <Icon icon="code" />,
      routeRef: apiDocsPlugin.routes.root,
      loader: () =>
        import('./BlueprintApiHubPage').then(m => <m.BlueprintApiHubPage />),
    },
  });

export const blueprintApiDocsModule = createFrontendModule({
  pluginId: 'api-docs',
  extensions: [blueprintApiExplorerPage],
});
