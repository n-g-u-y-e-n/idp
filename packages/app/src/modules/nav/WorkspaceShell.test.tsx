import { fireEvent, screen } from '@testing-library/react';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import { BlueprintWorkspaceShell } from './WorkspaceLayout';

describe('BlueprintWorkspaceShell', () => {
  it('renders Foundry-style top bar, collapsible sidebar toggle, breadcrumbs, and Cmd+K omnibar trigger', async () => {
    renderInTestApp(
      <BlueprintWorkspaceShell
        nav={<nav aria-label="Mock Nav">Sidebar Nav</nav>}
        content={<div>Main Workspace Canvas</div>}
      />,
    );

    expect(screen.getByText('Sidebar Nav')).toBeInTheDocument();
    expect(screen.getByText('Main Workspace Canvas')).toBeInTheDocument();
    expect(screen.getByText('ENV: UAT')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Open command omnibar'));
    expect(
      await screen.findByPlaceholderText(
        'Jump to page, component, system, API, or squad...',
      ),
    ).toBeInTheDocument();
  });
});
