import { trace } from '@opentelemetry/api';

import type { ToolCallId } from '../../ids.js';
import type { JsonObject } from '../../json.js';
import type { Sampler } from '../sampler.interface.js';
import {
  SamplingError,
  validateOutputTokenLimit,
  type ModelMessage,
  type ModelRequest,
  type ModelResponse,
  type SamplingOptions,
  type StopReason,
  type TokenUsage,
} from '../sampling-types.js';
import {
  cancellationError,
  createCancellationScope,
  defaultRetryDelay,
  isAbortError,
  isRecord,
  readRetryAfterMs,
  requireNonNegativeFiniteNumber,
  requireNonNegativeInteger,
  retryDelayMs,
  throwIfCancelled,
  transportFailure,
  type CancellationScope,
  type FetchTransport,
  type RetryDelay,
} from './provider-http.js';

const DEFAULT_BASE_URL = 'https://100milionseek.top/v1';

export interface HundredMilionSeekChatSamplerOptions {
  readonly apiKey: string;
  readonly baseUrl?: string;
  /** Number of retries after the initial request. */
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly fetch?: FetchTransport;
  readonly retryDelay?: RetryDelay;
}

function mapMessage(message: ModelMessage): unknown {
  switch (message.role) {
    case 'system':
    case 'user':
      return { role: message.role, content: message.content };
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content,
        ...(message.toolCalls.length === 0
          ? {}
          : {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.arguments) },
              })),
            }),
      };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
}

function serializeRequest(request: ModelRequest): string {
  try {
    return JSON.stringify({
      model: request.modelId,
      messages: request.messages.map(mapMessage),
      ...(request.tools.length === 0
        ? {}
        : {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema,
              },
            })),
          }),
      stream: false,
      ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
    });
  } catch {
    throw new SamplingError('The model request could not be encoded for 100milionseek.', {
      code: 'invalid_request',
      retryable: false,
      cause: new Error('The provider request was not JSON serializable.'),
    });
  }
}

function invalidProviderResponse(detail: string): SamplingError {
  return new SamplingError('100milionseek returned an invalid response.', {
    code: 'provider_error',
    retryable: false,
    cause: new Error(detail),
  });
}

function tokenCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw invalidProviderResponse('The response contained missing or invalid token usage.');
  }
  return value;
}

function readUsage(value: unknown): TokenUsage {
  if (!isRecord(value)) throw invalidProviderResponse('The response omitted token usage.');
  const cached = isRecord(value.prompt_tokens_details)
    ? value.prompt_tokens_details.cached_tokens
    : undefined;
  const reasoning = isRecord(value.completion_tokens_details)
    ? value.completion_tokens_details.reasoning_tokens
    : undefined;
  // DeepSeek may report cache hits in its own field instead of OpenAI's details.
  const cachedTokens = cached ?? value.prompt_cache_hit_tokens;
  return {
    inputTokens: tokenCount(value.prompt_tokens),
    outputTokens: tokenCount(value.completion_tokens),
    ...(cachedTokens === undefined ? {} : { cachedInputTokens: tokenCount(cachedTokens) }),
    ...(reasoning === undefined ? {} : { reasoningTokens: tokenCount(reasoning) }),
  };
}

function readToolCalls(value: unknown): ModelResponse['toolCalls'] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidProviderResponse('Tool calls were not an array.');
  const ids = new Set<string>();
  return value.map((call) => {
    if (
      !isRecord(call) ||
      call.type !== 'function' ||
      typeof call.id !== 'string' ||
      call.id.length === 0 ||
      ids.has(call.id) ||
      !isRecord(call.function) ||
      typeof call.function.name !== 'string' ||
      call.function.name.length === 0 ||
      typeof call.function.arguments !== 'string'
    ) {
      throw invalidProviderResponse('A tool call was malformed or duplicated.');
    }
    ids.add(call.id);
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments) as unknown;
    } catch {
      throw invalidProviderResponse('A tool call contained invalid JSON arguments.');
    }
    if (!isRecord(args)) throw invalidProviderResponse('Tool arguments were not an object.');
    return { id: call.id as ToolCallId, name: call.function.name, arguments: args as JsonObject };
  });
}

function readStopReason(value: unknown): StopReason {
  switch (value) {
    case 'stop':
      return 'end_turn';
    case 'tool_calls':
      return 'tool_calls';
    case 'length':
      return 'max_output_tokens';
    case 'content_filter':
      return 'content_filtered';
    default:
      return 'unknown';
  }
}

function normalizeResponse(request: ModelRequest, value: unknown): ModelResponse {
  if (!isRecord(value) || !Array.isArray(value.choices) || value.choices.length !== 1) {
    throw invalidProviderResponse('The response did not contain one completion choice.');
  }
  const choice: unknown = value.choices[0];
  if (
    !isRecord(choice) ||
    !isRecord(choice.message) ||
    choice.message.role !== 'assistant' ||
    (choice.message.content !== null && typeof choice.message.content !== 'string')
  ) {
    throw invalidProviderResponse('The response omitted its assistant message.');
  }
  const toolCalls = readToolCalls(choice.message.tool_calls);
  const stopReason = readStopReason(choice.finish_reason);
  if (stopReason === 'tool_calls' && toolCalls.length === 0) {
    throw invalidProviderResponse('The response stopped for tool calls but supplied none.');
  }
  return {
    modelCallId: request.modelCallId,
    text: choice.message.content === '' ? null : choice.message.content,
    toolCalls,
    usage: readUsage(value.usage),
    stopReason,
  };
}

