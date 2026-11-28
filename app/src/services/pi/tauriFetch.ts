/**
 * Proxy all LLM API requests through Tauri's native HTTP client.
 * Browser-based fetch sends Origin headers that trigger CORS rejections
 * from providers like Anthropic and OpenAI. Routing all non-local
 * requests through Tauri's HTTP plugin avoids this entirely.
 */
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { streamSimple } from '@mariozechner/pi-ai';
import type { Model, Context, SimpleStreamOptions } from '@mariozechner/pi-ai';

let installed = false;

type SseDiagnostics = {
  chunks: number;
  bytes: number;
  events: number;
  crlfEvents: number;
  lfEvents: number;
  responseCompleted: boolean;
  responseFailed: boolean;
  providerError: boolean;
  textDeltas: number;
};

function safeEndpoint(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-endpoint>';
  }
}

function redactError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/Bearer\s+\S+/gi, 'Bearer <redacted>')
    .replace(/(?:access_token|refresh_token|authorization)[=:][^\s,;]+/gi, '$1=<redacted>')
    .replace(/sk-[A-Za-z0-9._-]+/g, '<redacted>')
    .slice(0, 300);
}

function logHttpDiagnostic(event: string, details: Record<string, unknown>): void {
  console.info(`[Marginalia AI] ${event}`, details);
}

function instrumentSseResponse(response: Response, endpoint: string): Response {
  if (!response.body) {
    console.warn('[Marginalia AI] sse_response_missing_body', {
      endpoint,
      status: response.status,
    });
    return response;
  }

  const diagnostics: SseDiagnostics = {
    chunks: 0,
    bytes: 0,
    events: 0,
    crlfEvents: 0,
    lfEvents: 0,
    responseCompleted: false,
    responseFailed: false,
    providerError: false,
    textDeltas: 0,
  };
  let buffer = '';
  const decoder = new TextDecoder();

  const inspectEvent = (event: string) => {
    diagnostics.events += 1;
    if (event.includes('\r\n\r\n')) diagnostics.crlfEvents += 1;
    if (event.includes('\n\n')) diagnostics.lfEvents += 1;

    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n');
    if (!data || data === '[DONE]') return;

    try {
      const parsed = JSON.parse(data) as { type?: unknown };
      if (parsed.type === 'response.completed' || parsed.type === 'response.done') {
        diagnostics.responseCompleted = true;
      }
      if (parsed.type === 'response.failed') diagnostics.responseFailed = true;
      if (parsed.type === 'error') diagnostics.providerError = true;
      if (parsed.type === 'response.output_text.delta') diagnostics.textDeltas += 1;
    } catch {
      // Do not log response data; the provider payload may contain sensitive content.
    }
  };

  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      diagnostics.chunks += 1;
      diagnostics.bytes += chunk.byteLength;
      buffer += decoder.decode(chunk, { stream: true });

      let separatorIndex = buffer.search(/\r?\n\r?\n/);
      while (separatorIndex !== -1) {
        const separator = buffer.match(/\r?\n\r?\n/)?.[0] ?? '\n\n';
        inspectEvent(buffer.slice(0, separatorIndex) + separator);
        buffer = buffer.slice(separatorIndex + separator.length);
        separatorIndex = buffer.search(/\r?\n\r?\n/);
      }
      controller.enqueue(chunk);
    },
    flush() {
      buffer += decoder.decode();
      if (buffer.trim()) inspectEvent(buffer);
      logHttpDiagnostic('sse_stream_end', {
        endpoint,
        chunks: diagnostics.chunks,
        bytes: diagnostics.bytes,
        events: diagnostics.events,
        crlfEvents: diagnostics.crlfEvents,
        lfEvents: diagnostics.lfEvents,
        responseCompleted: diagnostics.responseCompleted,
        responseFailed: diagnostics.responseFailed,
        providerError: diagnostics.providerError,
        textDeltas: diagnostics.textDeltas,
      });
    },
  }));

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** Headers to strip so providers don't treat this as a browser request. */
const STRIP_HEADERS = new Set([
  'anthropic-dangerous-direct-browser-access',
  'origin',
]);

function isLocalUrl(url: string): boolean {
  return url.startsWith('/') || url.includes('localhost') || url.includes('127.0.0.1');
}

function installTauriFetchProxy(): void {
  if (installed) return;
  installed = true;

  const originalFetch = globalThis.fetch;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input
      : input instanceof URL ? input.toString()
      : (input as Request).url;

    if (!isLocalUrl(url) && init) {
      const cleaned = new Headers();
      const source = new Headers(init.headers);
      source.forEach((v, k) => {
        if (!STRIP_HEADERS.has(k.toLowerCase())) cleaned.set(k, v);
      });
      // Empty origin so the plugin removes it (requires unsafe-headers feature)
      cleaned.set('origin', '');

      const endpoint = safeEndpoint(url);
      return tauriFetch(url, { ...init, headers: cleaned })
        .then((response) => {
          logHttpDiagnostic('http_response', {
            endpoint,
            status: response.status,
            statusText: response.statusText,
            contentType: response.headers.get('content-type') || undefined,
          });
          return instrumentSseResponse(response, endpoint);
        })
        .catch((error: unknown) => {
          console.error('[Marginalia AI] http_request_failed', {
            endpoint,
            error: redactError(error),
          });
          throw error;
        });
    }

    return originalFetch(input, init);
  }) as typeof globalThis.fetch;
}

export function createTauriStreamFn() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (model: Model<any>, context: Context, options?: SimpleStreamOptions) => {
    installTauriFetchProxy();
    logHttpDiagnostic('request_config', {
      provider: model.provider,
      model: model.id,
      api: model.api,
      baseUrl: model.baseUrl ? safeEndpoint(model.baseUrl) : undefined,
    });
    return streamSimple(model, context, options);
  };
}
