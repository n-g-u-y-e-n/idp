import BuildIcon from '@material-ui/icons/Build';
import SecurityIcon from '@material-ui/icons/Security';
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
export const defectDojoRouteRef = createRouteRef();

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

const defectDojoPage = PageBlueprint.make({
  name: 'defectdojo',
  params: {
    path: '/tools/defectdojo',
    title: 'DefectDojo',
    icon: <SecurityIcon />,
    routeRef: defectDojoRouteRef,
    loader: () =>
      import('./DefectDojoPage').then(m => <m.DefectDojoPage />),
  },
});

export const opsIntegrationsPlugin = createFrontendPlugin({
  pluginId: 'ops-integrations',
  routes: {
    root: operationsRouteRef,
    defectDojo: defectDojoRouteRef,
  },
  extensions: [opsApi, opsPage, defectDojoPage],
});

export default opsIntegrationsPlugin;
