import { describe, it, expect } from 'vitest';
import { classifyPrompt, historyBlock, replySpecToPrompt } from './prompts';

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

// Both from the first live test on Claude, 2026-12-16.
describe('a size is not a quantity', () => {
  it('the classify prompt says so, with the phrase that was misread', () => {
    const p = classifyPrompt('Mujhe double XXL chahiye.', { productNames: ['T-Shirt'] });
    expect(p).toContain('A size is not a quantity');
    expect(p).toContain('"double XL"');
    expect(p).toContain('"double XXL chahiye"=add_to_order quantity null');
  });
});

// Live chat, 2026-12-17: "G" after "Rs 640 mein de deta hoon... pakka karein?" came back as a greeting.
describe('ji / jee / g is a yes', () => {
  it('the classify prompt says so, and that it is never a greeting', () => {
    const p = classifyPrompt('G', { productNames: ['T-Shirt'] });
    expect(p).toContain('"ji", "jee", "g"');
    expect(p).toContain('mean YES');
    expect(p).toContain('never greet or chitchat');
  });
});

describe('the bot greets once', () => {
  const ctx = (history?: string[]) => ({ businessName: 'Shop', language: 'roman_urdu' as const, history });
  const NO_GREETING = 'do not greet or say salaam again';

  it('a reply after the chat has started is told not to greet again', () => {
    const p = replySpecToPrompt({ kind: 'quote', productName: 'T-Shirt', priceRupees: 2500 }, ctx(['Customer: Hi', 'Bot: Walaikum salaam!']));
    expect(p).toContain(NO_GREETING);
  });
  it('the greeting itself, and the first reply of a chat, may still greet', () => {
    expect(replySpecToPrompt({ kind: 'greeting' }, ctx(['Customer: Hi']))).not.toContain(NO_GREETING);
    expect(replySpecToPrompt({ kind: 'quote', productName: 'T-Shirt', priceRupees: 2500 }, ctx())).not.toContain(NO_GREETING);
    expect(replySpecToPrompt({ kind: 'quote', productName: 'T-Shirt', priceRupees: 2500 }, ctx([]))).not.toContain(NO_GREETING);
  });
});
