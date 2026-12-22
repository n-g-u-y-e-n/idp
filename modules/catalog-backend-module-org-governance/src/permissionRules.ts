import { Entity } from '@backstage/catalog-model';
import { catalogEntityPermissionResourceRef } from '@backstage/plugin-catalog-node/alpha';
import {
  createConditionFactory,
  createPermissionRule,
} from '@backstage/plugin-permission-node';
import { IDP_ANNOTATIONS } from '@internal/shared-types';
import { z } from 'zod';

export const isEntityContributorRule = createPermissionRule({
  name: 'IS_ENTITY_CONTRIBUTOR',
  description:
    'Allow catalog entities where the user or one of their groups is listed as a cross-squad contributor',
  resourceRef: catalogEntityPermissionResourceRef,
  paramsSchema: z.object({
    claims: z
      .array(z.string())
      .describe('User and group entity refs from the caller identity'),
  }),
  apply(resource: Entity, { claims }) {
    if (!claims || claims.length === 0) {
      return false;
    }
    const normalizedClaims = new Set(
      claims.map(c => c.trim().toLowerCase()).filter(Boolean),
    );
    const annotationList = (
      resource.metadata.annotations?.[IDP_ANNOTATIONS.CONTRIBUTORS] ?? ''
    )
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    for (const ref of annotationList) {
      if (normalizedClaims.has(ref)) {
        return true;
      }
    }
    const specContributors = (resource.spec as Record<string, unknown> | undefined)
      ?.contributors;
    if (Array.isArray(specContributors)) {
      for (const item of specContributors) {
        if (
          typeof item === 'string' &&
          normalizedClaims.has(item.trim().toLowerCase())
        ) {
          return true;
        }
      }
    }
    return false;
  },
  toQuery({ claims }) {
    return {
      key: 'spec.contributors',
      values: claims.map(c => c.trim().toLowerCase()).filter(Boolean),
    };
  },
});

export const isEntityContributorCondition = createConditionFactory(
  isEntityContributorRule,
);
