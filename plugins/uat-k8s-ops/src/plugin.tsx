import CloudQueueIcon from '@material-ui/icons/CloudQueue';
import {
  ApiBlueprint,
  createFrontendPlugin,
  createRouteRef,
  discoveryApiRef,
  fetchApiRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';
import { uatK8sOpsApiRef, UatK8sOpsClient } from './api';

export const uatK8sOpsRouteRef = createRouteRef();

const uatK8sOpsApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
      api: uatK8sOpsApiRef,
      deps: {
        discoveryApi: discoveryApiRef,
        fetchApi: fetchApiRef,
      },
      factory: ({ discoveryApi, fetchApi }) =>
        new UatK8sOpsClient({ discoveryApi, fetchApi }),
    }),
});

const uatK8sExplorerPage = PageBlueprint.make({
  params: {
    path: '/k8s-explorer',
    title: 'K8s & Argo CD',
    icon: <CloudQueueIcon />,
    routeRef: uatK8sOpsRouteRef,
    loader: () =>
      import('./UatK8sExplorerPage').then(m => <m.UatK8sExplorerPage />),
  },
});

export const uatK8sOpsPlugin = createFrontendPlugin({
  pluginId: 'uat-k8s-ops',
  routes: {
    root: uatK8sOpsRouteRef,
  },
  extensions: [uatK8sOpsApi, uatK8sExplorerPage],
});

export default uatK8sOpsPlugin;
