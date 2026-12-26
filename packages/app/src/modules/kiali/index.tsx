import { Icon } from '@blueprintjs/core';
import {
  createFrontendPlugin,
  createRouteRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';

export const kialiPageRouteRef = createRouteRef();

const kialiPage = PageBlueprint.make({
  params: {
    path: '/tools/kiali',
    title: 'Kiali',
    icon: <Icon icon="graph" />,
    routeRef: kialiPageRouteRef,
    loader: () => import('./KialiPage').then(m => <m.KialiPage />),
  },
});

export const kialiModule = createFrontendPlugin({
  pluginId: 'kiali',
  routes: {
    root: kialiPageRouteRef,
  },
  extensions: [kialiPage],
});
