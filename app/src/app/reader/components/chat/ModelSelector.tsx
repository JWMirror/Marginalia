'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiRefreshCw } from 'react-icons/fi';
import { useChatStore } from '@/store/chatStore';
import { useApiKeyStore } from '@/store/apiKeyStore';
import {
  CODEX_DEFAULT_MODEL,
  CODEX_PROVIDER,
  getCachedOrFallbackCodexModels,
  refreshCodexModels,
  type CodexModelOption,
} from '@/services/pi/codexModels';

const ANTHROPIC_MODELS = [
  { provider: 'anthropic', id: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { provider: 'anthropic', id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
];

type ModelOption = {
  provider: string;
  id: string;
  label: string;
  api?: string;
};

const ModelSelector: React.FC = () => {
  const { provider, modelId, modelApi, hasUserSelectedModel, setModel } = useChatStore();
  const { getConfiguredProviders, getKey, loadExternalTokens } = useApiKeyStore();
  const [codexModels, setCodexModels] = useState<CodexModelOption[]>(() =>
    getCachedOrFallbackCodexModels(),
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const isRefreshingRef = useRef(false);

  const configured = getConfiguredProviders();
  const hasCodexAuth = configured.includes(CODEX_PROVIDER);

  const refreshModels = useCallback(async () => {
    if (!hasCodexAuth || isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    setIsRefreshing(true);
    setRefreshError(null);
    try {
      const authResult = await loadExternalTokens();
      if (authResult.codex !== 'loaded') {
        throw new Error('Codex authentication is unavailable.');
      }
      const token = getKey(CODEX_PROVIDER);
      if (!token) throw new Error('Codex authentication is unavailable.');
      const result = await refreshCodexModels(token);
      setCodexModels(result.models);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to refresh Codex models.';
      setRefreshError(message);
      console.warn('[Marginalia AI] codex_models_refresh_failed', {
        error: message.slice(0, 200),
        usingCachedModels: true,
      });
    } finally {
      isRefreshingRef.current = false;
      setIsRefreshing(false);
    }
  }, [getKey, hasCodexAuth, loadExternalTokens]);

  useEffect(() => {
    if (hasCodexAuth) void refreshModels();
  }, [hasCodexAuth, refreshModels]);

  const available = useMemo<ModelOption[]>(
    () => [
      ...(configured.includes('anthropic') ? ANTHROPIC_MODELS : []),
      ...(hasCodexAuth ? codexModels : []),
    ],
    [configured, hasCodexAuth, codexModels],
  );
  const current = available.find((m) => m.provider === provider && m.id === modelId);

  useEffect(() => {
    if (available.length === 0) return;
    const shouldPreferCodex =
      hasCodexAuth && !hasUserSelectedModel && provider !== CODEX_PROVIDER;
    if (current && !shouldPreferCodex) return;
    const fallback =
      available.find((m) => m.provider === CODEX_PROVIDER && m.id === CODEX_DEFAULT_MODEL) ||
      available.find((m) => m.provider === CODEX_PROVIDER) ||
      available[0];
    if (fallback) setModel(fallback.provider, fallback.id, fallback.api, false);
  }, [
    available,
    current,
    hasCodexAuth,
    hasUserSelectedModel,
    provider,
    setModel,
  ]);

  useEffect(() => {
    if (!current || current.provider !== provider || current.id !== modelId) return;
    if (current.api !== modelApi) setModel(current.provider, current.id, current.api, false);
  }, [current, modelApi, modelId, provider, setModel]);

  if (available.length === 0) {
    return <span className='text-xs text-base-content/50 px-1'>{modelId} (no auth)</span>;
  }

  const refreshTitle = refreshError
    ? `Refresh failed: ${refreshError}`
    : 'Refresh Codex models';

  return (
    <div className='flex min-w-0 items-center gap-1'>
      <select
        className='select select-ghost select-xs text-xs max-w-[200px]'
        value={`${provider}:${modelId}`}
        onChange={(e) => {
          const [selectedProvider, ...rest] = e.target.value.split(':');
          const selectedId = rest.join(':');
          const selected = available.find(
            (m) => m.provider === selectedProvider && m.id === selectedId,
          );
          if (selectedProvider && selectedId && selected) {
            setModel(selectedProvider, selectedId, selected.api);
          }
        }}
      >
        {available.map((m) => (
          <option key={`${m.provider}:${m.id}`} value={`${m.provider}:${m.id}`}>
            {m.label}
          </option>
        ))}
      </select>
      {hasCodexAuth && (
        <button
          type='button'
          className='btn btn-ghost btn-xs btn-square'
          onClick={() => void refreshModels()}
          disabled={isRefreshing}
          title={refreshTitle}
          aria-label={refreshTitle}
        >
          <FiRefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
        </button>
      )}
    </div>
  );
};

export default ModelSelector;
