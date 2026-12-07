import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import brand from '../src/brand.json';
import { type Server, signIn } from '../src/signin/connect';
import { type BrowserProvider, discoverBrowserSignIn, signInWithBrowser } from '../src/signin/oidc';
import { serverUrl, token as adminToken } from './helpers';

const dexOrigin = 'http://dex:5556';
const groupName = 'waraq-oidc-test';
const username = 'waraq-oidc';
const email = 'waraq-oidc@example.test';
const testPassword = 'waraq-dex-fixture-password';
const redirectUri = `${brand.androidPackage}://oidc-callback`;

function redirect(response: Response, from: URL): URL {
  expect([302, 303]).toContain(response.status);
  const location = response.headers.get('location');
  if (location === null) throw new Error('Missing redirect in Dex fixture');
  return new URL(location, from);
}

async function dexLogin(request: typeof fetch, url: string): Promise<URL> {
  const authorize = new URL(url);
  const connector = redirect(await request(authorize, { redirect: 'manual' }), authorize);
  const login = redirect(await request(connector, { redirect: 'manual' }), connector);
  const page = await request(login, { redirect: 'error' });
  expect(page.status).toBe(200);
  const action = (await page.text()).match(/<form\b[^>]*\baction="([^"]+)"/)?.[1];
  if (action === undefined) throw new Error('Missing Dex password form');
  const submit = new URL(action.replaceAll('&amp;', '&'), login);
  const result = await request(submit, {
    method: 'POST',
    body: new URLSearchParams({ login: email, password: testPassword }),
    redirect: 'manual',
  });
  const next = redirect(result, submit);
  if (next.origin !== dexOrigin) return next;
  return redirect(await request(next, { redirect: 'manual' }), next);
}

async function signInOnPaperlessWebsite(request: typeof fetch): Promise<void> {
  const cookies = new Map<string, string>();
  async function webRequest(url: URL, init?: RequestInit): Promise<Response> {
    expect(url.origin).toBe(serverUrl);
    const headers = new Headers(init?.headers);
    headers.set('Cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
    const response = await request(url, { ...init, headers, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';', 1)[0];
      const separator = pair.indexOf('=');
      if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    return response;
  }

  const login = new URL('/accounts/oidc/dex/login/?next=%2F', serverUrl);
  const page = await webRequest(login);
  expect(page.status).toBe(200);
  const csrf = cookies.get('csrftoken');
  if (!csrf) throw new Error('Missing Paperless CSRF cookie');
  const authorization = redirect(await webRequest(login, {
    method: 'POST',
    headers: { Referer: login.href },
    body: new URLSearchParams({ csrfmiddlewaretoken: csrf }),
  }), login);
  const callback = await dexLogin(request, authorization.href);
  expect(callback.pathname).toBe('/accounts/oidc/dex/login/callback/');
  expect(redirect(await webRequest(callback), callback).href).toBe(serverUrl + '/');
  expect(cookies.has('sessionid')).toBe(true);
}

const headless = '/api/auth/headless/app/v1';
const nativeProviderId = 'dex-native';
const nativeClientId = 'waraq-native-fixture';
const webClientId = 'waraq-paperless-fixture';

function fixture(...args: string[]): string {
  return execFileSync('dev/test-server.sh', args, { encoding: 'utf8' }).trim();
}

async function createPkce() {
  const verifier = randomBytes(32).toString('hex');
  return {
    verifier,
    state: randomBytes(32).toString('hex'),
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
}

function authorizeDex(pkce: Awaited<ReturnType<typeof createPkce>>, includeChallenge = true) {
  const url = new URL('/dex/auth', dexOrigin);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: nativeClientId, redirect_uri: redirectUri,
    scope: 'openid profile email', state: pkce.state,
  }).toString();
  if (includeChallenge) {
    url.searchParams.set('code_challenge', pkce.challenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url;
}

function exchangeDexCode(request: typeof fetch, code: string, verifier?: string) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code', client_id: nativeClientId, code, redirect_uri: redirectUri,
  });
  if (verifier !== undefined) body.set('code_verifier', verifier);
  return request(dexOrigin + '/dex/token', { method: 'POST', body, redirect: 'error' });
}

async function getDexIdToken(request: typeof fetch) {
  const pkce = await createPkce();
  const callback = await dexLogin(request, authorizeDex(pkce).href);
  expect(callback.searchParams.get('state') === pkce.state).toBe(true);
  const code = callback.searchParams.get('code');
  if (!code) throw new Error('Missing authorization code in Dex fixture');
  const response = await exchangeDexCode(request, code, pkce.verifier);
  expect(response.status).toBe(200);
  const { id_token: idToken } = await response.json() as { id_token?: string };
  if (!idToken) throw new Error('Missing ID token in Dex fixture');
  return idToken;
}

