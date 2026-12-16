import { describe, it, expect } from 'vitest';
import { parseAccountEvents, parseWebhook, normalizeType, extractText } from './parse';
import type { WebhookPayload } from './types';

const textPayload: WebhookPayload = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '15550001', phone_number_id: 'PN123' },
            contacts: [{ profile: { name: 'Ahmed' }, wa_id: '923001234567' }],
            messages: [{ id: 'wamid.AAA', from: '923001234567', type: 'text', text: { body: 'kitnay ka hai' } }],
          },
        },
      ],
    },
  ],
};

describe('parseWebhook', () => {
  it('normalizes a text message with routing + profile', () => {
    const change = parseWebhook(textPayload)[0]!;
    expect(change.phoneNumberId).toBe('PN123');
    expect(change.messages).toHaveLength(1);
    const m = change.messages[0]!;
    expect(m.waMessageId).toBe('wamid.AAA');
    expect(m.from).toBe('923001234567');
    expect(m.type).toBe('text');
    expect(m.text).toBe('kitnay ka hai');
    expect(m.profileName).toBe('Ahmed');
  });

  it('extracts interactive reply titles and button text', () => {
    expect(extractText({ id: 'x', from: 'y', type: 'interactive', interactive: { button_reply: { title: 'Confirm' } } })).toBe('Confirm');
    expect(extractText({ id: 'x', from: 'y', type: 'button', button: { text: 'Yes' } })).toBe('Yes');
  });

  it('maps types and falls back unknown → text', () => {
    expect(normalizeType('image')).toBe('image');
    expect(normalizeType('order')).toBe('order');
    expect(normalizeType('button')).toBe('interactive');
    expect(normalizeType('contacts')).toBe('text');
  });

  it('extracts delivery statuses and drops unknown ones', () => {
    const change = parseWebhook({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: 'PN123' },
                statuses: [
                  { id: 'wamid.OUT', status: 'delivered' },
                  { id: 'wamid.OUT2', status: 'weird' },
                ],
              },
            },
          ],
        },
      ],
    })[0]!;
    expect(change.statuses).toEqual([{ waMessageId: 'wamid.OUT', status: 'delivered' }]);
  });

  it('skips changes with no phone_number_id', () => {
    expect(parseWebhook({ entry: [{ changes: [{ value: {} }] }] })).toHaveLength(0);
  });
});

describe('parseAccountEvents', () => {
  const payload: WebhookPayload = {
    entry: [{
      id: 'WABA1',
      time: 1790000000,
      changes: [
        { field: 'phone_number_quality_update', value: { display_phone_number: '+92 300 1111111', event: 'FLAGGED', current_limit: 'TIER_250' } as never },
        { field: 'messages', value: { metadata: { phone_number_id: 'PN1' }, messages: [] } },
        { field: 'account_update', value: { event: 'DISABLED_UPDATE' } as never },
      ],
    }],
  };

  it('returns the non-message changes keyed by the WABA id, and parseWebhook ignores them', () => {
    const events = parseAccountEvents(payload);
    expect(events.map((e) => e.field)).toEqual(['phone_number_quality_update', 'account_update']);
    expect(events[0]).toMatchObject({ wabaId: 'WABA1', entryTime: 1790000000 });
    expect(events[0]!.value).toMatchObject({ event: 'FLAGGED' });
    expect(parseWebhook(payload)).toHaveLength(1); // only the messages change
  });

  it('drops a change without an entry id or a value', () => {
    expect(parseAccountEvents({ entry: [{ changes: [{ field: 'account_update', value: { event: 'X' } as never }] }] })).toHaveLength(0);
    expect(parseAccountEvents({ entry: [{ id: 'W', changes: [{ field: 'account_update' }] }] })).toHaveLength(0);
  });
});

describe('replies the merchant sends from the WhatsApp Business app (smb_message_echoes)', () => {
  const echoPayload = (echo: Record<string, unknown>, field = 'smb_message_echoes'): WebhookPayload => ({
    entry: [{ id: 'WABA1', changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '923001111111', phone_number_id: 'PN1' }, message_echoes: [echo] } as never }] }],
  });

  it('is parsed as an echo addressed to the buyer, with its text', () => {
    const change = parseWebhook(echoPayload({ from: '923001111111', to: '923005555555', id: 'wamid.ECHO', timestamp: '1700255121', type: 'text', text: { body: 'ji available hai' } }))[0]!;
    expect(change.phoneNumberId).toBe('PN1');
    expect(change.messages).toHaveLength(0);
    expect(change.echoes).toEqual([expect.objectContaining({ waMessageId: 'wamid.ECHO', to: '923005555555', type: 'text', rawType: 'text', text: 'ji available hai' })]);
  });

  it('is not an account event', () => {
    expect(parseAccountEvents(echoPayload({ from: '923001111111', to: '923005555555', id: 'wamid.ECHO', type: 'text' }))).toHaveLength(0);
  });

  it('an echo without the buyer’s number is skipped: there is no chat to file it under', () => {
    const change = parseWebhook(echoPayload({ from: '923001111111', to_user_id: 'BSUID-1', id: 'wamid.E2', type: 'text', text: { body: 'x' } }))[0]!;
    expect(change.echoes).toHaveLength(0);
  });

  it('the merchant’s contact list and old chats are never read, even if Meta sends them', () => {
    const history = echoPayload({ from: '923001111111', to: '923005555555', id: 'wamid.OLD', type: 'image' }, 'history');
    expect(parseWebhook(history)[0]!.echoes).toHaveLength(0);
    expect(parseAccountEvents(history)).toHaveLength(0);
    const contacts: WebhookPayload = {
      entry: [{ id: 'WABA1', changes: [{ field: 'smb_app_state_sync', value: { metadata: { phone_number_id: 'PN1' }, state_sync: [{ type: 'contact', contact: { full_name: 'Pablo', phone_number: '16505551234' }, action: 'add' }] } as never }] }],
    };
    expect(parseAccountEvents(contacts)).toHaveLength(0);
    expect(parseWebhook(contacts)[0]).toMatchObject({ messages: [], echoes: [] });
  });
});

describe('edited messages (numbers on the WhatsApp Business app)', () => {
  it('an edit carries the new text, or the new caption', () => {
    expect(extractText({ id: 'x', from: 'y', type: 'edit', edit: { original_message_id: 'wamid.O', message: { type: 'text', text: { body: '3 chahiye' } } } })).toBe('3 chahiye');
    expect(extractText({ id: 'x', from: 'y', type: 'edit', edit: { original_message_id: 'wamid.O', message: { type: 'image', image: { caption: 'yeh wala' } } } })).toBe('yeh wala');
  });
});
