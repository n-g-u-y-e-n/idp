import AssessmentIcon from '@material-ui/icons/Assessment';
import {
  createFrontendModule,
  createRouteRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';

export const grafanaPageRouteRef = createRouteRef();

const grafanaPage = PageBlueprint.make({
  params: {
    path: '/tools/grafana',
    title: 'Grafana',
    icon: <AssessmentIcon />,
    routeRef: grafanaPageRouteRef,
    loader: () => import('./GrafanaPage').then(m => <m.GrafanaPage />),
  },
});

export const grafanaModule = createFrontendModule({
  pluginId: 'grafana',
  extensions: [grafanaPage],
});
