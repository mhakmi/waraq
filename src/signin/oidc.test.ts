import { describe, expect, it, vi } from 'vitest';

import type { ServerUrl } from '../paperless/url';
import type { Server } from './connect';
import { discoverBrowserSignIn, resolveBrowserProvider, signInWithBrowser } from './oidc';

const server: Server = {
  baseUrl: 'https://paperless.example.test/subfolder' as ServerUrl, host: 'paperless.example.test/subfolder',
  isHttp: false, headers: { 'X-Proxy-Key': 'fixture', 'X-Session-Token': 'stale' },
};
const headless = `${server.baseUrl}/api/auth/headless/app/v1`;
const issuer = 'https://idp.example.test/oidc';
const discoveryUrl = `${issuer}/.well-known/openid-configuration`;
const redirectUri = 'waraq://oidc-callback';
const provider = { id: 'public', name: 'Public provider', clientId: 'native', discoveryUrl };
const metadata = {
  issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
  code_challenge_methods_supported: ['S256'],
};
const config = {
  data: { socialaccount: { providers: [
    { id: 'confidential', client_id: 'web', openid_configuration_url: discoveryUrl, flows: ['provider_token'] },
    { id: 'public', name: 'Public provider', client_id: 'native', openid_configuration_url: discoveryUrl, flows: ['provider_token'] },
    { id: 'needs-configuration', flows: ['provider_token'] },
    { id: 'redirect-only', flows: ['provider_redirect'] },
  ] } },
};

function fixture(callback = `${redirectUri}?state=state&code=code`, token: string | null = 'a'.repeat(40)) {
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === discoveryUrl) return Response.json(metadata);
    if (url === metadata.token_endpoint) return Response.json({ id_token: 'fixture-id-token' });
    if (url === `${headless}/auth/provider/token`) {
      return Response.json({ meta: { is_authenticated: true, session_token: 'fixture-session', access_token: token } });
    }
    if (url === `${headless}/auth/session` && init?.method === 'DELETE') {
      return Response.json({ meta: { is_authenticated: false } }, { status: 401 });
    }
    throw new Error('Unexpected request');
  });
  const open = vi.fn(async (_url: string, _redirect: string) => callback);
  return { request, open, redirectUri, createPkce: async () => ({ state: 'state', verifier: 'verifier', challenge: 'challenge' }) };
}

