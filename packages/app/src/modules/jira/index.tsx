import { Icon } from '@blueprintjs/core';
import {
  createFrontendPlugin,
  createRouteRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';

export const jiraPageRouteRef = createRouteRef();

const jiraPage = PageBlueprint.make({
  params: {
    path: '/tools/jira',
    title: 'Jira',
    icon: <Icon icon="projects" />,
    routeRef: jiraPageRouteRef,
    loader: () => import('./JiraPage').then(m => <m.JiraPage />),
  },
});

export const jiraModule = createFrontendPlugin({
  pluginId: 'jira',
  routes: {
    root: jiraPageRouteRef,
  },
  extensions: [jiraPage],
});
