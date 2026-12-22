import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderInTestApp, TestApiProvider } from '@backstage/frontend-test-utils';
import {
  discoveryApiRef,
  microsoftAuthApiRef,
} from '@backstage/frontend-plugin-api';
import { SignInPage } from './SignInPage';

const payload = {
  profile: { displayName: 'bob' },
  backstageIdentity: {
    token: 't',
    expiresInSeconds: 3600,
    identity: {
      type: 'user',
      userEntityRef: 'user:default/bob',
      ownershipEntityRefs: ['user:default/bob'],
    },
  },
};

function setup(microsoft: any = { getBackstageIdentity: jest.fn().mockResolvedValue(undefined) }) {
  const onSignInSuccess = jest.fn();
  const discovery = { getBaseUrl: async () => 'http://x/api/auth' };
  return {
    onSignInSuccess,
    microsoft,
    render: () =>
      renderInTestApp(
        <TestApiProvider
          apis={[
            [discoveryApiRef, discovery as any],
            [microsoftAuthApiRef, microsoft],
          ]}
        >
          <SignInPage onSignInSuccess={onSignInSuccess} {...({} as any)} />
        </TestApiProvider>,
      ),
  };
}

describe('SignInPage', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('restores a session from /superadmin/refresh first', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    }) as any;
    const t = setup();
    await t.render();
    await waitFor(() => expect(t.onSignInSuccess).toHaveBeenCalled());
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe(
      'http://x/api/auth/superadmin/refresh',
    );
    expect(t.microsoft.getBackstageIdentity).not.toHaveBeenCalled();
  });

  it('shows tabs, empty username, and toggles password visibility', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false }) as any;
    const t = setup();
    await t.render();
    await screen.findByText('Entra ID');
    expect(t.microsoft.getBackstageIdentity).toHaveBeenCalledWith({
      optional: true,
    });
    fireEvent.click(screen.getByText('Account'));
    expect((screen.getByLabelText(/Username/) as HTMLInputElement).value).toBe('');
    const pw = screen.getByLabelText(/^Password/) as HTMLInputElement;
    expect(pw.type).toBe('password');
    fireEvent.click(screen.getByLabelText('Show password'));
    expect(pw.type).toBe('text');
  });

  it('submits credentials and shows concise 401 / 429 errors', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false }) // refresh
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: { get: () => null },
        json: async () => ({ error: { message: 'x' } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: { get: () => '900' },
        json: async () => ({}),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => payload });
    global.fetch = fetchMock as any;
    const t = setup();
    await t.render();
    await screen.findByText('Account');
    fireEvent.click(screen.getByText('Account'));
    fireEvent.change(screen.getByLabelText(/Username/), { target: { value: 'bob' } });
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'pw' } });

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Invalid username or password',
    );
    expect(fetchMock.mock.calls[1][0]).toBe('http://x/api/auth/superadmin/handler/frame');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(t.onSignInSuccess).toHaveBeenCalled());
  });

  it('signs in with Microsoft via popup', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false }) as any;
    const microsoft = {
      getBackstageIdentity: jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ identity: payload.backstageIdentity.identity }),
    };
    const t = setup(microsoft);
    await t.render();
    fireEvent.click(await screen.findByText('Sign in with Microsoft'));
    await waitFor(() => expect(t.onSignInSuccess).toHaveBeenCalled());
    expect(microsoft.getBackstageIdentity).toHaveBeenLastCalledWith({
      instantPopup: true,
    });
  });
});
