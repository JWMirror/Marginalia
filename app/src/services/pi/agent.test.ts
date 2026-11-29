import { describe, expect, it } from 'vitest';
import { chatMessagesToAgentMessages } from './agent';
import type { ChatMessage } from './chatPersistence';

describe('chatMessagesToAgentMessages', () => {
  it('preserves text and all image attachments in their original order', () => {
    const messages: ChatMessage[] = [
      {
        role: 'user',
        content: 'Compare these regions',
        timestamp: 1,
        images: [
          { data: 'first', mimeType: 'image/jpeg' },
          { data: 'second', mimeType: 'image/jpeg' },
        ],
      },
    ];

    const [message] = chatMessagesToAgentMessages(messages, 'anthropic', 'claude-sonnet');
    expect(message).toMatchObject({ role: 'user', timestamp: 1 });
    expect(message?.content).toEqual([
      { type: 'text', text: 'Compare these regions' },
      { type: 'image', data: 'first', mimeType: 'image/jpeg' },
      { type: 'image', data: 'second', mimeType: 'image/jpeg' },
    ]);
  });

  it('keeps text-only messages in the existing compact representation', () => {
    const [message] = chatMessagesToAgentMessages(
      [{ role: 'user', content: 'Just text', timestamp: 1 }],
      'openai-codex',
      'gpt-5.6-luna',
    );
    expect(message?.content).toBe('Just text');
  });
});
