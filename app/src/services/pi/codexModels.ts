import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

export const CODEX_PROVIDER = 'openai-codex';
export const CODEX_DEFAULT_MODEL = 'gpt-5.6-luna';

const CODEX_MODELS_CACHE_KEY = 'marginalia-codex-models-v2';
const CODEX_MODELS_ENDPOINT =
  'https://chatgpt.com/backend-api/codex/models?client_version=0.172.0';
const CODEX_SUPPORTED_API = 'responses-lite';

export interface CodexModelOption {
  provider: typeof CODEX_PROVIDER;
  id: string;
  label: string;
  api: string;
  supportsImage: boolean;
  defaultReasoningLevel?: string;
}

interface CodexModelsResponse {
  models?: Array<{
    slug?: unknown;
    display_name?: unknown;
    visibility?: unknown;
    supported_in_api?: unknown;
    use_responses_lite?: unknown;
    input_modalities?: unknown;
    default_reasoning_level?: unknown;
  }>;
}

interface CachedCodexModels {
  version: 1;
  fetchedAt: number;
  models: CodexModelOption[];
}

export class CodexModelCatalogError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'CodexModelCatalogError';
    this.status = status;
  }
}

const FALLBACK_CODEX_MODEL: CodexModelOption = {
  provider: CODEX_PROVIDER,
  id: CODEX_DEFAULT_MODEL,
  label: 'GPT-5.6-Luna',
  api: CODEX_SUPPORTED_API,
  supportsImage: true,
  defaultReasoningLevel: 'medium',
};

function getStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const payload = token.split('.')[1];
  if (!payload) return null;

  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
    return JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getCodexAccountId(token: string): string | null {
  const payload = decodeJwtPayload(token);
  const authClaims = payload?.['https://api.openai.com/auth'];
  if (authClaims && typeof authClaims === 'object') {
    const accountId = (authClaims as { chatgpt_account_id?: unknown }).chatgpt_account_id;
    if (typeof accountId === 'string' && accountId) return accountId;
  }

  const accountId = payload?.chatgpt_account_id;
  return typeof accountId === 'string' && accountId ? accountId : null;
}

function normalizeModels(response: CodexModelsResponse): CodexModelOption[] {
  const models = response.models ?? [];
  const normalized: CodexModelOption[] = [];

  for (const model of models) {
    const id = typeof model.slug === 'string' ? model.slug.trim() : '';
    const label = typeof model.display_name === 'string' ? model.display_name.trim() : id;
    const useResponsesLite = model.use_responses_lite === true;
    const inputModalities = Array.isArray(model.input_modalities)
      ? model.input_modalities.filter((item): item is string => typeof item === 'string')
      : [];
    const visibility = model.visibility;
    const supportedInApi = model.supported_in_api;

    if (!id || !label || visibility === 'hide' || supportedInApi !== true) continue;
    if (!useResponsesLite) {
      console.info('[Marginalia AI] codex_model_skipped', {
        model: id,
        api: 'responses-lite',
        reason: 'pi-ai-0.61.1-incompatible-api',
      });
      continue;
    }

    normalized.push({
      provider: CODEX_PROVIDER,
      id,
      label,
      api: CODEX_SUPPORTED_API,
      supportsImage: inputModalities.includes('image'),
      defaultReasoningLevel:
        typeof model.default_reasoning_level === 'string'
          ? model.default_reasoning_level
          : undefined,
    });
  }

  return normalized;
}

function validateCachedModels(value: unknown): CodexModelOption[] | null {
  if (!value || typeof value !== 'object') return null;
  const cached = value as Partial<CachedCodexModels>;
  if ((cached.version !== 1 && cached.version !== 2) || !Array.isArray(cached.models)) return null;

  const models = cached.models.filter(
    (model): model is CodexModelOption =>
      Boolean(
        model &&
          model.provider === CODEX_PROVIDER &&
          typeof model.id === 'string' &&
          typeof model.label === 'string' &&
          model.api === CODEX_SUPPORTED_API &&
          (cached.version === 1 || typeof model.supportsImage === 'boolean'),
      ),
  );
  return models.length > 0
    ? models.map((model) => ({ ...model, supportsImage: model.supportsImage !== false }))
    : null;
}

export function getCachedCodexModels(): CodexModelOption[] | null {
  const storage = getStorage();
  if (!storage) return null;

  try {
    return validateCachedModels(JSON.parse(storage.getItem(CODEX_MODELS_CACHE_KEY) || 'null'));
  } catch {
    return null;
  }
}

export function getFallbackCodexModels(): CodexModelOption[] {
  return [FALLBACK_CODEX_MODEL];
}

export function getCachedOrFallbackCodexModels(): CodexModelOption[] {
  return getCachedCodexModels() ?? getFallbackCodexModels();
}

export function getCodexModelOption(modelId: string): CodexModelOption | undefined {
  return getCachedOrFallbackCodexModels().find((model) => model.id === modelId);
}

export async function refreshCodexModels(accessToken: string): Promise<{
  models: CodexModelOption[];
  fetchedAt: number;
}> {
  const accountId = getCodexAccountId(accessToken);
  if (!accountId) {
    throw new CodexModelCatalogError('Codex account ID is unavailable. Re-authenticate with Codex CLI.');
  }

  const response = await tauriFetch(CODEX_MODELS_ENDPOINT, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'chatgpt-account-id': accountId,
      'OAI-Product-Sku': 'codex',
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    console.warn('[Marginalia AI] codex_models_http_error', {
      status: response.status,
      statusText: response.statusText,
    });
    throw new CodexModelCatalogError(
      `Codex model list request failed with HTTP ${response.status}.`,
      response.status,
    );
  }

  const body = (await response.json()) as CodexModelsResponse;
  const models = normalizeModels(body);
  if (models.length === 0) {
    throw new CodexModelCatalogError('Codex returned no compatible models.');
  }

  const fetchedAt = Date.now();
  const storage = getStorage();
  try {
    storage?.setItem(
      CODEX_MODELS_CACHE_KEY,
      JSON.stringify({ version: 1, fetchedAt, models } satisfies CachedCodexModels),
    );
  } catch {
    console.warn('[Marginalia AI] codex_models_cache_write_failed');
  }

  console.info('[Marginalia AI] codex_models_loaded', {
    source: 'chatgpt.com/backend-api/codex/models',
    count: models.length,
    cached: true,
  });
  return { models, fetchedAt };
}
