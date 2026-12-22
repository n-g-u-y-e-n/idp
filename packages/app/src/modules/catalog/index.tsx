import CategoryIcon from '@material-ui/icons/Category';
import { createFrontendModule } from '@backstage/frontend-plugin-api';
import catalogPlugin from '@backstage/plugin-catalog/alpha';

const openChoreoCatalogIndexPage = catalogPlugin
  .getExtension('page:catalog')
  .override({
    params: {
      path: '/catalog',
      title: 'Catalog',
      icon: <CategoryIcon fontSize="inherit" />,
      routeRef: catalogPlugin.routes.catalogIndex,
      loader: () =>
        import('./OpenChoreoCatalogPage').then(m => (
          <m.OpenChoreoCatalogPage />
        )),
    },
  });

export const openChoreoCatalogModule = createFrontendModule({
  pluginId: 'catalog',
  extensions: [openChoreoCatalogIndexPage],
});
