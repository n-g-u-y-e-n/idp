import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconName, MenuItem, Tag } from '@blueprintjs/core';
import { ItemPredicate, ItemRenderer, Omnibar } from '@blueprintjs/select';
import { Entity } from '@backstage/catalog-model';
import { useApiHolder } from '@backstage/frontend-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { useWorkspaceShell } from './WorkspaceShellContext';

interface CommandItem {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  href: string;
  icon: IconName;
}

const STATIC_QUICK_ROUTES: CommandItem[] = [
  {
    id: 'route:home',
    title: 'Home Dashboard',
    subtitle: 'Personal Jira worklogs & activity',
    category: 'Workspace',
    href: '/',
    icon: 'home',
  },
  {
    id: 'route:catalog',
    title: 'Software Catalog',
    subtitle: 'Components, systems, domains & resources',
    category: 'Workspace',
    href: '/catalog',
    icon: 'cube',
  },
  {
    id: 'route:systems',
    title: 'Systems Architecture View',
    subtitle: 'Browse 84 information systems',
    category: 'Workspace',
    href: '/catalog?view=systems',
    icon: 'diagram-tree',
  },
  {
    id: 'route:api-docs',
    title: 'API Hub',
    subtitle: 'OpenAPI, gRPC, GraphQL & AsyncAPI specs',
    category: 'Workspace',
    href: '/api-docs',
    icon: ' code-block' as IconName,
  },
  {
    id: 'route:squads',
    title: 'Org & Squads',
    subtitle:
      'Ultorg relational matrix: functional divisions, vertical squads, systems & project ownership',
    category: 'Workspace',
    href: '/squads',
    icon: 'people',
  },
  {
    id: 'route:governance',
    title: 'Platform Governance & RBAC',
    subtitle: '2D permission matrix, governed K8s clusters, platform settings & audit',
    category: 'Platform',
    href: '/governance',
    icon: 'shield',
  },
  {
    id: 'route:audit',
    title: 'Platform Audit Logs',
    subtitle: 'Immutable governance & operational event log',
    category: 'Platform',
    href: '/governance?tab=audit',
    icon: 'history',
  },
  {
    id: 'route:uat-k8s',
    title: 'UAT Kubernetes Explorer',
    subtitle: 'Non-prod clusters, workloads & Argo CD sync',
    category: 'Operations',
    href: '/k8s-explorer',
    icon: 'cloud-server',
  },
  {
    id: 'route:ops',
    title: 'Operations Hub',
    subtitle: 'DORA metrics, security findings, logs & Redis',
    category: 'Operations',
    href: '/operations',
    icon: 'pulse',
  },
  {
    id: 'route:jira',
    title: 'Jira',
    subtitle: 'Sprint issues, personal worklogs & WireMock local integration',
    category: 'Tools',
    href: '/tools/jira',
    icon: 'projects',
  },
  {
    id: 'route:connections',
    title: 'Integration Connections',
    subtitle: 'Personal Jira, GitLab, Jenkins & SonarQube tokens',
    category: 'Settings',
    href: '/connections',
    icon: 'key',
  },
];

// Normalize icon fallback cleanly
STATIC_QUICK_ROUTES[3].icon = 'code';

function entityToCommandItem(entity: Entity): CommandItem {
  const kind = entity.kind.toLowerCase();
  const ns = entity.metadata.namespace ?? 'default';
  const name = entity.metadata.name;
  let icon: IconName = 'cube';
  if (kind === 'api') icon = 'code';
  else if (kind === 'system') icon = 'diagram-tree';
  else if (kind === 'domain') icon = 'globe-network';
  else if (kind === 'group') icon = 'people';
  else if (kind === 'user') icon = 'person';
  else if (kind === 'resource') icon = 'database';

  return {
    id: `entity:${kind}:${ns}/${name}`,
    title: entity.metadata.title || name,
    subtitle: entity.metadata.description || `${ns}/${name}`,
    category: entity.kind,
    href: `/catalog/${ns}/${kind}/${name}`,
    icon,
  };
}

const filterCommandItem: ItemPredicate<CommandItem> = (query, item) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${item.title} ${item.subtitle} ${item.category} ${item.href}`
    .toLowerCase()
    .includes(q);
};

export const OmnibarSearch = () => {
  const { omnibarOpen, setOmnibarOpen, navRoutes } = useWorkspaceShell();
  const navigate = useNavigate();
  const apiHolder = useApiHolder();
  const catalogApi = apiHolder.get(catalogApiRef);

  const [query, setQuery] = useState('');
  const [entityItems, setEntityItems] = useState<CommandItem[]>([]);
  const [loadedEntities, setLoadedEntities] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOmnibarOpen(!omnibarOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [omnibarOpen, setOmnibarOpen]);

  useEffect(() => {
    if (!omnibarOpen || loadedEntities || !catalogApi) {
      return undefined;
    }
    let cancelled = false;
    catalogApi
      .getEntities({
        fields: [
          'kind',
          'metadata.name',
          'metadata.namespace',
          'metadata.title',
          'metadata.description',
        ],
      })
      .then(res => {
        if (!cancelled) {
          setEntityItems(res.items.slice(0, 400).map(entityToCommandItem));
          setLoadedEntities(true);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadedEntities(true);
      });
    return () => {
      cancelled = true;
    };
  }, [omnibarOpen, loadedEntities, catalogApi]);

  const items = useMemo<CommandItem[]>(() => {
    const seenHrefs = new Set<string>();
    const combined: CommandItem[] = [];
    for (const item of STATIC_QUICK_ROUTES) {
      seenHrefs.add(item.href);
      combined.push(item);
    }
    for (const r of navRoutes) {
      if (!seenHrefs.has(r.href)) {
        seenHrefs.add(r.href);
        combined.push({
          id: `nav:${r.id}`,
          title: r.title,
          subtitle: r.href,
          category: r.section,
          href: r.href,
          icon: 'application',
        });
      }
    }
    return [...combined, ...entityItems];
  }, [navRoutes, entityItems]);

  const renderItem: ItemRenderer<CommandItem> = (
    item,
    { handleClick, handleFocus, modifiers },
  ) => {
    if (!modifiers.matchesPredicate) {
      return null;
    }
    return (
      <MenuItem
        key={item.id}
        active={modifiers.active}
        icon={item.icon}
        text={
          <span>
            <strong style={{ fontWeight: 600 }}>{item.title}</strong>
            <span
              style={{
                marginLeft: 8,
                color: 'var(--idp-fg-muted)',
                fontSize: 11.5,
              }}
            >
              {item.subtitle}
            </span>
          </span>
        }
        labelElement={
          <Tag minimal style={{ fontSize: 10 }}>
            {item.category}
          </Tag>
        }
        onClick={handleClick}
        onFocus={handleFocus}
        roleStructure="listoption"
      />
    );
  };

  return (
    <Omnibar<CommandItem>
      isOpen={omnibarOpen}
      items={items}
      query={query}
      onQueryChange={setQuery}
      itemPredicate={filterCommandItem}
      itemRenderer={renderItem}
      inputProps={{
        placeholder: 'Jump to page, component, system, API, or squad...',
        leftIcon: 'search',
      }}
      noResults={
        <MenuItem
          disabled
          text="No matching pages or catalog entities"
          roleStructure="listoption"
        />
      }
      onItemSelect={item => {
        setOmnibarOpen(false);
        setQuery('');
        navigate(item.href);
      }}
      onClose={() => {
        setOmnibarOpen(false);
      }}
      resetOnSelect
    />
  );
};