async function providerFailure(response: Response, maxRetryDelayMs: number) {
  let providerCode: unknown;
  try {
    const body = (await response.json()) as unknown;
    if (isRecord(body) && isRecord(body.error)) providerCode = body.error.code;
  } catch {
    // Error bodies may contain prompt data or secrets; never expose them.
  }
  const status = response.status;
  let code: SamplingError['code'] = 'provider_error';
  let retryable = false;
  if (status === 400 || status === 404 || status === 413 || status === 422) {
    code = 'invalid_request';
  } else if (status === 401 || status === 403) {
    code = 'authentication';
  } else if (status === 429) {
    code = 'rate_limited';
    retryable = providerCode !== 'daily_quota_exceeded';
  } else if (status === 408 || status === 409 || status >= 500) {
    code = 'unavailable';
    retryable = true;
  }
  const retryAfterMs = readRetryAfterMs(response.headers.get('retry-after'), maxRetryDelayMs);
  return {
    error: new SamplingError(`100milionseek request failed with HTTP ${status}.`, {
      code,
      retryable,
      cause: new Error(`Provider HTTP status ${status}.`),
    }),
    retryAfterMs,
  };
}

export class HundredMilionSeekChatSampler implements Sampler {
  readonly #apiKey: string;
  readonly #url: string;
  readonly #maxRetries: number;
  readonly #retryBaseDelayMs: number;
  readonly #maxRetryDelayMs: number;
  readonly #fetch: FetchTransport;
  readonly #retryDelay: RetryDelay;

  public constructor(options: HundredMilionSeekChatSamplerOptions) {
    if (options.apiKey.trim().length === 0) throw new TypeError('apiKey must not be empty.');
    const maxRetries = options.maxRetries ?? 2;
    const retryBaseDelayMs = options.retryBaseDelayMs ?? 250;
    const maxRetryDelayMs = options.maxRetryDelayMs ?? 10_000;
    requireNonNegativeInteger('maxRetries', maxRetries);
    requireNonNegativeFiniteNumber('retryBaseDelayMs', retryBaseDelayMs);
    requireNonNegativeFiniteNumber('maxRetryDelayMs', maxRetryDelayMs);
    this.#apiKey = options.apiKey;
    this.#url = `${(options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/u, '')}/chat/completions`;
    this.#maxRetries = maxRetries;
    this.#retryBaseDelayMs = retryBaseDelayMs;
    this.#maxRetryDelayMs = maxRetryDelayMs;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#retryDelay = options.retryDelay ?? defaultRetryDelay;
  }

  public async sample(request: ModelRequest, options?: SamplingOptions): Promise<ModelResponse> {
    validateOutputTokenLimit(request);
    const span = trace.getActiveSpan();
    span?.setAttribute('provider', '100milionseek');
    const cancellation = createCancellationScope(options?.signal, options?.deadlineMs);
    let retryCount = 0;
    try {
      const body = serializeRequest(request);
      while (true) {
        throwIfCancelled(cancellation);
        let response: Response;
        try {
          response = await this.#fetch(this.#url, {
            method: 'POST',
            headers: {
              authorization: `Bearer ${this.#apiKey}`,
              'content-type': 'application/json',
            },
            body,
            ...(cancellation.signal === undefined ? {} : { signal: cancellation.signal }),
          });
          throwIfCancelled(cancellation);
        } catch (error) {
          const failure =
            error instanceof SamplingError
              ? error
              : transportFailure('100milionseek', error, cancellation);
          if (!failure.retryable || retryCount >= this.#maxRetries) throw failure;
          await this.#waitBeforeRetry(retryCount, undefined, cancellation);
          retryCount += 1;
          continue;
        }
        const requestId = response.headers.get('x-request-id');
        if (requestId !== null) span?.setAttribute('provider.request_id', requestId);
        if (!response.ok) {
          const failure = await providerFailure(response, this.#maxRetryDelayMs);
          throwIfCancelled(cancellation);
          if (!failure.error.retryable || retryCount >= this.#maxRetries) throw failure.error;
          await this.#waitBeforeRetry(retryCount, failure.retryAfterMs, cancellation);
          retryCount += 1;
          continue;
        }
        try {
          const payload = (await response.json()) as unknown;
          throwIfCancelled(cancellation);
          return normalizeResponse(request, payload);
        } catch (error) {
          if (error instanceof SamplingError) throw error;
          if (cancellation.signal?.aborted === true || isAbortError(error)) {
            throw cancellationError(cancellation);
          }
          throw invalidProviderResponse('The response body was not valid JSON.');
        }
      }
    } finally {
      span?.setAttribute('retry_count', retryCount);
      cancellation.dispose();
    }
  }

  async #waitBeforeRetry(
    retryCount: number,
    retryAfterMs: number | undefined,
    cancellation: CancellationScope,
  ): Promise<void> {
    try {
      await this.#retryDelay(
        retryDelayMs(retryCount, this.#retryBaseDelayMs, this.#maxRetryDelayMs, retryAfterMs),
        cancellation.signal,
      );
      throwIfCancelled(cancellation);
    } catch (error) {
      if (error instanceof SamplingError) throw error;
      throw transportFailure('100milionseek', error, cancellation);
    }
  }
}
