import { describe, expect, it } from 'vitest';
import { toTurnRead } from './parse';
import { LlmUnavailableError } from './types';

const full = {
  reply: '  Ji, delivery 2 se 3 din mein hoti hai.  ', kind: 'shopping', productQuery: ' coffee mug ', quantity: 2, shop: 'offer',
  offerRupees: 1500, offerScope: 'total', delivery: { name: 'Ali', address: ' House 5 ', area: 'DHA', city: '', phone: null },
  payment: 'cod', answer: 'yes', orderRequest: 'cancel', needsHuman: true, needsMerchant: true,
};

describe('reading the model\'s answer for a turn', () => {
  it('takes every field, trims text, turns rupees into paisa and an empty string into "not given"', () => {
    expect(toTurnRead(JSON.stringify(full))).toEqual({
      reply: 'Ji, delivery 2 se 3 din mein hoti hai.', kind: 'shopping', productQuery: 'coffee mug', quantity: 2, shop: 'offer',
      offerPaisa: 150000, offerScope: 'total', delivery: { name: 'Ali', address: 'House 5', area: 'DHA', city: null, phone: null },
      payment: 'cod', answer: 'yes', orderRequest: 'cancel', needsHuman: true, needsMerchant: true,
    });
  });

  it('an answer that is not JSON, or not an object, is a failure: there is no safe "nothing was said"', () => {
    for (const raw of ['Ji bilkul!', '', 'null', '"haan"']) {
      expect(() => toTurnRead(raw), raw).toThrow(LlmUnavailableError);
    }
  });

  it('a value the app does not know is read as "not said", which at worst makes the bot ask again', () => {
    const r = toTurnRead(JSON.stringify({
      ...full, kind: 'purchase', shop: 'buy_now', payment: 'card', answer: 'maybe', orderRequest: 'refund',
      quantity: 0, offerRupees: -5, offerScope: 'each', needsHuman: 'yes', needsMerchant: 1, delivery: 'House 5', reply: 42,
    }));
    expect(r).toMatchObject({
      kind: 'other', shop: null, payment: null, answer: null, orderRequest: null, quantity: null, offerPaisa: null, offerScope: null,
      needsHuman: false, needsMerchant: false, reply: '',
      delivery: { name: null, address: null, area: null, city: null, phone: null },
    });
  });

  it('nothing in it can be a yes by accident: only the exact word is', () => {
    for (const answer of ['Yes', 'YES', 'haan', true, 1]) {
      expect(toTurnRead(JSON.stringify({ ...full, answer })).answer, String(answer)).toBeNull();
    }
  });

  it('a fractional quantity or offer is rounded, never passed on as a fraction of a paisa', () => {
    expect(toTurnRead(JSON.stringify({ ...full, quantity: 2.4, offerRupees: 1499.6 }))).toMatchObject({ quantity: 2, offerPaisa: 150000 });
  });
});
