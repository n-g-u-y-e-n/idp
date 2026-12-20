import LockIcon from '@material-ui/icons/Lock';
import {
  createFrontendModule,
  createRouteRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';

export const vaultPageRouteRef = createRouteRef();

const vaultPage = PageBlueprint.make({
  params: {
    path: '/tools/vault',
    title: 'Vault',
    icon: <LockIcon />,
    routeRef: vaultPageRouteRef,
    loader: () => import('./VaultPage').then(m => <m.VaultPage />),
  },
});

export const vaultModule = createFrontendModule({
  pluginId: 'vault',
  extensions: [vaultPage],
});
