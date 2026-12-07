import { apiVersion } from '../paperless/client';
import type { Server } from './connect';

const headlessPath = '/api/auth/headless/app/v1';
const sessionHeader = 'X-Session-Token';
const timeoutMs = 15_000;

type JsonObject = Record<string, unknown>;
type SignInRequest = (url: string, init?: RequestInit) => Promise<Pick<Response, 'status' | 'headers' | 'redirected' | 'json'>>;

export type BrowserProvider = { id: string; name: string; clientId: string | null; discoveryUrl: string | null };
export type BrowserProviderSettings = { clientId: string; discoveryUrl: string };

export type BrowserSignInResult =
  | { kind: 'token'; token: string }
  | { kind: 'cancelled' | 'failed' | 'missing_token' | 'account_unavailable' | 'second_factor_required' };

type Transport = { request: SignInRequest; allowHttp?: boolean };
type BrowserSignInDependencies = Transport & {
  redirectUri: string;
  open: (url: string, redirectUri: string) => Promise<string | null>;
  createPkce: () => Promise<{ state: string; verifier: string; challenge: string }>;
};

function object(value: unknown): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as JsonObject : {};
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function endpoint(value: unknown, allowHttp: boolean): URL | null {
  if (!nonempty(value)) return null;
  try {
    const url = new URL(value);
    const allowed = url.protocol === 'https:' || (allowHttp && url.protocol === 'http:');
    return allowed && !url.username && !url.password && !url.hash ? url : null;
  } catch {
    return null;
  }
}

function paperlessHeaders(server: Server, session?: string): Headers {
  const headers = new Headers(server.headers);
  headers.delete('Cookie');
  headers.delete(sessionHeader);
  headers.set('Accept', `application/json; version=${apiVersion}`);
  if (session !== undefined) headers.set(sessionHeader, session);
  return headers;
}

