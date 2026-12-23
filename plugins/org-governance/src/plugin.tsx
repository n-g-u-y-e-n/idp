import { Icon } from '@blueprintjs/core';
import {
  ApiBlueprint,
  createFrontendPlugin,
  createRouteRef,
  discoveryApiRef,
  fetchApiRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';
import { orgGovernanceApiRef, OrgGovernanceClient } from './api';

export const orgGovernanceRouteRef = createRouteRef();

const orgGovernanceApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
      api: orgGovernanceApiRef,
      deps: {
        discoveryApi: discoveryApiRef,
        fetchApi: fetchApiRef,
      },
      factory: ({ discoveryApi, fetchApi }) =>
        new OrgGovernanceClient({ discoveryApi, fetchApi }),
    }),
});

const orgGovernancePage = PageBlueprint.make({
  params: {
    path: '/governance',
    title: 'Governance & RBAC',
    icon: <Icon icon="shield" />,
    routeRef: orgGovernanceRouteRef,
    loader: () =>
      import('./OrgGovernancePage').then(m => <m.OrgGovernancePage />),
  },
});

export const orgGovernancePlugin = createFrontendPlugin({
  pluginId: 'org-governance',
  routes: {
    root: orgGovernanceRouteRef,
  },
  extensions: [orgGovernanceApi, orgGovernancePage],
});

export default orgGovernancePlugin;
