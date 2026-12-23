import { fireEvent, screen } from '@testing-library/react';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import {
  BlueprintWorkspaceShell,
  getCommandShortcutLabel,
} from './WorkspaceLayout';
import { WorkspacePageLayout } from './WorkspacePageLayout';

describe('BlueprintWorkspaceShell', () => {
  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(
    window.navigator,
    'platform',
  );

  afterEach(() => {
    if (originalPlatformDescriptor) {
      Object.defineProperty(
        window.navigator,
        'platform',
        originalPlatformDescriptor,
      );
    }
  });

  it('renders a decluttered top bar without ENV badge and opens the omnibar', async () => {
    renderInTestApp(
      <BlueprintWorkspaceShell
        nav={<nav aria-label="Mock Nav">Sidebar Nav</nav>}
        content={<div>Main Workspace Canvas</div>}
      />,
    );

    expect(screen.getByText('Sidebar Nav')).toBeInTheDocument();
    expect(screen.getByText('Main Workspace Canvas')).toBeInTheDocument();
    expect(screen.queryByText(/ENV:/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/Open command omnibar/i));
    expect(
      await screen.findByPlaceholderText(
        'Jump to page, component, system, API, or squad...',
      ),
    ).toBeInTheDocument();
  });

  it('displays Ctrl+K on Windows and ⌘K on macOS', () => {
    Object.defineProperty(window.navigator, 'platform', {
      configurable: true,
      value: 'Win32',
    });
    expect(getCommandShortcutLabel()).toBe('Ctrl+K');

    Object.defineProperty(window.navigator, 'platform', {
      configurable: true,
      value: 'MacIntel',
    });
    expect(getCommandShortcutLabel()).toBe('⌘K');
  });

  it('omits duplicate PageLayout headers when a page has no sub-page tabs or actions', () => {
    renderInTestApp(
      <WorkspacePageLayout title="DefectDojo">
        <div>DefectDojo Content</div>
      </WorkspacePageLayout>,
    );

    expect(screen.getByText('DefectDojo Content')).toBeInTheDocument();
    expect(screen.queryByText('DefectDojo')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('navigation', { name: 'Section tabs' }),
    ).not.toBeInTheDocument();
  });

  it('renders only a compact tab bar without a duplicate title for tabbed pages', () => {
    renderInTestApp(
      <WorkspacePageLayout
        title="Explore"
        tabs={[
          { id: 'domains', label: 'Domains', href: '/explore' },
          { id: 'tools', label: 'Tools', href: '/explore/tools' },
        ]}
      >
        <div>Explore Content</div>
      </WorkspacePageLayout>,
    );

    expect(screen.getByText('Explore Content')).toBeInTheDocument();
    expect(screen.queryByText('Explore')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Domains' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Tools' })).toBeInTheDocument();
  });
});
