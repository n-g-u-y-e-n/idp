import { Fragment } from 'react';
import { HomePageLayoutProps } from '@backstage/plugin-home-react/alpha';

export const PortalHomePageLayout = (props: HomePageLayoutProps) => {
  const { widgets } = props;

  return (
    <div className="idp-page">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {widgets.map((widget, index) => (
          <Fragment key={widget.name ?? index}>{widget.component}</Fragment>
        ))}
      </div>
    </div>
  );
};
