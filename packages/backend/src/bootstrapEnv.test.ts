import { applyDropInEnvAliases } from './bootstrapEnv';

describe('applyDropInEnvAliases', () => {
  it('aliases legacy vars', () => {
    const env: NodeJS.ProcessEnv = {
      AZURE_CLIENT_ID: 'c',
      AZURE_CLIENT_SECRET: 's',
      AZURE_TENANT_ID: 't',
      POSTGRES_DB_NAME: 'db',
      PORTAL_ADMIN_PASSWORD: 'pw',
      BACKEND_AUTH_SECRET: 'sec',
      JIRA_API_URL: 'https://jira.example.com',
      LINEARB_API_URL: 'https://public-api.linearb.io',
      DEFECT_DOJO_BASE_URL: 'https://dojo.example.com',
      DEFECT_DOJO_API_TOKEN: 'dojo-tok',
    };
    applyDropInEnvAliases(env);
    expect(env).toMatchObject({
      AUTH_MICROSOFT_CLIENT_ID: 'c',
      AUTH_MICROSOFT_CLIENT_SECRET: 's',
      AUTH_MICROSOFT_TENANT_ID: 't',
      POSTGRES_DB: 'db',
      AUTH_SUPERADMIN_PASSWORD: 'pw',
      BACKEND_SECRET: 'sec',
      AUTH_SESSION_SECRET: 'sec',
      USER_CONNECTIONS_ENCRYPTION_KEY: 'sec',
      JIRA_URL: 'https://jira.example.com',
      LINEARB_URL: 'https://public-api.linearb.io',
      DEFECTDOJO_URL: 'https://dojo.example.com',
      DEFECTDOJO_API_TOKEN: 'dojo-tok',
    });
  });

  it('does not overwrite explicit idp vars', () => {
    const env: NodeJS.ProcessEnv = {
      AZURE_CLIENT_ID: 'old',
      AUTH_MICROSOFT_CLIENT_ID: 'new',
      JIRA_API_URL: 'https://old.example.com',
      JIRA_URL: 'https://new.example.com',
    };
    applyDropInEnvAliases(env);
    expect(env.AUTH_MICROSOFT_CLIENT_ID).toBe('new');
    expect(env.JIRA_URL).toBe('https://new.example.com');
  });

  it('derives CORS_ORIGIN origin-only from APP_BASE_URL', () => {
    const env: NodeJS.ProcessEnv = {
      APP_BASE_URL: 'https://portal-uat.example.com/backstage',
    };
    applyDropInEnvAliases(env);
    expect(env.CORS_ORIGIN).toBe('https://portal-uat.example.com');
  });

  it('derives GRAFANA_AUTH_HEADER for basic auth and bearer token', () => {
    const basicEnv: NodeJS.ProcessEnv = {
      GRAFANA_AUTH_MODE: 'basic',
      GRAFANA_USER: 'admin',
      GRAFANA_PASSWORD: 'secret',
    };
    applyDropInEnvAliases(basicEnv);
    expect(basicEnv.GRAFANA_AUTH_HEADER).toBe(
      `Basic ${Buffer.from('admin:secret', 'utf8').toString('base64')}`,
    );

    const bearerEnv: NodeJS.ProcessEnv = {
      GRAFANA_TOKEN: 'glsa_123',
    };
    applyDropInEnvAliases(bearerEnv);
    expect(bearerEnv.GRAFANA_AUTH_HEADER).toBe('Bearer glsa_123');
  });

  it('injects Argo CD config only when UAT_ARGOCD_URL is set', () => {
    const emptyEnv: NodeJS.ProcessEnv = {};
    applyDropInEnvAliases(emptyEnv);
    expect(emptyEnv.APP_CONFIG_argocd_appLocatorMethods).toBeUndefined();

    const argoEnv: NodeJS.ProcessEnv = {
      UAT_ARGOCD_URL: 'https://argocd.example.com',
      UAT_ARGOCD_READONLY_TOKEN: 'tok',
    };
    applyDropInEnvAliases(argoEnv);
    expect(JSON.parse(argoEnv.APP_CONFIG_argocd_appLocatorMethods!)).toEqual([
      {
        type: 'config',
        instances: [
          {
            name: 'uat-argocd',
            url: 'https://argocd.example.com',
            token: 'tok',
          },
        ],
      },
    ]);
  });

  it('strips empty-string env vars so Backstage getOptionalString does not throw', () => {
    const env: NodeJS.ProcessEnv = {
      JIRA_API_URL: 'https://jira.example.com',
      JIRA_API_TOKEN: '',
      LINEARB_API_TOKEN: '',
      AI_API_KEY: '',
    };
    applyDropInEnvAliases(env);
    expect(env.JIRA_URL).toBe('https://jira.example.com');
    expect('JIRA_API_TOKEN' in env).toBe(false);
    expect('LINEARB_API_TOKEN' in env).toBe(false);
    expect('AI_API_KEY' in env).toBe(false);
  });
});
