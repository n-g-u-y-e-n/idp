import { createApp } from '@backstage/frontend-defaults';
import catalogPlugin from '@backstage/plugin-catalog/alpha';
import jenkinsPlugin from '@backstage-community/plugin-jenkins/alpha';
import vaultPlugin from '@backstage-community/plugin-vault/alpha';
import grafanaPlugin from '@backstage-community/plugin-grafana/alpha';
import explorePlugin from '@backstage-community/plugin-explore/alpha';
import opsIntegrationsPlugin from '@internal/plugin-ops-integrations';
import orgGovernancePlugin from '@internal/plugin-org-governance';
import devToolboxPlugin from '@internal/plugin-dev-toolbox';
import uatK8sOpsPlugin from '@internal/plugin-uat-k8s-ops';
import squadHubPlugin from '@internal/plugin-squad-hub';
import userConnectionsPlugin from '@internal/plugin-user-connections';
import { authModule } from './modules/auth';
import { navModule } from './modules/nav';
import { homeModule } from './modules/home';
import { argocdModule } from './modules/argocd';
import { vaultModule } from './modules/vault';
import { grafanaModule } from './modules/grafana';
import { kialiModule } from './modules/kiali';
import { jiraModule } from './modules/jira';
import { themeModule } from './modules/theme';
import { diagnosticsModule } from './modules/diagnostics';
import { blueprintCatalogModule } from './modules/catalog';
import { blueprintApiDocsModule } from './modules/apiDocs';

export default createApp({
  features: [
    themeModule,
    diagnosticsModule,
    catalogPlugin,
    blueprintCatalogModule,
    blueprintApiDocsModule,
    jenkinsPlugin,
    vaultPlugin,
    grafanaPlugin,
    explorePlugin,
    opsIntegrationsPlugin,
    orgGovernancePlugin,
    devToolboxPlugin,
    uatK8sOpsPlugin,
    squadHubPlugin,
    userConnectionsPlugin,
    authModule,
    argocdModule,
    vaultModule,
    grafanaModule,
    kialiModule,
    jiraModule,
    navModule,
    homeModule,
  ],
});
