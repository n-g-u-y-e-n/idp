import {
  ApiBlueprint,
  createFrontendModule,
  FetchApi,
} from '@backstage/frontend-plugin-api';
import appPlugin from '@backstage/plugin-app';
import { LOADING_DEADLINE_MS } from '@internal/shared-types';
import { wrapFetchApiWithDeadline } from './deadlineFetchApi';

export { LoadingDiagnosticsBanner } from './LoadingDiagnosticsBanner';
export { wrapFetchApiWithDeadline } from './deadlineFetchApi';

export const deadlineFetchApiOverride = appPlugin
  .getExtension('api:app/fetch')
  .override({
    factory(originalFactory) {
      const originalOutput = originalFactory();
      const baseFactory = originalOutput.get(ApiBlueprint.dataRefs.factory);
      if (!baseFactory) {
        return originalOutput;
      }
      return [
        ApiBlueprint.dataRefs.factory({
          ...baseFactory,
          factory(deps) {
            const inner = baseFactory.factory(deps) as FetchApi;
            return wrapFetchApiWithDeadline(inner, LOADING_DEADLINE_MS);
          },
        }),
      ];
    },
  });

export const diagnosticsModule = createFrontendModule({
  pluginId: 'app',
  extensions: [deadlineFetchApiOverride],
});