describe('system browser sign-in', () => {
  it('lists providers that support provider token sign-in', async () => {
    const fetch = vi.fn(async () => Response.json(config));
    expect(await discoverBrowserSignIn(server, fetch)).toEqual([
      { id: 'confidential', name: 'confidential', clientId: 'web', discoveryUrl },
      provider,
      { id: 'needs-configuration', name: 'needs-configuration', clientId: null, discoveryUrl: null },
    ]);
    expect(fetch).toHaveBeenCalledWith(`${headless}/config`, expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
  });

  it('does not load the configuration over HTTP', async () => {
    const fetch = vi.fn(async () => Response.json(config));
    expect(await discoverBrowserSignIn({ ...server, baseUrl: 'http://localhost:8011' as ServerUrl, isHttp: true }, fetch)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fills only missing provider settings and checks the discovery URL', () => {
    const settings = { clientId: ' manual ', discoveryUrl: ` ${discoveryUrl} ` };
    expect(resolveBrowserProvider({ ...provider, clientId: null, discoveryUrl: null }, settings))
      .toEqual({ ...provider, clientId: 'manual' });
    expect(resolveBrowserProvider(provider, { clientId: 'different', discoveryUrl: 'https://other.example.test/' }))
      .toEqual(provider);
    expect(resolveBrowserProvider({ ...provider, discoveryUrl: null }, { ...settings, discoveryUrl: 'http://idp.example.test/' }))
      .toBeNull();
    expect(resolveBrowserProvider({ ...provider, clientId: null }, { ...settings, clientId: ' ' })).toBeNull();
  });

  it('checks the callback, exchanges the code with PKCE and returns the Paperless API token', async () => {
    const dependencies = fixture();
    expect(await signInWithBrowser(server, provider, dependencies)).toEqual({ kind: 'token', token: 'a'.repeat(40) });
    const [url, callback] = dependencies.open.mock.calls[0];
    const query = new URL(url).searchParams;
    expect(callback).toBe(redirectUri);
    expect(query.get('response_type')).toBe('code');
    expect(query.get('client_id')).toBe('native');
    expect(query.get('redirect_uri')).toBe(redirectUri);
    expect(query.get('state')).toBe('state');
    expect(query.get('code_challenge')).toBe('challenge');
    expect(query.get('code_challenge_method')).toBe('S256');
    expect(query.has('prompt')).toBe(false);

    const [, tokenExchange, login, logout] = dependencies.request.mock.calls;
    expect(dependencies.request).toHaveBeenCalledTimes(4);
    expect(login[0]).toBe(`${headless}/auth/provider/token`);
    expect(logout[0]).toBe(`${headless}/auth/session`);
    expect(logout[1]?.method).toBe('DELETE');
    expect(new URLSearchParams(String(tokenExchange[1]?.body)).get('code_verifier')).toBe('verifier');
    expect(new Headers(tokenExchange[1]?.headers).has('X-Proxy-Key')).toBe(false);
    expect(JSON.parse(String(login[1]?.body))).toEqual({
      process: 'login', provider: 'public', token: { client_id: 'native', id_token: 'fixture-id-token' },
    });
    expect(new Headers(login[1]?.headers).has('X-Paperless-Existing-Token')).toBe(false);
    expect(new Headers(login[1]?.headers).has('X-Session-Token')).toBe(false);
    expect(new Headers(logout[1]?.headers).get('X-Session-Token')).toBe('fixture-session');
    for (const [, init] of dependencies.request.mock.calls) {
      expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
    }
  });

  it.each([
    `${redirectUri}-wrong?state=state&code=code`,
    `${redirectUri}?state=wrong&code=code`,
    `${redirectUri}?state=state&state=state&code=code`,
    `${redirectUri}?state=state&code=one&code=two`,
    `${redirectUri}?state=state&code=code&iss=https%3A%2F%2Fwrong.example.test`,
  ])('rejects an invalid callback before exchanging the code', async (callback) => {
    const dependencies = fixture(callback);
    expect(await signInWithBrowser(server, provider, dependencies)).toEqual({ kind: 'failed' });
    expect(dependencies.request).toHaveBeenCalledTimes(1);
  });

  it('requires the issuer when the provider advertises it in authorization responses', async () => {
    const dependencies = fixture();
    dependencies.request.mockResolvedValueOnce(Response.json({
      ...metadata, authorization_response_iss_parameter_supported: true,
    }));
    expect(await signInWithBrowser(server, provider, dependencies)).toEqual({ kind: 'failed' });
    expect(dependencies.request).toHaveBeenCalledTimes(1);
  });

  it('does not exchange tokens when the browser is closed', async () => {
    const dependencies = fixture();
    const open = vi.fn(async () => null);
    expect(await signInWithBrowser(server, provider, { ...dependencies, open })).toEqual({ kind: 'cancelled' });
    expect(dependencies.request).toHaveBeenCalledTimes(1);
  });

  it('closes the session when a second factor is pending', async () => {
    const dependencies = fixture();
    dependencies.request.mockImplementationOnce(async () => Response.json(metadata));
    dependencies.request.mockImplementationOnce(async () => Response.json({ id_token: 'fixture-id-token' }));
    dependencies.request.mockImplementationOnce(async () => Response.json({
      meta: { session_token: 'fixture-session' },
      data: { flows: [{ id: 'mfa_authenticate', is_pending: true }] },
    }, { status: 401 }));
    expect(await signInWithBrowser(server, provider, dependencies)).toEqual({ kind: 'second_factor_required' });
    expect(dependencies.request.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
  });

  it('does not return an API token when Paperless cannot end the temporary session', async () => {
    const dependencies = fixture();
    const request = async (url: string, init?: RequestInit) =>
      url === `${headless}/auth/session`
        ? Response.json({}, { status: 503 })
        : dependencies.request(url, init);

    expect(await signInWithBrowser(server, provider, { ...dependencies, request })).toEqual({ kind: 'failed' });
  });

  it.each([null, 'unexpected-token'])('reports a missing or invalid token and closes the session', async (token) => {
    const dependencies = fixture(undefined, token);
    expect(await signInWithBrowser(server, provider, dependencies)).toEqual({ kind: 'missing_token' });
    expect(dependencies.request.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
  });
});
