import CodeIcon from '@material-ui/icons/Code';
import {
  createFrontendPlugin,
  createRouteRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';

export const toolboxRouteRef = createRouteRef();

const toolboxPage = PageBlueprint.make({
  params: {
    path: '/toolbox',
    title: 'Dev Toolbox',
    icon: <CodeIcon />,
    routeRef: toolboxRouteRef,
    loader: () =>
      import('./DevToolboxPage').then(m => <m.DevToolboxPage />),
  },
});

export const devToolboxPlugin = createFrontendPlugin({
  pluginId: 'dev-toolbox',
  routes: {
    root: toolboxRouteRef,
  },
  extensions: [toolboxPage],
});

export default devToolboxPlugin;
