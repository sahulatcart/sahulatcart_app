import { describe, it, expect } from 'vitest';
import { historyBlock, replySpecToPrompt, turnPrompt } from './prompts';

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

// The turn prompt (2026-12-23) took over what the one-word classifier was told. Each block below
// is a wording the old classifier got wrong on the live model; the sentence that fixed it must
// survive any later edit of the prompt.
describe('the turn prompt', () => {
  const p = turnPrompt({
    text: 'cash on delivery hai?', businessName: 'Test Shop', botName: 'Sara', style: 'narm',
    facts: 'Payment methods: Cash on Delivery, Bank Transfer', situation: 'The buyer is choosing how to pay.',
    history: ['Customer: mug kitne ka hai', 'Bot: Coffee Mug Rs 800 ka hai'],
  });

  it('carries the shop, the situation, the facts, the message and the earlier chat, in that order', () => {
    expect(p).toContain('Sara, the WhatsApp sales assistant of "Test Shop"');
    const at = (x: string) => p.indexOf(x);
    expect(at('The buyer is choosing how to pay.')).toBeGreaterThan(0);
    expect(at('The buyer is choosing how to pay.')).toBeLessThan(at('Payment methods: Cash on Delivery, Bank Transfer'));
    expect(at('Payment methods: Cash on Delivery, Bank Transfer')).toBeLessThan(p.lastIndexOf('cash on delivery hai?')); // the message itself, after the example of it
    expect(at('Customer: mug kitne ka hai')).toBeGreaterThan(at('SHOP FACTS'));
    expect(p).toContain('FOR UNDERSTANDING ONLY'); // the history fence: never a source of prices
  });

  it('keeps prices and order actions with the system: the model may not state or claim either', () => {
    expect(p).toContain("Never state a product's price, a discount, an order total or a better deal");
    expect(p).toContain('never say an order is confirmed, placed, changed or cancelled');
    expect(p).toContain('Nothing is placed, changed or cancelled by what you write');
  });

  it('answers only from the facts, and says so when they do not cover the question', () => {
    expect(p).toContain('using ONLY the shop facts and the situation below');
    expect(p).toContain('ye main malik se confirm kar ke batata hoon');
    expect(p).toContain('set needsMerchant true');
  });

  // 2026-12-16: "Mujhe double XXL chahiye" came back as quantity 2 and the bot quoted two pieces.
  it('a size is not a quantity', () => {
    expect(p).toContain('A size is not a quantity');
    expect(p).toContain('"double XL"');
    expect(p).toContain('"double XXL chahiye" = quantity null');
  });

  // 2026-12-17: "G" after "Rs 640 mein de deta hoon... pakka karein?" came back as a greeting.
  it('ji / jee / g is a yes, to a price and to a question', () => {
    expect(p).toContain('also "ji", "jee", "g", "G bhai", "han ji" when the system\'s last line named a price');
    expect(p).toContain('"yes" = they agree ("haan", "ji", "jee", "g"');
  });

  // The same day: "G received" after the dispatch notice got "kaunsa product chahiye?".
  it('thanks, or saying it arrived, is its own kind: not a yes and not a payment claim', () => {
    expect(p).toContain('"thanks" = only thanks or an acknowledgement with nothing to do ("shukriya", "ok", "G received", "parcel mil gaya")');
  });

  // Audit case 1: "cash on delivery hai?" placed a COD order.
  it('a question about a payment method is not a choice of it', () => {
    expect(p).toContain('ONLY when the buyer clearly chooses that method');
    expect(p).toContain('"cash on delivery hai?"');
    expect(p).toContain('"maine cash jama karwa diya hai"');
  });

  // Audit case 3: "COD nahi chahiye, bank transfer karunga" cancelled the order. And on the live
  // model "COD kar dein" for a bank order came back as a change 3 runs in 3, which hands the chat over.
  it('choosing another method is neither a cancel nor a change', () => {
    expect(p).toContain('Choosing another payment method is neither a cancel nor a change');
    expect(p).toContain('"COD kar dein" is payment "cod"');
  });

  it('the buyer never hears of "the system", and the model does not ask the step\'s question itself', () => {
    expect(p).toContain('The buyer must never read the words "system" or "bot"');
    expect(p).toContain('Do not ask for the address, the payment method or a yes yourself');
  });

  it('saying the parcel arrived is not a status question', () => {
    expect(p).toContain('saying it arrived ("parcel mil gaya") is not a question');
  });

  it('needsMerchant is for a question the facts do not answer, nothing else', () => {
    expect(p).toContain('Bargaining, an order request, a complaint or asking for a person is never needsMerchant');
  });

  // Audit cases 9 and 13.
  it('a complaint goes to a person, and "bas karo" is not an opt-out', () => {
    expect(p).toContain('"abhi tak nahi mila"');
    expect(p).toContain('are not a request to stop messages');
    expect(p).toContain('send the single word STOP');
    expect(p).toContain('do not say that messages have stopped');
    expect(p).toContain('Words that END the bargaining'); // and they are not an offer either: "bas karo" moved the price 2 runs in 3
  });

  it('a yes or no counts only when the system is waiting for one', () => {
    expect(p).toContain('only when the situation says the system is waiting for a yes or no');
    expect(p).toContain('A question, or anything that is neither, is null');
  });

  it('with no facts on file it says so instead of leaving a blank the model might fill', () => {
    expect(turnPrompt({ text: 'hi', businessName: 'Shop', facts: '', situation: 'A new chat.' })).toContain('(none on file)');
  });
});
