import { FormEvent, useEffect, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@material-ui/core';
import LockIcon from '@material-ui/icons/Lock';
import BusinessIcon from '@material-ui/icons/Business';
import {
  BackstageUserIdentity,
  discoveryApiRef,
  IdentityApi,
  microsoftAuthApiRef,
  ProfileInfo,
  useApi,
} from '@backstage/frontend-plugin-api';
import { SignInPageProps } from '@backstage/plugin-app-react';
import { Progress, UserIdentity } from '@backstage/core-components';

interface SuperadminAuthPayload {
  profile: ProfileInfo;
  backstageIdentity: {
    token: string;
    expiresInSeconds?: number;
    identity: BackstageUserIdentity;
  };
}

class SuperadminIdentityApi implements IdentityApi {
  private current: SuperadminAuthPayload;
  private expiresAtMs: number;

  constructor(
    private readonly authBaseUrl: string,
    initial: SuperadminAuthPayload,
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
        const refreshed = (await response.json()) as SuperadminAuthPayload;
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

  const [mode, setMode] = useState<'entra' | 'superadmin'>('entra');
  const [checkingSession, setCheckingSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [username, setUsername] = useState('superadmin');
  const [password, setPassword] = useState('');

  // Attempt silent session restoration (Superadmin cookie first, then Entra SSO)
  useEffect(() => {
    let cancelled = false;
    async function restoreSession() {
      try {
        const authBaseUrl = await discoveryApi.getBaseUrl('auth');
        const res = await fetch(`${authBaseUrl}/superadmin/refresh`, {
          method: 'GET',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        if (!cancelled && res.ok) {
          const payload = (await res.json()) as SuperadminAuthPayload;
          onSignInSuccess(new SuperadminIdentityApi(authBaseUrl, payload));
          return;
        }
      } catch {
        // Ignore if no superadmin session cookie exists
      }

      try {
        const identityResponse = await microsoftAuthApi.getBackstageIdentity({
          optional: true,
        });
        if (!cancelled && identityResponse) {
          onSignInSuccess(
            UserIdentity.create({
              identity: identityResponse.identity,
              authApi: microsoftAuthApi,
            }),
          );
          return;
        }
      } catch {
        // Entra SSO not configured or no active session
      }

      if (!cancelled) {
        setCheckingSession(false);
      }
    }

    restoreSession();
    return () => {
      cancelled = true;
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
          : 'Microsoft Entra sign-in failed. Check SSO configuration or use Superadmin.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSuperadminSubmit = async (e: FormEvent) => {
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
        let message = `Sign-in failed (${response.status})`;
        try {
          const errJson = (await response.json()) as {
            error?: { message?: string };
          };
          if (errJson.error?.message) {
            message = errJson.error.message;
          }
        } catch {
          // ignore non-json
        }
        throw new Error(message);
      }
      const payload = (await response.json()) as SuperadminAuthPayload;
      onSignInSuccess(new SuperadminIdentityApi(authBaseUrl, payload));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (checkingSession) {
    return (
      <Box
        display="flex"
        flexDirection="column"
        alignItems="center"
        justifyContent="center"
        minHeight="100vh"
        p={3}
      >
        <Typography variant="h6" gutterBottom>
          Developer Portal
        </Typography>
        <Box width={280}>
          <Progress />
        </Box>
      </Box>
    );
  }

  return (
    <Box
      display="flex"
      alignItems="center"
      justifyContent="center"
      minHeight="100vh"
      p={3}
      style={{
        background:
          'linear-gradient(135deg, rgba(16, 42, 67, 0.96) 0%, rgba(11, 87, 56, 0.92) 100%)',
      }}
    >
      <Card style={{ width: '100%', maxWidth: 460, borderRadius: 12 }} elevation={8}>
        <CardContent style={{ padding: 28 }}>
          <Box mb={2}>
            <Typography variant="h5" style={{ fontWeight: 700 }}>
              Developer Portal
            </Typography>
          </Box>

          <Tabs
            value={mode}
            onChange={(_e, next) => {
              setMode(next);
              setError(null);
            }}
            indicatorColor="primary"
            textColor="primary"
            variant="fullWidth"
            style={{ marginBottom: 20 }}
          >
            <Tab
              value="entra"
              icon={<BusinessIcon fontSize="small" />}
              label="Entra ID"
            />
            <Tab
              value="superadmin"
              icon={<LockIcon fontSize="small" />}
              label="Superadmin"
            />
          </Tabs>

          {error && (
            <Box
              mb={2}
              p={1.5}
              style={{
                borderRadius: 6,
                backgroundColor: 'rgba(211, 47, 47, 0.1)',
                border: '1px solid rgba(211, 47, 47, 0.35)',
              }}
            >
              <Typography variant="body2" color="error">
                {error}
              </Typography>
            </Box>
          )}

          {mode === 'entra' ? (
            <Button
              variant="contained"
              color="primary"
              size="large"
              fullWidth
              disabled={submitting}
              startIcon={<BusinessIcon />}
              onClick={handleEntraSignIn}
            >
              {submitting ? 'Redirecting…' : 'Sign in with Microsoft Entra ID'}
            </Button>
          ) : (
            <form onSubmit={handleSuperadminSubmit}>
              <Box display="flex" flexDirection="column" style={{ gap: 14 }}>
                <TextField
                  label="Username"
                  variant="outlined"
                  size="small"
                  fullWidth
                  required
                  autoComplete="username"
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                />
                <TextField
                  label="Password"
                  type="password"
                  variant="outlined"
                  size="small"
                  fullWidth
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
                <Button
                  type="submit"
                  variant="contained"
                  color="primary"
                  size="large"
                  fullWidth
                  disabled={submitting}
                  startIcon={<LockIcon />}
                >
                  {submitting ? 'Signing in…' : 'Sign in'}
                </Button>
              </Box>
            </form>
          )}
        </CardContent>
      </Card>
    </Box>
  );
};
