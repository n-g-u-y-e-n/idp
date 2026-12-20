import { createFrontendModule } from '@backstage/frontend-plugin-api';
import { HomePageWidgetBlueprint } from '@backstage/plugin-home-react/alpha';
import { MarkdownContent } from '@backstage/core-components';

const content = `
- [Software Catalog](/) — Services, APIs, and systems
- [Squad Hub](/squads) — Teams, owned services, and DORA metrics
- [K8s & Argo CD](/k8s-explorer) — Workloads, clusters, and GitOps sync
- [Operations](/operations) — DORA, security findings, logs, and Redis
- [Connections](/connections) — Personal GitLab, Jira, Argo CD, and Jenkins tokens
- [Create](/create) — Scaffold new services from templates
`;

const gettingStartedWidget = HomePageWidgetBlueprint.make({
  name: 'getting-started',
  params: {
    name: 'GettingStarted',
    title: 'Quick Links',
    description: 'Jump to key areas of the portal',
    components: async () => ({
      Content: () => <MarkdownContent content={content} />,
    }),
  },
});

export const homeModule = createFrontendModule({
  pluginId: 'home',
  extensions: [gettingStartedWidget],
});
