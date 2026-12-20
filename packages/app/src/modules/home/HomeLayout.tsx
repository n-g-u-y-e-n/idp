import { Fragment, useMemo } from 'react';
import { Content, Header, Page } from '@backstage/core-components';
import { CustomHomepageGrid, WelcomeTitle } from '@backstage/plugin-home';
import { HomePageLayoutProps } from '@backstage/plugin-home-react/alpha';

export const PortalHomePageLayout = (props: HomePageLayoutProps) => {
  const { widgets, defaultConfig } = props;

  const gridConfig = useMemo(
    () =>
      defaultConfig?.map(item => ({
        component: item.component,
        x: item.column,
        y: item.row,
        width: item.width,
        height: item.height,
        movable: item.movable,
        deletable: item.deletable,
        resizable: item.resizable,
      })),
    [defaultConfig],
  );

  return (
    <Page themeId="home">
      <Header
        title={<WelcomeTitle language={['English']} />}
        pageTitleOverride="Home"
        subtitle="Jira Worklog & Personal Activity"
      />
      <Content>
        <CustomHomepageGrid config={gridConfig}>
          {widgets.map((widget, index) => (
            <Fragment key={widget.name ?? index}>{widget.component}</Fragment>
          ))}
        </CustomHomepageGrid>
      </Content>
    </Page>
  );
};
