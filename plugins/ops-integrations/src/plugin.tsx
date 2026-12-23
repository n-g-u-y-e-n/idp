import { Icon } from '@blueprintjs/core';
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
    icon: <Icon icon="pulse" />,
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
    icon: <Icon icon="warning-sign" />,
    routeRef: defectDojoRouteRef,
    loader: () => import('./DefectDojoPage').then(m => <m.DefectDojoPage />),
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
