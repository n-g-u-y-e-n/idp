import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  Callout,
  CompoundTag,
  Intent,
  Menu,
  MenuItem,
  Popover,
  Tag,
  Tooltip,
} from '@blueprintjs/core';
import {
  useAsyncEntity,
  useStarredEntities,
} from '@backstage/plugin-catalog-react';
import {
  EntityContentLayoutBlueprint,
  EntityContentLayoutProps,
  EntityHeaderLayoutBlueprint,
  EntityHeaderLayoutProps,
} from '@backstage/plugin-catalog-react/alpha';

function stripRefPrefix(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^(group|user|system|domain|component|api|resource):default\//i, '')
    .replace(/^(group|user|system|domain|component|api|resource):/i, '');
}

export const BlueprintEntityHeader = ({
  tabs,
  activeTabId,
}: EntityHeaderLayoutProps) => {
  const { entity } = useAsyncEntity();
  const { isStarredEntity, toggleStarredEntity } = useStarredEntities();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const title = entity?.metadata.title || entity?.metadata.name || 'Entity';
  const kind = entity?.kind ?? 'Entity';
  const owner = stripRefPrefix(String(entity?.spec?.owner ?? ''));
  const system = stripRefPrefix(String(entity?.spec?.system ?? ''));
  const lifecycle = entity?.spec?.lifecycle
    ? String(entity.spec.lifecycle)
    : undefined;
  const provenance =
    entity?.metadata.annotations?.['idp.internal/provenance'] ?? 'governed';
  const starred = entity ? isStarredEntity(entity) : false;

  let provIntent: Intent = Intent.SUCCESS;
  if (provenance === 'claimed' || provenance === 'rule-matched') {
    provIntent = Intent.PRIMARY;
  } else if (provenance === 'observed') {
    provIntent = Intent.WARNING;
  }

  return (
    <div
      style={{
        background: 'var(--idp-bg-surface)',
        borderBottom: '1px solid var(--idp-border)',
        padding: '10px 18px 0',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 8,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <Tag intent="primary" minimal>
            {kind.toUpperCase()}
          </Tag>
          <h1 className="idp-page-title" style={{ fontSize: 16 }}>
            {title}
          </h1>
          {lifecycle && <Tag minimal>{lifecycle}</Tag>}
          <Tag minimal intent={provIntent}>
            {provenance}
          </Tag>
          {owner && (
            <RouterLink
              to={`/catalog/default/group/${encodeURIComponent(owner)}`}
              style={{ textDecoration: 'none' }}
            >
              <CompoundTag minimal leftContent="Owner">
                {owner}
              </CompoundTag>
            </RouterLink>
          )}
          {system && (
            <RouterLink
              to={`/catalog/default/system/${encodeURIComponent(system)}`}
              style={{ textDecoration: 'none' }}
            >
              <CompoundTag minimal leftContent="System">
                {system}
              </CompoundTag>
            </RouterLink>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {entity && (
            <Tooltip
              content={starred ? 'Remove from starred' : 'Star this entity'}
            >
              <Button
                size="small"
                variant="outlined"
                icon={starred ? 'star' : 'star-empty'}
                intent={starred ? 'warning' : 'none'}
                onClick={() => toggleStarredEntity(entity)}
              >
                {starred ? 'Starred' : 'Star'}
              </Button>
            </Tooltip>
          )}
          <Button
            size="small"
            variant="outlined"
            icon="code"
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              next.set('inspect', 'overview');
              setSearchParams(next);
            }}
          >
            Inspect YAML
          </Button>
        </div>
      </div>

      {entity?.metadata.description && (
        <div
          style={{
            fontSize: 12,
            color: 'var(--idp-fg-secondary)',
            marginBottom: 8,
          }}
        >
          {entity.metadata.description}
        </div>
      )}

      <div
        role="tablist"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 2,
          overflowX: 'auto',
        }}
      >
        {tabs.map(tab => {
          if ('items' in tab) {
            const groupActive = tab.items.some(i => i.id === activeTabId);
            return (
              <Popover
                key={tab.id}
                placement="bottom-start"
                content={
                  <Menu>
                    {tab.items.map(sub => (
                      <MenuItem
                        key={sub.id}
                        text={sub.label}
                        active={sub.id === activeTabId}
                        onClick={() => navigate(sub.href)}
                      />
                    ))}
                  </Menu>
                }
              >
                <Button
                  size="small"
                  variant="minimal"
                  endIcon="caret-down"
                  active={groupActive}
                  intent={groupActive ? 'primary' : 'none'}
                  style={{
                    borderRadius: '3px 3px 0 0',
                    borderBottom: groupActive
                      ? '2px solid var(--idp-accent)'
                      : '2px solid transparent',
                  }}
                >
                  {tab.label}
                </Button>
              </Popover>
            );
          }

          const isActive = tab.id === activeTabId;
          return (
            <RouterLink
              key={tab.id}
              to={tab.href}
              role="tab"
              aria-selected={isActive}
              style={{
                padding: '6px 10px',
                fontSize: 12.5,
                fontWeight: isActive ? 600 : 500,
                color: isActive
                  ? 'var(--idp-accent-fg)'
                  : 'var(--idp-fg-secondary)',
                borderBottom: isActive
                  ? '2px solid var(--idp-accent)'
                  : '2px solid transparent',
                textDecoration: 'none',
                whiteSpace: 'nowrap',
              }}
            >
              {tab.label}
            </RouterLink>
          );
        })}
      </div>
    </div>
  );
};

export const BlueprintEntityContentLayout = ({
  cards,
}: EntityContentLayoutProps) => {
  const { entity } = useAsyncEntity();
  const infoCards = cards.filter(c => c.type === 'info');
  const contentCards = cards.filter(c => c.type !== 'info');

  const isOrphanEntity = Boolean(
    entity?.metadata.annotations?.['backstage.io/orphan'] === 'true',
  );

  return (
    <div style={{ padding: '12px 0' }}>
      {isOrphanEntity && (
        <Callout
          intent="warning"
          icon="warning-sign"
          title="Orphaned catalog entity"
          style={{ marginBottom: 12 }}
        >
          This entity is not referenced by any active location or governance
          provider.
        </Callout>
      )}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns:
            infoCards.length > 0 ? 'minmax(0, 2fr) minmax(280px, 1fr)' : '1fr',
          gap: 12,
          alignItems: 'start',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          {contentCards.map((card, idx) => (
            <div key={`content-${idx}`}>{card.element}</div>
          ))}
        </div>
        {infoCards.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            {infoCards.map((card, idx) => (
              <div key={`info-${idx}`}>{card.element}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const blueprintEntityHeaderLayout = EntityHeaderLayoutBlueprint.make({
  name: 'blueprint-entity-header',
  params: {
    loader: async () => BlueprintEntityHeader,
  },
});

export const blueprintEntityContentLayout = EntityContentLayoutBlueprint.make({
  name: 'blueprint-entity-content-layout',
  params: {
    loader: async () => BlueprintEntityContentLayout,
  },
});
