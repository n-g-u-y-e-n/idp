import { createApp } from '@backstage/frontend-defaults';
import catalogPlugin from '@backstage/plugin-catalog/alpha';
import jenkinsPlugin from '@backstage-community/plugin-jenkins/alpha';
import vaultPlugin from '@backstage-community/plugin-vault/alpha';
import grafanaPlugin from '@backstage-community/plugin-grafana/alpha';
import explorePlugin from '@backstage-community/plugin-explore/alpha';
import opsIntegrationsPlugin from '@internal/plugin-ops-integrations';
import devToolboxPlugin from '@internal/plugin-dev-toolbox';
import { navModule } from './modules/nav';
import { homeModule } from './modules/home';
import { argocdModule } from './modules/argocd';

export default createApp({
  features: [
    catalogPlugin,
    jenkinsPlugin,
    vaultPlugin,
    grafanaPlugin,
    explorePlugin,
    opsIntegrationsPlugin,
    devToolboxPlugin,
    argocdModule,
    navModule,
    homeModule,
  ],
});
