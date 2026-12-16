import { loadConfig } from '../config';
import { AnthropicClient } from './anthropic';
import { GeminiClient } from './gemini';
import type { LlmClient } from './types';

export * from './types';

let client: LlmClient | undefined;

/** Factory — returns the configured provider's client (provider-agnostic). */
export function getLlmClient(): LlmClient {
  if (client) return client;
  const cfg = loadConfig();
  switch (cfg.LLM_PROVIDER) {
    case 'gemini':
      client = new GeminiClient();
      break;
    case 'anthropic':
      // Claude for text and images. It takes no audio, so voice notes still go to Gemini
      // (needs GEMINI_API_KEY; without it a voice note is stored untranscribed).
      client = new AnthropicClient(new GeminiClient());
      break;
    default:
      client = new GeminiClient();
  }
  return client;
}
