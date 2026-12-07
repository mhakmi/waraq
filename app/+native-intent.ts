import { oidcCallback } from '../src/signin/oidc-callback';

export function redirectSystemPath({ path }: { path: string }): string | null {
  // The browser session handles this callback without opening a screen.
  return path === oidcCallback || path.startsWith(oidcCallback + '?') ? null : path;
}
