import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '../ui/Button';
import { BrowserSignInOptions } from './BrowserSignInOptions';
import type { BrowserProvider } from './oidc';

vi.mock('react-native', () => ({
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
  useColorScheme: () => 'light',
  Text: 'Text',
  View: 'View',
}));

vi.mock('../ui/Button', () => ({ Button: () => null }));

type ElementProps = { children?: ReactNode; label?: string; onPress?: () => void };

function descendants(node: ReactNode): ReactElement<ElementProps>[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<ElementProps>(child) ? [child, ...descendants(child.props.children)] : [],
  );
}

const authentik: BrowserProvider = { id: 'authentik', name: 'Authentik', clientId: null, discoveryUrl: null };
const microsoft: BrowserProvider = { ...authentik, id: 'microsoft', name: 'Microsoft Entra' };

function render(providers: BrowserProvider[]) {
  const onSelect = vi.fn();
  const options = BrowserSignInOptions({
    providers,
    activeProvider: null,
    disabled: false,
    onSelect,
  });
  const nodes = descendants(options);
  return { options, buttons: nodes.filter((node) => node.type === Button), onSelect };
}

describe('BrowserSignInOptions', () => {
  it('labels a single provider with its configured name', () => {
    const { buttons } = render([authentik]);
    expect(buttons.map(({ props }) => props.label)).toEqual(['Sign in with Authentik']);
  });

  it('shows multiple providers and passes the selected configuration', () => {
    const { buttons, onSelect } = render([authentik, microsoft]);
    expect(buttons.map(({ props }) => props.label)).toEqual([
      'Sign in with Authentik', 'Sign in with Microsoft Entra',
    ]);
    buttons[1].props.onPress?.();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(microsoft);
  });

  it('hides the provider section when no providers are available', () => {
    expect(render([]).options).toBeNull();
  });
});
