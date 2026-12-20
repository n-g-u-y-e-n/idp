import { createFrontendModule } from '@backstage/frontend-plugin-api';
import {
  HomePageLayoutBlueprint,
  HomePageWidgetBlueprint,
} from '@backstage/plugin-home-react/alpha';

const portalHomeLayout = HomePageLayoutBlueprint.make({
  params: {
    loader: async () => {
      const { PortalHomePageLayout } = await import('./HomeLayout');
      return PortalHomePageLayout;
    },
  },
});

const jiraWorklogWidget = HomePageWidgetBlueprint.make({
  name: 'jira-worklog-stats',
  params: {
    name: 'JiraWorklogStats',
    title: 'Jira Worklog & Stats',
    description: 'Personal Jira worklog hours, daily activity, and assigned issues',
    layout: {
      width: { defaultColumns: 12, minColumns: 6 },
      height: { defaultRows: 12, minRows: 8 },
    },
    components: async () => {
      const { JiraWorklogWidget } = await import('./JiraWorklogWidget');
      return { Content: JiraWorklogWidget };
    },
  },
});

export const homeModule = createFrontendModule({
  pluginId: 'home',
  extensions: [portalHomeLayout, jiraWorklogWidget],
});
