import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { describe, expect, it, vi } from 'vitest';

import { createModelCallId, createToolCallId } from '../../src/ids.js';
import { HundredMilionSeekChatSampler } from '../../src/model/providers/hundred-milion-seek-chat-sampler.js';
import type { FetchTransport } from '../../src/model/providers/provider-http.js';
import { SamplingError, type ModelRequest } from '../../src/model/sampling-types.js';
import { createTracing } from '../../src/observability/tracing.js';

const API_KEY = 'hms-secret-test-key';
const request = (overrides: Partial<ModelRequest> = {}): ModelRequest => ({
  modelCallId: createModelCallId(),
  modelId: 'deepseek-v4.1-flash-free',
  messages: [
    { role: 'system', content: 'Use tools.' },
    { role: 'user', content: 'Read a file.' },
  ],
  tools: [
    {
      name: 'read_file',
      description: 'Read a file.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  ],
  ...overrides,
});
const completion = (overrides: Record<string, unknown> = {}, headers?: HeadersInit) =>
  Response.json(
    {
      choices: [{ message: { role: 'assistant', content: 'Done.' }, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: 20,
        completion_tokens: 5,
        prompt_tokens_details: { cached_tokens: 4 },
        completion_tokens_details: { reasoning_tokens: 2 },
      },
      ...overrides,
    },
    headers === undefined ? undefined : { headers },
  );
const toolCall = {
  id: 'call_1',
  type: 'function',
  function: { name: 'read_file', arguments: '{"path":"package.json"}' },
};

describe('HundredMilionSeekChatSampler', () => {
  it('maps chat transcripts, schemas, output limits and usage without changing correlation', async () => {
    const toolCallId = createToolCallId();
    const modelRequest = request({
      maxOutputTokens: 512,
      messages: [
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Read' },
        {
          role: 'assistant',
          content: null,
          toolCalls: [{ id: toolCallId, name: 'read_file', arguments: { path: 'package.json' } }],
        },
        { role: 'tool', toolCallId, content: '{"outcome":"success"}' },
        { role: 'assistant', content: 'Read it.', toolCalls: [] },
      ],
    });
    const fetch = vi.fn<FetchTransport>().mockResolvedValue(completion());
    const result = await new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch }).sample(
      modelRequest,
    );
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://100milionseek.top/v1/chat/completions');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(JSON.parse(init!.body as string)).toEqual({
      model: modelRequest.modelId,
      stream: false,
      max_tokens: 512,
      messages: [
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Read' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: toolCallId,
              type: 'function',
              function: { name: 'read_file', arguments: '{"path":"package.json"}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: toolCallId, content: '{"outcome":"success"}' },
        { role: 'assistant', content: 'Read it.' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'read_file',
            description: 'Read a file.',
            parameters: modelRequest.tools[0]!.inputSchema,
          },
        },
      ],
    });
    expect(result).toEqual({
      modelCallId: modelRequest.modelCallId,
      text: 'Done.',
      toolCalls: [],
      usage: { inputTokens: 20, outputTokens: 5, cachedInputTokens: 4, reasoningTokens: 2 },
      stopReason: 'end_turn',
    });
  });

  it('omits tools for summary calls and supports DeepSeek cache accounting without double counting', async () => {
    const fetch = vi.fn<FetchTransport>().mockResolvedValue(
      completion({
        usage: {
          prompt_tokens: 20,
          completion_tokens: 5,
          prompt_cache_hit_tokens: 12,
          prompt_cache_miss_tokens: 8,
        },
      }),
    );
    const result = await new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch }).sample(
      request({ tools: [] }),
    );
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).not.toHaveProperty('tools');
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 5, cachedInputTokens: 12 });
  });

  it('normalizes multiple tool calls and preserves their wire IDs', async () => {
    const result = await new HundredMilionSeekChatSampler({
      apiKey: API_KEY,
      fetch: () =>
        Promise.resolve(
          completion({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [toolCall, { ...toolCall, id: 'call_2' }],
                },
                finish_reason: 'tool_calls',
              },
            ],
          }),
        ),
    }).sample(request());
    expect(result).toMatchObject({
      text: null,
      stopReason: 'tool_calls',
      toolCalls: [
        { id: 'call_1', name: 'read_file', arguments: { path: 'package.json' } },
        { id: 'call_2', name: 'read_file', arguments: { path: 'package.json' } },
      ],
    });
  });

  it.each([
    ['stop', 'end_turn'],
    ['length', 'max_output_tokens'],
    ['content_filter', 'content_filtered'],
    ['future_reason', 'unknown'],
  ])('normalizes %s', async (wireReason, stopReason) => {
    const sampler = new HundredMilionSeekChatSampler({
      apiKey: API_KEY,
      fetch: () =>
        Promise.resolve(
          completion({
            choices: [{ message: { role: 'assistant', content: '' }, finish_reason: wireReason }],
          }),
        ),
    });
    await expect(sampler.sample(request())).resolves.toMatchObject({ text: null, stopReason });
  });

  it.each([0, -1, 1.5, NaN, Infinity])(
    'rejects invalid output limit %s before transport',
    async (maxOutputTokens) => {
      const fetch = vi.fn<FetchTransport>();
      await expect(
        new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch }).sample(
          request({ maxOutputTokens }),
        ),
      ).rejects.toMatchObject({ code: 'invalid_request', retryable: false });
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    { choices: [] },
    { choices: [{ message: { role: 'user', content: 'bad' }, finish_reason: 'stop' }] },
    { choices: [{ message: { role: 'assistant', content: null }, finish_reason: 'tool_calls' }] },
    ...['{broken', 'null', '[]', '42'].map((args) => ({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ ...toolCall, function: { ...toolCall.function, arguments: args } }],
          },
          finish_reason: 'tool_calls',
        },
      ],
    })),
    {
      choices: [
        {
          message: { role: 'assistant', content: null, tool_calls: [{ ...toolCall, id: '' }] },
          finish_reason: 'tool_calls',
        },
      ],
    },
    {
      choices: [
        {
          message: { role: 'assistant', content: null, tool_calls: [toolCall, toolCall] },
          finish_reason: 'tool_calls',
        },
      ],
    },
    { usage: undefined },
    { usage: { prompt_tokens: -1, completion_tokens: 1 } },
    { usage: { prompt_tokens: 1, completion_tokens: 0.5 } },
  ])('rejects malformed provider data without retries', async (payload) => {
    const fetch = vi.fn<FetchTransport>().mockResolvedValue(completion(payload));
    const sampler = new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch });
    await expect(sampler.sample(request())).rejects.toMatchObject({
      code: 'provider_error',
      retryable: false,
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([400, 401, 403, 404, 413, 422, 429])(
    'sanitizes non-retryable HTTP %s failures',
    async (status) => {
      const fetch = vi
        .fn<FetchTransport>()
        .mockResolvedValue(
          Response.json({ error: { code: 'daily_quota_exceeded', message: API_KEY } }, { status }),
        );
      const failure: unknown = await new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch })
        .sample(request())
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(SamplingError);
      expect(failure).toMatchObject({
        code:
          status === 429
            ? 'rate_limited'
            : status === 401 || status === 403
              ? 'authentication'
              : 'invalid_request',
        retryable: false,
      });
      expect(String(failure)).not.toContain(API_KEY);
      expect(String((failure as SamplingError).cause)).not.toContain(API_KEY);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it.each([429, 502, 503])(
    'retries transient HTTP %s and honors bounded Retry-After',
    async (status) => {
      const fetch = vi
        .fn<FetchTransport>()
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: 'session_limit_reached' } },
            { status, headers: { 'retry-after': '30' } },
          ),
        )
        .mockResolvedValueOnce(completion());
      const retryDelay = vi.fn(() => Promise.resolve());
      await new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch, retryDelay }).sample(
        request(),
      );
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(retryDelay).toHaveBeenCalledWith(10_000, undefined);
    },
  );

  it('bounds transport retries and discards sensitive transport errors', async () => {
    const fetch = vi.fn<FetchTransport>().mockRejectedValue(new TypeError(API_KEY));
    const retryDelay = vi.fn(() => Promise.resolve());
    const failure: unknown = await new HundredMilionSeekChatSampler({
      apiKey: API_KEY,
      fetch,
      retryDelay,
    })
      .sample(request())
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'unavailable', retryable: true });
    expect(String((failure as SamplingError).cause)).not.toContain(API_KEY);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(retryDelay.mock.calls).toEqual([
      [250, undefined],
      [500, undefined],
    ]);
  });

  it('propagates cancellation and deadlines before and during transport', async () => {
    const fetch = vi.fn<FetchTransport>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    const sampler = new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch });
    const controller = new AbortController();
    controller.abort();
    await expect(sampler.sample(request(), { signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
      retryable: false,
    });
    await expect(sampler.sample(request(), { deadlineMs: Date.now() - 1 })).rejects.toMatchObject({
      code: 'deadline_exceeded',
    });
    expect(fetch).not.toHaveBeenCalled();
    await expect(sampler.sample(request(), { deadlineMs: Date.now() + 20 })).rejects.toMatchObject({
      code: 'deadline_exceeded',
      retryable: false,
    });
    const active = new AbortController();
    const pending = sampler.sample(request(), { signal: active.signal });
    active.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled', retryable: false });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('cancels during retry backoff without another request', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<FetchTransport>().mockResolvedValue(new Response(null, { status: 503 }));
    const sampler = new HundredMilionSeekChatSampler({
      apiKey: API_KEY,
      fetch,
      retryDelay: () => {
        controller.abort();
        return Promise.resolve();
      },
    });
    await expect(sampler.sample(request(), { signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('rejects invalid JSON bodies without exposing their content', async () => {
    const fetch = vi.fn<FetchTransport>().mockResolvedValue(new Response(API_KEY));
    const failure: unknown = await new HundredMilionSeekChatSampler({ apiKey: API_KEY, fetch })
      .sample(request())
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'provider_error', retryable: false });
    expect(String((failure as SamplingError).cause)).not.toContain(API_KEY);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('enriches the existing model span without recording credentials or payloads', async () => {
    const exporter = new InMemorySpanExporter();
    const tracing = createTracing({ exporter });
    try {
      const sampler = new HundredMilionSeekChatSampler({
        apiKey: API_KEY,
        fetch: () => Promise.resolve(completion({}, { 'x-request-id': 'req_public' })),
      });
      await tracing.tracer.startActiveSpan('model.sample', async (span) => {
        try {
          await sampler.sample(request());
        } finally {
          span.end();
        }
      });
      await tracing.forceFlush();
      const spans = exporter.getFinishedSpans();
      expect(spans).toHaveLength(1);
      expect(spans[0]!.attributes).toMatchObject({
        provider: '100milionseek',
        'provider.request_id': 'req_public',
        retry_count: 0,
      });
      expect(JSON.stringify(spans[0]!.attributes)).not.toContain(API_KEY);
      expect(JSON.stringify(spans[0]!.attributes)).not.toContain('Read a file.');
    } finally {
      await tracing.shutdown();
    }
  });
});
