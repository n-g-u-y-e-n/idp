import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';

export interface NavRouteDescriptor {
  id: string;
  title: string;
  href: string;
  section: string;
}

interface WorkspaceShellContextValue {
  collapsed: boolean;
  toggleCollapsed: () => void;
  omnibarOpen: boolean;
  setOmnibarOpen: (open: boolean) => void;
  navRoutes: NavRouteDescriptor[];
  setNavRoutes: (routes: NavRouteDescriptor[]) => void;
}

const STORAGE_KEY = 'idp.shell.sidebarCollapsed';

const WorkspaceShellContext = createContext<WorkspaceShellContextValue>({
  collapsed: false,
  toggleCollapsed: () => undefined,
  omnibarOpen: false,
  setOmnibarOpen: () => undefined,
  navRoutes: [],
  setNavRoutes: () => undefined,
});

export const WorkspaceShellProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [omnibarOpen, setOmnibarOpen] = useState(false);
  const [navRoutes, setNavRoutesState] = useState<NavRouteDescriptor[]>([]);

  const setNavRoutes = useCallback((next: NavRouteDescriptor[]) => {
    setNavRoutesState(prev => {
      if (
        prev.length === next.length &&
        prev.every(
          (item, i) =>
            item.id === next[i].id &&
            item.title === next[i].title &&
            item.href === next[i].href &&
            item.section === next[i].section,
        )
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed(prev => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      collapsed,
      toggleCollapsed,
      omnibarOpen,
      setOmnibarOpen,
      navRoutes,
      setNavRoutes,
    }),
    [collapsed, toggleCollapsed, omnibarOpen, navRoutes, setNavRoutes],
  );

  return (
    <WorkspaceShellContext.Provider value={value}>
      {children}
    </WorkspaceShellContext.Provider>
  );
};

export function useWorkspaceShell(): WorkspaceShellContextValue {
  return useContext(WorkspaceShellContext);
}
