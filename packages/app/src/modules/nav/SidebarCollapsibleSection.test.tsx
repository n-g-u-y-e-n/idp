import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderInTestApp } from '@backstage/frontend-test-utils';
import BuildIcon from '@material-ui/icons/Build';
import LockIcon from '@material-ui/icons/Lock';
import SecurityIcon from '@material-ui/icons/Security';
import { SidebarOpenStateProvider } from '@backstage/core-components';
import { NavContentNavItem } from '@backstage/plugin-app-react';
import { SidebarCollapsibleSection } from './SidebarCollapsibleSection';

const mockItems: NavContentNavItem[] = [
  {
    node: { spec: { id: 'page:vault' } } as any,
    href: '/tools/vault',
    title: 'Vault',
    icon: <LockIcon />,
    routeRef: {} as any,
  },
  {
    node: { spec: { id: 'page:ops-integrations/defectdojo' } } as any,
    href: '/tools/defectdojo',
    title: 'DefectDojo',
    icon: <SecurityIcon />,
    routeRef: {} as any,
  },
];

describe('SidebarCollapsibleSection', () => {
  it('toggles nested tool links inline when clicked', async () => {
    renderInTestApp(
      <SidebarOpenStateProvider value={{ isOpen: true, setOpen: jest.fn() }}>
        <SidebarCollapsibleSection
          label="Tools"
          icon={BuildIcon}
          items={mockItems}
          defaultExpanded={false}
        />
      </SidebarOpenStateProvider>,
      { initialRouteEntries: ['/'] },
    );

    expect(screen.getByText('Tools')).toBeInTheDocument();
    expect(screen.queryByText('Vault')).not.toBeInTheDocument();
    expect(screen.queryByText('DefectDojo')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));

    expect(await screen.findByText('Vault')).toBeInTheDocument();
    expect(screen.getByText('DefectDojo')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));

    await waitFor(() => {
      expect(screen.queryByText('Vault')).not.toBeInTheDocument();
    });
  });

  it('auto-expands when a child route is active', () => {
    renderInTestApp(
      <SidebarOpenStateProvider value={{ isOpen: true, setOpen: jest.fn() }}>
        <SidebarCollapsibleSection
          label="Tools"
          icon={BuildIcon}
          items={mockItems}
          defaultExpanded={false}
        />
      </SidebarOpenStateProvider>,
      { initialRouteEntries: ['/tools/defectdojo'] },
    );

    expect(screen.getByText('Vault')).toBeInTheDocument();
    expect(screen.getByText('DefectDojo')).toBeInTheDocument();
  });

  it('opens the sidebar when clicked while sidebar is collapsed', () => {
    const setOpen = jest.fn();
    renderInTestApp(
      <SidebarOpenStateProvider value={{ isOpen: false, setOpen }}>
        <SidebarCollapsibleSection
          label="Tools"
          icon={BuildIcon}
          items={mockItems}
          defaultExpanded={false}
        />
      </SidebarOpenStateProvider>,
      { initialRouteEntries: ['/'] },
    );

    expect(screen.queryByText('Vault')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tools' }));
    expect(setOpen).toHaveBeenCalledWith(true);
  });
});
