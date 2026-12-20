import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { EntityContentBlueprint } from '@backstage/plugin-catalog-react/alpha';
import {
  ArgocdDeploymentLifecycle,
  isArgocdConfigured,
} from '@backstage-community/plugin-redhat-argocd';

const entityArgoCdContent = EntityContentBlueprint.make({
  name: 'argocd',
  params: {
    path: '/argocd',
    title: 'Argo CD',
    filter: entity => isArgocdConfigured(entity),
    loader: async () => <ArgocdDeploymentLifecycle />,
  },
});

export const argocdModule = createFrontendModule({
  pluginId: 'catalog',
  extensions: [entityArgoCdContent],
});
