import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytes } from 'expo-crypto';
import { getCustomTabsSupportingBrowsersAsync, openAuthSessionAsync } from 'expo-web-browser';
import { Platform } from 'react-native';

import { oidcCallback } from './oidc-callback';

function randomHex(): string {
  return Array.from(getRandomBytes(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const systemBrowser = {
  redirectUri: oidcCallback,
  async createPkce() {
    const verifier = randomHex();
    const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier, { encoding: CryptoEncoding.BASE64 });
    const challenge = digest.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    return { state: randomHex(), verifier, challenge };
  },
  async open(url: string, redirectUri: string) {
    let browserPackage: string | undefined;
    if (Platform.OS === 'android') {
      browserPackage = (await getCustomTabsSupportingBrowsersAsync()).defaultBrowserPackage;
      if (!browserPackage) throw new Error('No default Android browser');
    }
    const result = await openAuthSessionAsync(url, redirectUri, { browserPackage, preferEphemeralSession: false });
    return result.type === 'success' ? result.url : null;
  },
};
