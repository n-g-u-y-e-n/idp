import { FormEvent, useEffect, useState } from 'react';
import {
  Button,
  Callout,
  Card,
  Divider,
  FormGroup,
  InputGroup,
  Pre,
  ProgressBar,
  Tab,
  Tabs,
} from '@blueprintjs/core';
import { UserIdentity } from '@backstage/core-components';
import {
  BackstageUserIdentity,
  discoveryApiRef,
  IdentityApi,
  microsoftAuthApiRef,
  ProfileInfo,
  useApi,
} from '@backstage/frontend-plugin-api';
import { SignInPageProps } from '@backstage/plugin-app-react';
import {
  formatUnknownErrorLog,
  LOADING_DEADLINE_MS,
  withLoadingDeadline,
} from '@internal/shared-types';
import LogoFull from '../nav/LogoFull';

interface PortalAuthPayload {
  profile: ProfileInfo;
  backstageIdentity: {
    token: string;
    expiresInSeconds?: number;
    identity: BackstageUserIdentity;
  };
}

class PortalCredentialsIdentityApi implements IdentityApi {
  private current: PortalAuthPayload;
  private expiresAtMs: number;

  constructor(
    private readonly authBaseUrl: string,
    initial: PortalAuthPayload,
  ) {
    this.current = initial;
    const ttl = initial.backstageIdentity.expiresInSeconds ?? 3600;
    this.expiresAtMs = Date.now() + Math.max(ttl - 120, 60) * 1000;
  }

  async getProfileInfo(): Promise<ProfileInfo> {
    return this.current.profile;
  }

  async getBackstageIdentity(): Promise<BackstageUserIdentity> {
    return this.current.backstageIdentity.identity;
  }

