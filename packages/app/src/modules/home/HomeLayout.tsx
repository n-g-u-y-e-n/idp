import { Fragment } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Button, ButtonGroup, Tag } from '@blueprintjs/core';
import { HomePageLayoutProps } from '@backstage/plugin-home-react/alpha';

export const PortalHomePageLayout = (props: HomePageLayoutProps) => {
  const { widgets } = props;

  return (
    <div className="idp-page">
      <div className="idp-toolbar">
        <div className="idp-toolbar-left">
          <h1 className="idp-page-title">Operator Workspace</h1>
          <Tag minimal intent="primary">
            Personal Activity &amp; Quick Access
          </Tag>
        </div>
        <div className="idp-toolbar-right">
          <ButtonGroup size="small">
            <RouterLink to="/catalog" style={{ textDecoration: 'none' }}>
              <Button size="small" icon="cube" variant="outlined">
                Catalog
              </Button>
            </RouterLink>
            <RouterLink to="/api-docs" style={{ textDecoration: 'none' }}>
              <Button size="small" icon="code" variant="outlined">
                API Hub
              </Button>
            </RouterLink>
            <RouterLink to="/squads" style={{ textDecoration: 'none' }}>
              <Button size="small" icon="people" variant="outlined">
                Squads
              </Button>
            </RouterLink>
            <RouterLink to="/k8s-explorer" style={{ textDecoration: 'none' }}>
              <Button size="small" icon="cloud-server" variant="outlined">
                UAT K8s
              </Button>
            </RouterLink>
            <RouterLink to="/governance" style={{ textDecoration: 'none' }}>
              <Button size="small" icon="shield" variant="outlined">
                Governance
              </Button>
            </RouterLink>
          </ButtonGroup>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {widgets.map((widget, index) => (
          <Fragment key={widget.name ?? index}>{widget.component}</Fragment>
        ))}
      </div>
    </div>
  );
};
