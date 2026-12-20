import GroupWorkIcon from '@material-ui/icons/GroupWork';
import {
  createFrontendPlugin,
  createRouteRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';

export const squadHubRouteRef = createRouteRef();

const squadHubPage = PageBlueprint.make({
  params: {
    path: '/squads',
    title: 'Squad Hub',
    icon: <GroupWorkIcon />,
    routeRef: squadHubRouteRef,
    loader: () => import('./SquadHubPage').then(m => <m.SquadHubPage />),
  },
});

export const squadHubPlugin = createFrontendPlugin({
  pluginId: 'squad-hub',
  routes: {
    root: squadHubRouteRef,
  },
  extensions: [squadHubPage],
});

export default squadHubPlugin;