describe.runIf(process.env.PAPERLESS_TEST_OIDC === '1')('standard Paperless system-browser sign-in', () => {
  const server: Server = { baseUrl: serverUrl, host: 'localhost:8011', headers: {}, isHttp: true };
  const adminHeaders = { Authorization: `Token ${adminToken}`, 'Content-Type': 'application/json' };
  const basic = { Authorization: `Basic ${Buffer.from(`${username}:${testPassword}`).toString('base64')}` };
  let dexAddress: string;
  let provider: BrowserProvider;
  let providerIdsBefore: string[];
  let paperlessBefore: string;
  let paperlessAfter: string;
  let groupId: number | undefined;
  let userId: number | undefined;

  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.origin === dexOrigin) return fetch(new URL(url.pathname + url.search, dexAddress), init);
    if (url.origin !== serverUrl) throw new Error('OIDC test refused to leave the local fixture');
    return fetch(url, init);
  };

  const dependencies = {
    request, redirectUri, createPkce, allowHttp: true,
    open: async (url: string) => {
      const authorize = new URL(url);
      expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authorize.searchParams.has('code_challenge')).toBe(true);
      const returned = await dexLogin(request, url);
      expect(returned.href.startsWith(redirectUri + '?')).toBe(true);
      return returned.href;
    },
  };

  async function profileToken(): Promise<string | null> {
    const response = await fetch(serverUrl + '/api/profile/', { headers: basic });
    expect(response.status).toBe(200);
    return (await response.json() as { auth_token: string | null }).auth_token;
  }

  function submitToken(providerId: string, clientId: string, idToken: string) {
    return request(serverUrl + headless + '/auth/provider/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ process: 'login', provider: providerId, token: { client_id: clientId, id_token: idToken } }),
    });
  }

  beforeAll(async () => {
    expect(serverUrl).toBe('http://localhost:8011');
    dexAddress = fixture('oidc-endpoint');
    expect(dexAddress).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:5556$/);

    paperlessBefore = fixture('oidc-paperless-process');
    providerIdsBefore = (await discoverBrowserSignIn(server, request, true)).map(({ id }) => id);
    fixture('oidc-add-app');
    paperlessAfter = fixture('oidc-paperless-process');
    const providers = await discoverBrowserSignIn(server, request, true);
    const native = providers.find(({ id }) => id === nativeProviderId);
    if (!native) throw new Error('Missing dynamically registered OIDC client');
    provider = native;

    const group = await fetch(`${serverUrl}/api/groups/`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ name: groupName, permissions: ['view_uisettings'] }),
    });
    expect(group.status).toBe(201);
    groupId = (await group.json() as { id: number }).id;
    const user = await fetch(`${serverUrl}/api/users/`, {
      method: 'POST', headers: adminHeaders,
      body: JSON.stringify({ username, email, password: testPassword, groups: [groupId] }),
    });
    expect(user.status).toBe(201);
    userId = (await user.json() as { id: number }).id;
  });

  afterAll(async () => {
    if (userId !== undefined) {
      await fetch(`${serverUrl}/api/users/${userId}/`, { method: 'DELETE', headers: adminHeaders });
    }
    if (groupId !== undefined) {
      await fetch(`${serverUrl}/api/groups/${groupId}/`, { method: 'DELETE', headers: adminHeaders });
    }
    if (paperlessAfter) fixture('oidc-remove-app');
  });

  test('discovers a hidden DB app in the already running Paperless process', async () => {
    expect(providerIdsBefore).toContain('dex');
    expect(providerIdsBefore).not.toContain(nativeProviderId);
    expect(paperlessBefore).toMatch(/^\S+ \S+$/);
    expect(paperlessAfter).toBe(paperlessBefore);
    expect(provider).toMatchObject({
      id: nativeProviderId,
      clientId: nativeClientId,
      discoveryUrl: dexOrigin + '/dex/.well-known/openid-configuration',
    });
    const page = await fetch(serverUrl + '/accounts/login/');
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html.includes('/accounts/oidc/dex/login/')).toBe(true);
    expect(html.includes('/accounts/oidc/dex-native/login/')).toBe(false);
  });

  test('rejects authorization without PKCE and code exchange without the right verifier', async () => {
    const missingChallenge = authorizeDex(await createPkce(), false);
    const plainChallenge = authorizeDex(await createPkce());
    plainChallenge.searchParams.set('code_challenge_method', 'plain');
    for (const authorize of [missingChallenge, plainChallenge]) {
      const connector = redirect(await request(authorize, { redirect: 'manual' }), authorize);
      const rejected = redirect(await request(connector, { redirect: 'manual' }), connector);
      expect(rejected.href.startsWith(redirectUri + '?')).toBe(true);
      expect(rejected.searchParams.get('error')).toBe('invalid_request');
      expect(rejected.searchParams.has('code')).toBe(false);
    }

    for (const verifier of [undefined, randomBytes(32).toString('hex')]) {
      const pkce = await createPkce();
      const callback = await dexLogin(request, authorizeDex(pkce).href);
      const code = callback.searchParams.get('code');
      if (!code) throw new Error('Missing S256-bound authorization code');
      const response = await exchangeDexCode(request, code, verifier);
      expect(response.status).toBe(400);
      expect((await response.json() as { id_token?: string }).id_token === undefined).toBe(true);
    }
  });

  test('rejects a valid Dex signature with a different expected audience or issuer', async () => {
    const idToken = await getDexIdToken(request);
    const responses = [
      await submitToken('dex', webClientId, idToken),
      await submitToken('dex-issuer-mismatch', nativeClientId, idToken),
    ];
    for (const response of responses) {
      expect(response.status).toBe(400);
      const body = await response.json() as { errors?: { code: string }[]; meta?: { access_token?: string } };
      expect(body.errors?.map(({ code }) => code)).toContain('invalid_token');
      expect(body.meta?.access_token === undefined).toBe(true);
    }
  });

  test('requires an explicit native link, reuses an existing DRF token and provisions a missing one', async () => {
    const idToken = await getDexIdToken(request);
    const { sub } = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')) as { sub?: string };
    if (!sub || userId === undefined) throw new Error('Missing synthetic account fixture');
    fixture('oidc-link-fixture', 'dex', sub, String(userId));
    await signInOnPaperlessWebsite(request);

    expect(await profileToken() === null).toBe(true);
    const unlinked = await signInWithBrowser(server, provider, dependencies);
    expect(unlinked.kind).toBe('account_unavailable');
    expect(await profileToken() === null).toBe(true);
    fixture('oidc-link-fixture', nativeProviderId, sub, String(userId));

    const generated = await fetch(`${serverUrl}/api/profile/generate_auth_token/`, { method: 'POST', headers: basic });
    expect(generated.status).toBe(200);
    const existingToken: unknown = await generated.json();
    expect(typeof existingToken === 'string').toBe(true);

    async function signInAndVerifyLogout() {
      let appSession: string | undefined;
      let responseToken: string | undefined;
      let logoutStatus: number | undefined;
      const wrapped: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.origin === serverUrl) {
          expect([headless + '/auth/provider/token', headless + '/auth/session']).toContain(url.pathname);
          expect(url.search).toBe('');
        }
        if (url.pathname === headless + '/auth/session' && init?.method === 'DELETE') {
          expect(new Headers(init.headers).get('X-Session-Token') === appSession).toBe(true);
          const beforeLogout = await request(input, { headers: init.headers });
          expect(beforeLogout.status).toBe(200);
        }
        const response = await request(input, init);
        if (url.pathname === headless + '/auth/provider/token') {
          expect(response.status).toBe(200);
          const { meta } = await response.clone().json() as {
            meta: { session_token?: string; access_token?: string };
          };
          appSession = meta.session_token;
          responseToken = meta.access_token;
        }
        if (url.pathname === headless + '/auth/session' && init?.method === 'DELETE') {
          logoutStatus = response.status;
        }
        return response;
      };
      const result = await signInWithBrowser(server, provider, { ...dependencies, request: wrapped });
      if (result.kind !== 'token') throw new Error(`The OIDC session returned ${result.kind}`);
      expect(result.token === responseToken).toBe(true);
      if (!appSession) throw new Error('Missing allauth session token');
      expect(logoutStatus).toBe(401);
      const afterLogout = await request(serverUrl + headless + '/auth/session', {
        headers: { 'X-Session-Token': appSession },
      });
      expect(afterLogout.status).toBe(410);

      const signedIn = await signIn(server, result, fetch, Date.now());
      if (signedIn.kind !== 'signed_in') throw new Error(`The API sign-in returned ${signedIn.kind}`);
      expect(signedIn.stored.account.apiVersion).toBe(10);
      expect(signedIn.stored.account.serverVersion).toBe('3.4.2');
      expect(signedIn.stored.account.username).toBe(username);
      return result.token;
    }

    expect((await signInAndVerifyLogout()) === existingToken).toBe(true);
    expect((await profileToken()) === existingToken).toBe(true);
    fixture('oidc-remove-token', String(userId));
    expect(await profileToken() === null).toBe(true);
    const newToken = await signInAndVerifyLogout();
    expect(newToken !== existingToken && newToken === await profileToken()).toBe(true);
  });
});
