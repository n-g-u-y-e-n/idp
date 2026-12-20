import BuildIcon from '@material-ui/icons/Build';
import {
  ApiBlueprint,
  createFrontendPlugin,
  createRouteRef,
  discoveryApiRef,
  fetchApiRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';
import { opsIntegrationsApiRef, OpsIntegrationsClient } from './api';

export const operationsRouteRef = createRouteRef();

const opsApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
      api: opsIntegrationsApiRef,
      deps: {
        discoveryApi: discoveryApiRef,
        fetchApi: fetchApiRef,
      },
      factory: ({ discoveryApi, fetchApi }) =>
        new OpsIntegrationsClient({ discoveryApi, fetchApi }),
    }),
});

const opsPage = PageBlueprint.make({
  params: {
    path: '/operations',
    title: 'Operations',
    icon: <BuildIcon />,
    routeRef: operationsRouteRef,
    loader: () =>
      import('./OperationsHubPage').then(m => <m.OperationsHubPage />),
  },
});

export const opsIntegrationsPlugin = createFrontendPlugin({
  pluginId: 'ops-integrations',
  routes: {
    root: operationsRouteRef,
  },
  extensions: [opsApi, opsPage],
});

export default opsIntegrationsPlugin;
