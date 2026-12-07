import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { copy } from '../copy';
import { useColors } from '../theme';
import { Button } from '../ui/Button';
import type { BrowserProvider } from './oidc';

type Props = {
  providers: BrowserProvider[];
  activeProvider: BrowserProvider | null;
  disabled: boolean;
  onSelect: (provider: BrowserProvider) => void;
  children?: ReactNode;
};

function providerKey(provider: BrowserProvider): string {
  return JSON.stringify([provider.id, provider.clientId]);
}

export function BrowserSignInOptions({
  providers, activeProvider, disabled, onSelect, children,
}: Props) {
  const colors = useColors();
  if (providers.length === 0) return children ?? null;

  const activeKey = activeProvider === null ? null : providerKey(activeProvider);
  return (
    <View style={styles.section}>
      <Text style={[styles.help, { color: colors.inkMuted }]}>{copy.signIn.browserSignInHelp}</Text>
      <View style={styles.buttons}>
        {providers.map((provider) => {
          const key = providerKey(provider);
          return (
            <Button
              key={key}
              label={copy.signIn.signInWithProvider(provider.name)}
              onPress={() => onSelect(provider)}
              variant="tonal"
              icon="key"
              large
              busy={activeKey === key}
              disabled={disabled || (activeKey !== null && activeKey !== key)}
            />
          );
        })}
      </View>
      {children}
      <View style={styles.divider}>
        <View style={[styles.line, { backgroundColor: colors.line }]} />
        <Text style={{ color: colors.inkMuted }}>{copy.signIn.or}</Text>
        <View style={[styles.line, { backgroundColor: colors.line }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12, marginBlockEnd: 16 },
  help: { fontSize: 14, lineHeight: 20 },
  buttons: { gap: 8 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBlockStart: 4 },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
});