  async getCredentials(): Promise<{ token?: string }> {
    if (Date.now() >= this.expiresAtMs) {
      const response = await fetch(`${this.authBaseUrl}/superadmin/refresh`, {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (response.ok) {
        const refreshed = (await response.json()) as PortalAuthPayload;
        this.current = refreshed;
        const ttl = refreshed.backstageIdentity.expiresInSeconds ?? 3600;
        this.expiresAtMs = Date.now() + Math.max(ttl - 120, 60) * 1000;
      }
    }
    return { token: this.current.backstageIdentity.token };
  }

  async signOut(): Promise<void> {
    await fetch(`${this.authBaseUrl}/superadmin/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    }).catch(() => undefined);
  }
}

export const SignInPage = ({ onSignInSuccess }: SignInPageProps) => {
  const discoveryApi = useApi(discoveryApiRef);
  const microsoftAuthApi = useApi(microsoftAuthApiRef);

  const [mode, setMode] = useState<'entra' | 'account'>('entra');
  const [checkingSession, setCheckingSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorLog, setErrorLog] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    const controller = new AbortController();

    async function restoreSession() {
      try {
        const authBaseUrl = await withLoadingDeadline(
          discoveryApi.getBaseUrl('auth'),
          {
            label: 'Sign-In · Discover Auth Backend',
            deadlineMs: LOADING_DEADLINE_MS,
            onTimeout: () => controller.abort(),
          },
        );
        const res = await withLoadingDeadline(
          fetch(`${authBaseUrl}/superadmin/refresh`, {
            method: 'GET',
            credentials: 'include',
            headers: { 'X-Requested-With': 'XMLHttpRequest' },
            signal: controller.signal,
          }),
          {
            label: 'Sign-In · Restore Superadmin Session',
            url: `${authBaseUrl}/superadmin/refresh`,
            method: 'GET',
            deadlineMs: LOADING_DEADLINE_MS,
            onTimeout: () => controller.abort(),
          },
        );
        if (!cancelled && res.ok) {
          const payload = (await res.json()) as PortalAuthPayload;
          onSignInSuccess(
            new PortalCredentialsIdentityApi(authBaseUrl, payload),
          );
          return;
        }
      } catch (err) {
        if (!cancelled && err instanceof Error && err.name === 'LoadingDeadlineError') {
          setError(err.message);
          setErrorLog(
            formatUnknownErrorLog(err, {
              label: 'Sign-In · Restore Session',
              elapsedMs: Date.now() - startedAt,
              deadlineMs: LOADING_DEADLINE_MS,
            }),
          );
          setCheckingSession(false);
          return;
        }
        // Ignore if no superadmin session cookie exists
      }

      try {
        const identityResponse = await withLoadingDeadline(
          microsoftAuthApi.getBackstageIdentity({
            optional: true,
          }),
          {
            label: 'Sign-In · Restore Entra ID Session',
            deadlineMs: LOADING_DEADLINE_MS,
          },
        );
        if (!cancelled && identityResponse) {
          onSignInSuccess(
            UserIdentity.create({
              identity: identityResponse.identity,
              authApi: microsoftAuthApi,
            }),
          );
          return;
        }
      } catch (err) {
        if (!cancelled && err instanceof Error && err.name === 'LoadingDeadlineError') {
          setError(err.message);
          setErrorLog(
            formatUnknownErrorLog(err, {
              label: 'Sign-In · Restore Entra ID Session',
              elapsedMs: Date.now() - startedAt,
              deadlineMs: LOADING_DEADLINE_MS,
            }),
          );
        }
        // Entra SSO not configured or no active session
      }

      if (!cancelled) {
        setCheckingSession(false);
      }
    }

    restoreSession();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [discoveryApi, microsoftAuthApi, onSignInSuccess]);

  const handleEntraSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const identityResponse = await microsoftAuthApi.getBackstageIdentity({
        instantPopup: true,
      });
      if (!identityResponse) {
        throw new Error('Microsoft Entra ID sign-in was cancelled.');
      }
      onSignInSuccess(
        UserIdentity.create({
          identity: identityResponse.identity,
          authApi: microsoftAuthApi,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Microsoft Entra sign-in failed. Try again or use Account.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAccountSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const authBaseUrl = await discoveryApi.getBaseUrl('auth');
      const response = await fetch(
        `${authBaseUrl}/superadmin/handler/frame`,
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify({ username, password }),
        },
      );
      if (!response.ok) {
        let message =
          response.status === 401
            ? 'Invalid username or password'
            : `Sign-in failed (${response.status})`;
        if (response.status === 429) {
          const retry = Number(response.headers.get('Retry-After'));
          message =
            retry > 0
              ? `Too many attempts. Try again in ${Math.ceil(retry / 60)} min.`
              : 'Too many attempts. Try again later.';
        }
        try {
          const errJson = (await response.json()) as {
            error?: { message?: string };
          };
          if (
            errJson.error?.message &&
            response.status !== 401 &&
            response.status !== 429
          ) {
            message = errJson.error.message;
          }
        } catch {
          // ignore non-json
        }
        throw new Error(message);
      }
      const payload = (await response.json()) as PortalAuthPayload;
      onSignInSuccess(new PortalCredentialsIdentityApi(authBaseUrl, payload));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (checkingSession) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          padding: 24,
          gap: 12,
        }}
      >
        <LogoFull />
        <div style={{ width: 240 }}>
          <ProgressBar intent="primary" />
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        padding: 24,
        background: 'var(--idp-bg-canvas)',
      }}
    >
      <Card
        style={{
          width: '100%',
          maxWidth: 400,
          padding: 22,
          background: 'var(--idp-bg-surface)',
          color: 'var(--idp-fg-primary)',
          border: '1px solid var(--idp-border)',
          boxShadow: '0 2px 12px rgba(0, 0, 0, 0.16)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
          }}
        >
          <LogoFull />
        </div>
        <Divider style={{ margin: '0 0 14px' }} />

        <Tabs
          id="idp-signin-tabs"
          selectedTabId={mode}
          onChange={next => {
            setMode(next as 'entra' | 'account');
            setError(null);
          }}
        >
          <Tab id="entra" title="Entra ID" icon="office" />
          <Tab id="account" title="Account" icon="lock" />
        </Tabs>

        <div style={{ marginTop: 16 }}>
          {error && (
            <Callout
              intent="danger"
              icon="error"
              role="alert"
              style={{ marginBottom: 14, fontSize: 12.5 }}
            >
              <div>{error}</div>
              {errorLog && (
                <Pre
                  style={{
                    margin: '8px 0 0',
                    maxHeight: 160,
                    overflow: 'auto',
                    fontSize: 11,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {errorLog}
                </Pre>
              )}
            </Callout>
          )}

          {mode === 'entra' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <p
                style={{
                  margin: 0,
                  fontSize: 12,
                  color: 'var(--idp-fg-secondary)',
                }}
              >
                Authenticate with Microsoft Entra ID. Accounts are automatically
                provisioned and mapped on first login.
              </p>
              <Button
                intent="primary"
                icon="office"
                fill
                loading={submitting}
                disabled={submitting}
                onClick={handleEntraSignIn}
              >
                {submitting ? 'Redirecting…' : 'Sign in with Microsoft'}
              </Button>
            </div>
          ) : (
            <form onSubmit={handleAccountSubmit}>
              <FormGroup label="Username" labelFor="signin-username">
                <InputGroup
                  id="signin-username"
                  leftIcon="user"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                />
              </FormGroup>
              <FormGroup label="Password" labelFor="signin-password">
                <InputGroup
                  id="signin-password"
                  leftIcon="lock"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  rightElement={
                    <Button
                      variant="minimal"
                      size="small"
                      icon={showPassword ? 'eye-off' : 'eye-open'}
                      aria-label={
                        showPassword ? 'Hide password' : 'Show password'
                      }
                      onClick={() => setShowPassword(v => !v)}
                    />
                  }
                />
              </FormGroup>
              <Button
                type="submit"
                intent="primary"
                icon="log-in"
                fill
                loading={submitting}
                disabled={submitting}
              >
                {submitting ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
};
