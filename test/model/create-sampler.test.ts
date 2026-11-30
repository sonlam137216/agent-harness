import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSampler, SamplerConfigurationError } from '../../src/model/create-sampler.js';
import { AnthropicMessagesSampler } from '../../src/model/providers/anthropic-messages-sampler.js';
import { OllamaChatSampler } from '../../src/model/providers/ollama-chat-sampler.js';
import { OpenAIResponsesSampler } from '../../src/model/providers/openai-responses-sampler.js';
import { HundredMilionSeekChatSampler } from '../../src/model/providers/hundred-milion-seek-chat-sampler.js';
import { createModelCallId } from '../../src/ids.js';

describe('createSampler', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('creates each supported provider adapter at the composition boundary', () => {
    expect(
      createSampler({ provider: '100milionseek', environment: { HMS_API_KEY: 'hms-test' } }),
    ).toBeInstanceOf(HundredMilionSeekChatSampler);
    expect(
      createSampler({ provider: 'openai', environment: { OPENAI_API_KEY: 'openai-key' } }),
    ).toBeInstanceOf(OpenAIResponsesSampler);
    expect(
      createSampler({
        provider: 'anthropic',
        environment: { ANTHROPIC_API_KEY: 'anthropic-key' },
      }),
    ).toBeInstanceOf(AnthropicMessagesSampler);
    expect(createSampler({ provider: 'ollama', environment: {} })).toBeInstanceOf(
      OllamaChatSampler,
    );
  });

  it('requires credentials only for hosted providers', () => {
    expect(() => createSampler({ provider: '100milionseek', environment: {} })).toThrow(
      'Set HMS_API_KEY',
    );
    expect(() =>
      createSampler({ provider: '100milionseek', environment: { HMS_API_KEY: '  ' } }),
    ).toThrow(SamplerConfigurationError);
    expect(() => createSampler({ provider: 'openai', environment: {} })).toThrow(
      SamplerConfigurationError,
    );
    expect(() => createSampler({ provider: 'anthropic', environment: {} })).toThrow(
      SamplerConfigurationError,
    );
    expect(() => createSampler({ provider: 'ollama', environment: {} })).not.toThrow();
  });

  it('uses HMS credentials and the HMS endpoint override independently of OpenAI', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
    );
    vi.stubGlobal('fetch', fetch);
    await createSampler({
      provider: '100milionseek',
      environment: {
        HMS_API_KEY: ' hms-test ',
        HMS_BASE_URL: 'https://hms.example/v1/',
        OPENAI_API_KEY: 'other-key',
        OPENAI_BASE_URL: 'https://other.example/v1',
      },
    }).sample({
      modelCallId: createModelCallId(),
      modelId: 'deepseek-v4.1-flash-free',
      messages: [{ role: 'user', content: 'Hi' }],
      tools: [],
    });
    expect(fetch).toHaveBeenCalledWith(
      'https://hms.example/v1/chat/completions',
      expect.objectContaining({
        headers: { authorization: 'Bearer hms-test', 'content-type': 'application/json' },
      }),
    );
  });
});