async function requestJson(
  request: SignInRequest, url: string, init: RequestInit, maxWait = timeoutMs,
): Promise<{ status: number; body: JsonObject }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), maxWait);
  try {
    const response = await request(url, {
      ...init, credentials: 'omit', redirect: 'error', signal: controller.signal,
    });
    const mediaType = response.headers.get('content-type')?.split(';')[0].trim();
    if (response.redirected || mediaType?.toLowerCase() !== 'application/json') {
      throw new Error('Expected an OAuth or Paperless JSON response');
    }
    return { status: response.status, body: object(await response.json()) };
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverBrowserSignIn(
  server: Server, request: SignInRequest, allowHttp = false,
): Promise<BrowserProvider[]> {
  if (!endpoint(server.baseUrl, allowHttp)) return [];
  try {
    const { status, body } = await requestJson(request, server.baseUrl + headlessPath + '/config', {
      headers: paperlessHeaders(server),
    });
    const providers = object(object(body.data).socialaccount).providers;
    if (status !== 200 || !Array.isArray(providers)) return [];
    return providers.flatMap((entry): BrowserProvider[] => {
      const provider = object(entry);
      const { id, name, client_id: clientId, openid_configuration_url: discoveryUrl, flows } = provider;
      if (!nonempty(id) || !Array.isArray(flows) || !flows.includes('provider_token')) return [];
      return [{
        id,
        name: nonempty(name) ? name : id,
        clientId: nonempty(clientId) ? clientId : null,
        discoveryUrl: nonempty(discoveryUrl) ? discoveryUrl : null,
      }];
    });
  } catch {
    return [];
  }
}

export function resolveBrowserProvider(
  provider: BrowserProvider, settings?: BrowserProviderSettings,
): (BrowserProvider & BrowserProviderSettings) | null {
  const clientId = provider.clientId ?? settings?.clientId.trim();
  const discoveryUrl = provider.discoveryUrl ?? settings?.discoveryUrl.trim();
  if (!nonempty(clientId) || !nonempty(discoveryUrl) || !endpoint(discoveryUrl, false)) return null;
  return { ...provider, clientId, discoveryUrl };
}

function authorizationCode(
  callback: string, redirectUri: string, state: string, issuer: string, requireIssuer: boolean,
): string | null {
  if (!callback.startsWith(redirectUri + '?') || callback.includes('#')) return null;
  const query = new URLSearchParams(callback.slice(redirectUri.length + 1));
  const codes = query.getAll('code');
  const states = query.getAll('state');
  const issuers = query.getAll('iss');
  if (query.has('error') || states.length !== 1 || states[0] !== state || codes.length !== 1 || !nonempty(codes[0])) {
    return null;
  }
  if (issuers.length === 0 ? requireIssuer : issuers.length !== 1 || issuers[0] !== issuer) return null;
  return codes[0];
}

export async function signInWithBrowser(
  server: Server, provider: BrowserProvider, dependencies: BrowserSignInDependencies,
): Promise<BrowserSignInResult> {
  const { request, open, createPkce, redirectUri, allowHttp = false } = dependencies;
  const failed = { kind: 'failed' } as const;
  const discovery = endpoint(provider.discoveryUrl, allowHttp);
  if (!endpoint(server.baseUrl, allowHttp) || !discovery || !nonempty(provider.clientId)) return failed;
  const headless = server.baseUrl + headlessPath;
  try {
    const metadata = await requestJson(request, discovery.href, { headers: { Accept: 'application/json' } });
    const { issuer, authorization_endpoint, token_endpoint, code_challenge_methods_supported } = metadata.body;
    const authorize = endpoint(authorization_endpoint, allowHttp);
    const exchange = endpoint(token_endpoint, allowHttp);
    if (metadata.status !== 200 || !nonempty(issuer) || !endpoint(issuer, allowHttp) || !authorize || !exchange
      || (Array.isArray(code_challenge_methods_supported) && !code_challenge_methods_supported.includes('S256'))) return failed;

    const { state, verifier, challenge } = await createPkce();
    const parameters = {
      response_type: 'code', client_id: provider.clientId, redirect_uri: redirectUri,
      scope: 'openid profile email', state, code_challenge: challenge, code_challenge_method: 'S256',
    };
    for (const [key, value] of Object.entries(parameters)) authorize.searchParams.set(key, value);
    // Let the provider reuse its browser session and apply its own consent policy.
    authorize.searchParams.delete('prompt');
    const callback = await open(authorize.href, redirectUri);
    if (callback === null) return { kind: 'cancelled' };
    const code = authorizationCode(
      callback, redirectUri, state, issuer, metadata.body.authorization_response_iss_parameter_supported === true,
    );
    if (code === null) return failed;

    const token = await requestJson(request, exchange.href, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: provider.clientId, code,
        redirect_uri: redirectUri, code_verifier: verifier,
      }).toString(),
    });
    const idToken = token.body.id_token;
    if (token.status !== 200 || !nonempty(idToken)) return failed;

    const headers = paperlessHeaders(server);
    headers.set('Content-Type', 'application/json');
    const authenticated = await requestJson(request, headless + '/auth/provider/token', {
      method: 'POST',
      headers,
      body: JSON.stringify({ process: 'login', provider: provider.id, token: { client_id: provider.clientId, id_token: idToken } }),
    });
    const meta = object(authenticated.body.meta);
    const session = meta.session_token;
    if (nonempty(session)) {
      const logout = await requestJson(request, headless + '/auth/session', {
        method: 'DELETE', headers: paperlessHeaders(server, session),
      }, 5000);
      // Allauth answers 401 with an anonymous session after logout, or 410 if it already expired.
      if (logout.status !== 410 && (logout.status !== 401 || object(logout.body.meta).is_authenticated !== false)) {
        return failed;
      }
    }
    if (authenticated.status === 401) {
      const flows = object(authenticated.body.data).flows;
      const pending = Array.isArray(flows)
        ? flows.map(object).filter((flow) => flow.is_pending === true).map((flow) => flow.id) : [];
      if (pending.includes('mfa_authenticate')) return { kind: 'second_factor_required' };
      if (pending.includes('provider_signup') || pending.includes('verify_email')) return { kind: 'account_unavailable' };
    }
    if (authenticated.status === 403) return { kind: 'account_unavailable' };
    if (authenticated.status !== 200 || meta.is_authenticated !== true || !nonempty(session)) return failed;
    const apiToken = meta.access_token;
    if (typeof apiToken !== 'string' || !/^[a-f0-9]{40}$/i.test(apiToken)) return { kind: 'missing_token' };
    return { kind: 'token', token: apiToken };
  } catch {
    return failed;
  }
}
