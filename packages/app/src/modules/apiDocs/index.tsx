import ExtensionIcon from '@material-ui/icons/Extension';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import apiDocsPlugin from '@backstage/plugin-api-docs/alpha';

const openChoreoApiExplorerPage = apiDocsPlugin
  .getExtension('page:api-docs')
  .override({
    params: {
      path: '/api-docs',
      title: 'APIs',
      icon: <ExtensionIcon fontSize="inherit" />,
      routeRef: apiDocsPlugin.routes.root,
      loader: () =>
        import('./OpenChoreoApiHubPage').then(m => (
          <m.OpenChoreoApiHubPage />
        )),
    },
  });

export const openChoreoApiDocsModule = createFrontendModule({
  pluginId: 'api-docs',
  extensions: [openChoreoApiExplorerPage],
});
