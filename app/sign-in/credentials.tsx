import { fetch } from 'expo/fetch';
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { copy } from '../../src/copy';
import { useSession } from '../../src/session';
import { BrowserSignInOptions } from '../../src/signin/BrowserSignInOptions';
import { type Credentials, type Server, signIn } from '../../src/signin/connect';
import { useSignInDraft } from '../../src/signin/draft';
import {
  type BrowserProvider, type BrowserProviderSettings, discoverBrowserSignIn, resolveBrowserProvider, signInWithBrowser,
} from '../../src/signin/oidc';
import { systemBrowser } from '../../src/signin/oidc-native';
import { touchTarget, useColors } from '../../src/theme';
import { Button } from '../../src/ui/Button';
import { Field } from '../../src/ui/Field';
import { Icon } from '../../src/ui/Icon';
import { BackBar } from '../../src/ui/TopBar';

export default function CredentialsScreen() {
  const draft = useSignInDraft();
  if (draft.server === null) {
    return <Redirect href="/sign-in" />;
  }
  return <CredentialsForm server={draft.server} />;
}

function CredentialsForm({ server }: { server: Server }) {
  const colors = useColors();
  const router = useRouter();
  const draft = useSignInDraft();
  const session = useSession();
  const [method, setMethod] = useState<'password' | 'token'>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordShown, setPasswordShown] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [activeProvider, setActiveProvider] = useState<BrowserProvider | null>(null);
  const [providers, setProviders] = useState<BrowserProvider[]>([]);
  const [browserSetup, setBrowserSetup] = useState<(BrowserProviderSettings & { provider: BrowserProvider }) | null>(null);
  const [browserMessage, setBrowserMessage] = useState<string | null>(null);
  const browserInFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (server.isHttp) return;
    let current = true;
    void discoverBrowserSignIn(server, fetch).then((entries) => {
      if (current) setProviders(entries);
    });
    return () => { current = false; };
  }, [server]);

  const browserBusy = activeProvider !== null;
  const ready =
    method === 'token' ? token.trim() !== '' : username.trim() !== '' && password !== '' && code?.trim() !== '';

  async function onSignIn() {
    const credentials: Credentials =
      method === 'token' ? { kind: 'token', token } : { kind: 'password', username, password, code };
    setBusy(true);
    const result = await signIn(server, credentials, fetch, Date.now());
    if (result.kind === 'signed_in') {
      await session.signIn(result.stored);
      return;
    }
    setBusy(false);
    if (result.kind === 'code_required') {
      setCode('');
      return;
    }
    draft.update({
      attempt: {
        address: draft.address.trim(),
        host: server.host,
        isHttp: server.isHttp,
        headerNames: Object.keys(server.headers),
        method,
        failure: result.failure,
      },
    });
    router.push('/sign-in/failed');
  }

  async function onBrowserSignIn(selected: BrowserProvider, settings?: BrowserProviderSettings) {
    if (browserInFlight.current) return;
    browserInFlight.current = true;
    setActiveProvider(selected);
    setBrowserMessage(null);
    try {
      if (!settings && (selected.clientId === null || selected.discoveryUrl === null)) {
        setBrowserSetup((previous) =>
          previous?.provider.id === selected.id && previous.provider.clientId === selected.clientId
            ? { ...previous, provider: selected }
            : { provider: selected, clientId: '', discoveryUrl: '' });
        return;
      }
      const provider = resolveBrowserProvider(selected, settings);
      if (!provider) {
        setBrowserMessage(copy.signIn.browserInvalidSettings);
        return;
      }
      if (!settings) setBrowserSetup(null);

      const result = await signInWithBrowser(server, provider, { ...systemBrowser, request: fetch });
      if (!mounted.current) return;
      switch (result.kind) {
        case 'cancelled':
          return;
        case 'failed':
          setBrowserMessage(copy.signIn.browserFailed);
          return;
        case 'missing_token':
          setBrowserMessage(copy.signIn.browserMissingToken);
          return;
        case 'account_unavailable':
          setBrowserMessage(copy.signIn.browserAccountUnavailable);
          return;
        case 'second_factor_required':
          setBrowserMessage(copy.signIn.browserPaperlessMfa);
          return;
        case 'token': {
          const connection = await signIn(
            server, result, (url, init) => fetch(url, { ...init, redirect: 'error', credentials: 'omit' }), Date.now(),
          );
          if (!mounted.current) return;
          if (connection.kind === 'signed_in') {
            await session.signIn(connection.stored);
          } else {
            setBrowserMessage(copy.signIn.browserFailed);
          }
          return;
        }
      }
    } catch {
      if (mounted.current) setBrowserMessage(copy.signIn.browserFailed);
    } finally {
      browserInFlight.current = false;
      if (mounted.current) setActiveProvider(null);
    }
  }

  return (
    <SafeAreaView style={styles.fill}>
      <BackBar />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={[styles.found, { backgroundColor: colors.successSoft }]}>
          <Icon name="passed" color={colors.success} />
          <Text style={[styles.grow, styles.body, { color: colors.ink }]}>{copy.signIn.found(server.host)}</Text>
          <Button label={copy.signIn.change} onPress={() => router.back()} variant="text" />
        </View>

        {server.isHttp && (
          <View style={[styles.notice, { backgroundColor: colors.warningSoft }]}>
            <Icon name="alert" color={colors.warning} size={18} />
            <Text style={[styles.grow, styles.noticeText, { color: colors.ink }]}>{copy.signIn.plainHttpWarning}</Text>
          </View>
        )}

        {!server.isHttp && (
          <BrowserSignInOptions
            providers={providers}
            activeProvider={activeProvider}
            disabled={busy}
            onSelect={(provider) => void onBrowserSignIn(provider)}
          >
            {browserSetup !== null && (
              <View style={styles.browserSettings}>
                <Text accessibilityRole="header" style={[styles.body, { color: colors.ink }]}>
                  {copy.signIn.browserProviderSettings(browserSetup.provider.name)}
                </Text>
                {browserSetup.provider.clientId === null && (
                  <Field
                    label={copy.signIn.browserClientId}
                    value={browserSetup.clientId}
                    onChangeText={(clientId) => setBrowserSetup({ ...browserSetup, clientId })}
                    plainText
                  />
                )}
                {browserSetup.provider.discoveryUrl === null && (
                  <Field
                    label={copy.signIn.browserDiscoveryUrl}
                    value={browserSetup.discoveryUrl}
                    onChangeText={(discoveryUrl) => setBrowserSetup({ ...browserSetup, discoveryUrl })}
                    keyboardType="url"
                    autoComplete="url"
                    plainText
                  />
                )}
                <Button
                  label={copy.signIn.continue}
                  onPress={() => void onBrowserSignIn(browserSetup.provider, browserSetup)}
                  disabled={busy || browserBusy}
                  variant="outline"
                />
              </View>
            )}
            {browserMessage !== null && (
              <Text accessibilityLiveRegion="polite" style={[styles.noticeText, { color: colors.ink }]}>
                {browserMessage}
              </Text>
            )}
          </BrowserSignInOptions>
        )}

        <View style={styles.stack}>
          {method === 'password' ? (
            <>
              <Field
                label={copy.signIn.usernameLabel}
                value={username}
                onChangeText={setUsername}
                autoComplete="username"
                plainText
              />
              <Field
                label={copy.signIn.passwordLabel}
                value={password}
                onChangeText={setPassword}
                autoComplete="current-password"
                secureTextEntry={!passwordShown}
                plainText
                trailing={
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={passwordShown ? copy.signIn.hidePassword : copy.signIn.showPassword}
                    onPress={() => setPasswordShown(!passwordShown)}
                    style={styles.iconButton}
                  >
                    <Icon name="eye" color={colors.inkMuted} />
                  </Pressable>
                }
              />
              {code !== null && (
                <>
                  <View style={[styles.notice, { backgroundColor: colors.accentSoft }]}>
                    <Icon name="shield" color={colors.onAccentSoft} size={18} />
                    <Text style={[styles.grow, styles.noticeText, { color: colors.onAccentSoft }]}>
                      {copy.signIn.codeAsked}
                    </Text>
                  </View>
                  <Field
                    label={copy.signIn.codeLabel}
                    value={code}
                    onChangeText={setCode}
                    placeholder={copy.signIn.codePlaceholder}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    autoFocus
                    plainText
                  />
                </>
              )}
            </>
          ) : (
            <Field
              label={copy.signIn.tokenLabel}
              value={token}
              onChangeText={setToken}
              help={copy.signIn.tokenHelp}
              secureTextEntry
              plainText
            />
          )}
          <Button label={copy.signIn.signIn} onPress={onSignIn} large busy={busy} disabled={!ready || browserBusy} />
          <View style={styles.center}>
            <Button
              label={method === 'password' ? copy.signIn.useToken : copy.signIn.usePassword}
              onPress={() => setMethod(method === 'password' ? 'token' : 'password')}
              variant="text"
              icon="key"
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  center: { alignItems: 'center' },
  content: { paddingInline: 20, paddingBlockEnd: 32 },
  body: { fontSize: 15 },
  found: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBlock: 6,
    paddingInlineStart: 16,
    paddingInlineEnd: 4,
    borderRadius: 12,
    marginBlockEnd: 16,
  },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingBlock: 12, paddingInline: 14, borderRadius: 12, marginBlockEnd: 16 },
  noticeText: { fontSize: 14.5 },
  stack: { gap: 16 },
  browserSettings: { gap: 8 },
  iconButton: { width: touchTarget, height: touchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: 999 },
});
