import { describe, it, expect } from 'vitest';
import { historyBlock, replySpecToPrompt } from './prompts';

describe('chat memory in prompts (P8, FR-P8.5)', () => {
  it('is empty without history and fenced, marked context-only, with it', () => {
    expect(historyBlock()).toBe('');
    expect(historyBlock([])).toBe('');
    const b = historyBlock(['Customer: blue kitne ka?', 'Bot: Blue Rs 800 hai']);
    expect(b).toContain('FOR UNDERSTANDING ONLY');
    expect(b).toContain('never take prices');
    expect(b).toMatch(/<<<\nCustomer: blue kitne ka\?\nBot: Blue Rs 800 hai\n>>>/);
  });
  it('the compose prompt carries it after the situation', () => {
    const p = replySpecToPrompt({ kind: 'quote', productName: 'Mug', priceRupees: 800 }, { businessName: 'Shop', language: 'roman_urdu', history: ['Customer: Rs 500 bolo'] });
    expect(p.indexOf('costs exactly Rs 800')).toBeLessThan(p.indexOf('Customer: Rs 500 bolo'));
  });
});

describe('the persona keeps the model to what the shop said (invariant 6)', () => {
  const p = (kind: 'counter' | 'hold' | 'accept') =>
    replySpecToPrompt({ kind, productName: 'Dress Shirt', priceRupees: 2200 }, { businessName: 'Shop', language: 'roman_urdu', style: 'sakht' });

  it('forbids praising the product and hinting at a further deal, on every composed reply', () => {
    for (const kind of ['counter', 'hold', 'accept'] as const) {
      expect(p(kind)).toContain("Say nothing about the product's quality, material or features unless the situation below states it");
      expect(p(kind)).toContain('never promise or hint at a further discount');
    }
  });

  it('an agreed price is not yet a placed order', () => {
    expect(p('accept')).toContain('Do not say the order is confirmed or placed yet');
  });
});
