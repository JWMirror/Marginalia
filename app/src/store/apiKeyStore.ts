import { create } from 'zustand';

export type ExternalTokenLoadResult = {
  codex: 'loaded' | 'missing' | 'expired' | 'error';
};

interface ApiKeyState {
  keys: Record<string, string>;
  getKey: (provider: string) => string | undefined;
  setKey: (provider: string, key: string) => void;
  removeKey: (provider: string) => void;
  getConfiguredProviders: () => string[];
  loadExternalTokens: () => Promise<ExternalTokenLoadResult>;
}

function getJwtExpiry(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;

  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
    const claims = JSON.parse(decoded) as { exp?: unknown };
    return typeof claims.exp === 'number' ? claims.exp : null;
  } catch {
    // Some OAuth access tokens may not be JWTs. Let the server validate those.
    return null;
  }
}

function isExpired(token: string): boolean {
  const expiry = getJwtExpiry(token);
  // Include a small clock-skew window so we do not send a token that is about
  // to expire while the request is being created.
  return expiry !== null && expiry * 1000 <= Date.now() + 30_000;
}

export const useApiKeyStore = create<ApiKeyState>()((set, get) => ({
  keys: {},
  getKey: (provider: string) => get().keys[provider],
  setKey: (provider: string, key: string) =>
    set((state) => ({ keys: { ...state.keys, [provider]: key } })),
  removeKey: (provider: string) =>
    set((state) => {
      const { [provider]: _, ...rest } = state.keys;
      return { keys: rest };
    }),
  getConfiguredProviders: () =>
    Object.entries(get().keys)
      .filter(([_, v]) => v.length > 0)
      .map(([k]) => k),
  loadExternalTokens: async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    const result: ExternalTokenLoadResult = { codex: 'missing' };

    // Try to load OAuth token from Claude Code keychain on macOS
    try {
      const stdout = await invoke<string>('read_keychain_item', {
        service: 'Claude Code-credentials',
      });
      if (stdout) {
        const data = JSON.parse(stdout);
        const oauth = data.claudeAiOauth;
        if (oauth?.accessToken?.includes('sk-ant-oat')) {
          set((state) => ({
            keys: { ...state.keys, anthropic: oauth.accessToken },
          }));
        }
      }
    } catch {
      // Not on macOS or no Claude Code credentials — ignore
    }

    // Read OpenAI Codex token from ~/.codex/auth.json every time this function
    // is called. The Codex CLI can refresh this file while Marginalia remains
    // open, so this must not rely on the value loaded during mount.
    try {
      const { homeDir } = await import('@tauri-apps/api/path');
      const home = await homeDir();
      const codexPath = `${home.endsWith('/') ? home : home + '/'}.codex/auth.json`;
      const content = await invoke<string>('read_file_contents', {
        path: codexPath,
      });
      if (content) {
        const data = JSON.parse(content) as {
          tokens?: { access_token?: unknown };
        };
        const accessToken = data.tokens?.access_token;
        if (typeof accessToken === 'string' && accessToken.length > 0 && !isExpired(accessToken)) {
          set((state) => ({
            keys: { ...state.keys, 'openai-codex': accessToken },
          }));
          result.codex = 'loaded';
          console.info('[Marginalia AI] codex_auth_loaded', {
            source: '~/.codex/auth.json',
            accessTokenPresent: true,
            accessTokenExpired: false,
          });
        } else {
          set((state) => {
            const { 'openai-codex': _, ...keys } = state.keys;
            return { keys };
          });
          result.codex = accessToken ? 'expired' : 'missing';
          console.warn('[Marginalia AI] codex_auth_unavailable', {
            source: '~/.codex/auth.json',
            accessTokenPresent: Boolean(accessToken),
            accessTokenExpired: typeof accessToken === 'string' && isExpired(accessToken),
          });
        }
      } else {
        set((state) => {
          const { 'openai-codex': _, ...keys } = state.keys;
          return { keys };
        });
        result.codex = 'missing';
        console.warn('[Marginalia AI] codex_auth_unavailable', {
          source: '~/.codex/auth.json',
          accessTokenPresent: false,
          accessTokenExpired: false,
        });
      }
    } catch {
      set((state) => {
        const { 'openai-codex': _, ...keys } = state.keys;
        return { keys };
      });
      result.codex = 'error';
      console.warn('[Marginalia AI] codex_auth_read_failed', {
        source: '~/.codex/auth.json',
      });
    }

    return result;
  },
}));
