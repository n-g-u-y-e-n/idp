import { Icon } from '@blueprintjs/core';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import catalogPlugin from '@backstage/plugin-catalog/alpha';
import {
  blueprintEntityContentLayout,
  blueprintEntityHeaderLayout,
} from './BlueprintEntityChrome';

const blueprintCatalogIndexPage = catalogPlugin
  .getExtension('page:catalog')
  .override({
    params: {
      path: '/catalog',
      title: 'Catalog',
      icon: <Icon icon="cube" />,
      routeRef: catalogPlugin.routes.catalogIndex,
      loader: () =>
        import('./BlueprintCatalogPage').then(m => <m.BlueprintCatalogPage />),
    },
  });

export const blueprintCatalogModule = createFrontendModule({
  pluginId: 'catalog',
  extensions: [
    blueprintCatalogIndexPage,
    blueprintEntityHeaderLayout,
    blueprintEntityContentLayout,
  ],
});
