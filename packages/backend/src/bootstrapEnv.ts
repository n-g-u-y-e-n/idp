/**
 * Maps legacy developer-portal env vars onto the names idp expects, so the
 * same Kubernetes Secret/ConfigMap works for both. Never overwrites an idp
 * variable that is already set. Must run before createBackend() loads config.
 */
export function applyDropInEnvAliases(
  env: NodeJS.ProcessEnv = process.env,
): void {
  // Backstage's ConfigReader.getOptionalString() throws on empty strings
  // ("got empty-string, wanted string"). Kubernetes ConfigMaps/Secrets often
  // declare unconfigured keys as "", so treat empty strings as unset.
  for (const key of Object.keys(env)) {
    if (env[key] === '') {
      delete env[key];
    }
  }

  const aliases: Array<[string, string]> = [
    ['AZURE_CLIENT_ID', 'AUTH_MICROSOFT_CLIENT_ID'],
    ['AZURE_CLIENT_SECRET', 'AUTH_MICROSOFT_CLIENT_SECRET'],
    ['AZURE_TENANT_ID', 'AUTH_MICROSOFT_TENANT_ID'],
    ['POSTGRES_DB_NAME', 'POSTGRES_DB'],
    ['PORTAL_ADMIN_PASSWORD', 'AUTH_SUPERADMIN_PASSWORD'],
    ['BACKEND_AUTH_SECRET', 'BACKEND_SECRET'],
    ['JIRA_API_URL', 'JIRA_URL'],
    ['LINEARB_API_URL', 'LINEARB_URL'],
    ['DEFECT_DOJO_BASE_URL', 'DEFECTDOJO_URL'],
    ['DEFECT_DOJO_API_TOKEN', 'DEFECTDOJO_API_TOKEN'],
  ];
  for (const [legacy, current] of aliases) {
    if (!env[current] && env[legacy]) {
      env[current] = env[legacy];
    }
  }

  // Propagate shared secrets into optional idp session / encryption keys
  // without requiring deprecated backend.auth.keys in app-config.
  if (!env.AUTH_SESSION_SECRET && env.BACKEND_SECRET) {
    env.AUTH_SESSION_SECRET = env.BACKEND_SECRET;
  }
  if (!env.USER_CONNECTIONS_ENCRYPTION_KEY) {
    const key = env.PORTAL_SETTINGS_ENCRYPTION_KEY || env.BACKEND_SECRET;
    if (key) {
      env.USER_CONNECTIONS_ENCRYPTION_KEY = key;
    }
  }

  if (!env.CORS_ORIGIN && env.APP_BASE_URL) {
    try {
      env.CORS_ORIGIN = new URL(env.APP_BASE_URL).origin;
    } catch {
      // invalid APP_BASE_URL; leave CORS_ORIGIN unset
    }
  }

  // Support both Grafana Bearer tokens (GRAFANA_TOKEN) and Basic auth
  // (GRAFANA_AUTH_MODE=basic + GRAFANA_USER + GRAFANA_PASSWORD).
  if (!env.GRAFANA_AUTH_HEADER) {
    if (env.GRAFANA_TOKEN) {
      env.GRAFANA_AUTH_HEADER = `Bearer ${env.GRAFANA_TOKEN}`;
    } else if (
      env.GRAFANA_USER &&
      env.GRAFANA_PASSWORD &&
      (!env.GRAFANA_AUTH_MODE ||
        env.GRAFANA_AUTH_MODE.trim().toLowerCase() === 'basic')
    ) {
      const encoded = Buffer.from(
        `${env.GRAFANA_USER}:${env.GRAFANA_PASSWORD}`,
        'utf8',
      ).toString('base64');
      env.GRAFANA_AUTH_HEADER = `Basic ${encoded}`;
    }
  }

  // Inject Argo CD config only when UAT_ARGOCD_URL is actually configured,
  // avoiding a partial instance object ({ name: 'uat-argocd' }) with no url.
  const argoUrl = env.UAT_ARGOCD_URL?.trim();
  if (argoUrl && !env.APP_CONFIG_argocd_appLocatorMethods) {
    const instance: Record<string, string> = {
      name: 'uat-argocd',
      url: argoUrl,
    };
    if (env.UAT_ARGOCD_READONLY_TOKEN?.trim()) {
      instance.token = env.UAT_ARGOCD_READONLY_TOKEN.trim();
    }
    env.APP_CONFIG_argocd_appLocatorMethods = JSON.stringify([
      {
        type: 'config',
        instances: [instance],
      },
    ]);
  }
}
