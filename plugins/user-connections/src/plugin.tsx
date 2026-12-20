import VpnKeyIcon from '@material-ui/icons/VpnKey';
import {
  ApiBlueprint,
  createFrontendPlugin,
  createRouteRef,
  discoveryApiRef,
  fetchApiRef,
  PageBlueprint,
  SubPageBlueprint,
} from '@backstage/frontend-plugin-api';
import { userConnectionsApiRef, UserConnectionsClient } from './api';

export const userConnectionsRouteRef = createRouteRef();

const userConnectionsApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
      api: userConnectionsApiRef,
      deps: {
        discoveryApi: discoveryApiRef,
        fetchApi: fetchApiRef,
      },
      factory: ({ discoveryApi, fetchApi }) =>
        new UserConnectionsClient({ discoveryApi, fetchApi }),
    }),
});

const userConnectionsPage = PageBlueprint.make({
  params: {
    path: '/connections',
    title: 'Connections',
    icon: <VpnKeyIcon />,
    routeRef: userConnectionsRouteRef,
    loader: () =>
      import('./UserConnectionsPage').then(m => <m.UserConnectionsPage />),
  },
});

const settingsConnectionsTab = SubPageBlueprint.make({
  name: 'connections',
  attachTo: { id: 'page:user-settings', input: 'pages' },
  params: {
    path: 'connections',
    title: 'Connections',
    loader: () =>
      import('./UserConnectionsPage').then(m => (
        <m.UserConnectionsSettingsTab />
      )),
  },
});

export const userConnectionsPlugin = createFrontendPlugin({
  pluginId: 'user-connections',
  routes: {
    root: userConnectionsRouteRef,
  },
  extensions: [userConnectionsApi, userConnectionsPage, settingsConnectionsTab],
});

export default userConnectionsPlugin;
