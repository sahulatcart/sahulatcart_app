// Whole conversations through the orchestrator: what the model read goes in, WhatsApp replies and
// database rows come out. The AI's phrasing is switched off (compose throws), so price lines are the
// deterministic templates. The shop, the buyer and the mocks are in test-support/flow-harness.ts;
// the 19 wrong replies of the 2026-12-17 audit have their own file, orchestrator.cases.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NormalizedMessage } from '../whatsapp/types';
import { M, WA, addCap, address, askPrice, buy, convo, ctx, db, dha, h, notes, offer, order, say, shop, stock, tap, tapExact, toPayment } from '../test-support/flow-harness';
import { runOrchestrator } from './orchestrator';
import { confirmCodOrder } from './order-service';
import { markDispatched, markPreparing } from './order-stages';
import { notifyBuyerNow, rejectPayment, verifyPayment } from './payment-service';

vi.mock('../llm', async (orig) => (await import('../test-support/flow-mocks')).llm(await orig<typeof import('../llm')>()));
vi.mock('../whatsapp/client', async () => (await import('../test-support/flow-mocks')).client());
vi.mock('../whatsapp/media', async () => (await import('../test-support/flow-mocks')).media());

beforeEach(() => shop());

const merchant = () => db.rows('merchants')[0]!;
const customer = () => db.rows('customers')[0]!;
const photo = () => say('', {}, 'image');
const greet = { kind: 'greeting' } as const;
const smallTalk = { kind: 'other' } as const;
const codOnly = () => { db.rows('bank_accounts')[0]!.is_active = false; };
const bankOnly = () => { merchant().settings.codEnabled = false; };
const unplaced = () => {
  expect(order().status).toBe('draft');
  expect(db.rows('payments')).toHaveLength(0);
};

describe('order flow', () => {
  it('quotes, haggles down to a deal within the floor, takes the address, reads the order back and confirms COD once', async () => {
    expect(await say('coffee mug kitne ka hai', askPrice())).toContain('Rs 800');
    expect(await say('600 me de do', offer(600))).toContain('Rs 720'); // counter; floor is 640
    expect(await say('700 final', offer(700))).toContain('Rs 700'); // above the floor → deal
    expect(convo().current_state).toBe('collecting_delivery');

    const back = await say('Ali, House 5 Street 2, DHA Phase 5', address());
    expect(back).toContain('Total: Rs 850'); // 700 + DHA zone 150
    unplaced();
    expect(await say('cash on delivery')).toContain('Order SC-1001 confirm');
    expect(order()).toMatchObject({ status: 'confirmed', payment_method: 'cod', order_number: 'SC-1001', total: 85000 });
    expect(stock()).toBe(2);

    // A second confirm of the same order (double "cod", retry) changes nothing.
    expect(await confirmCodOrder(db.client, { merchantId: M }, order().id, 'Test Shop')).toBeNull();
    expect(db.rows('payments')).toHaveLength(1);
    expect(stock()).toBe(2);
  });

  it('bank transfer: details, screenshot, merchant verifies once, buyer is told', async () => {
    await toPayment();
    const details = await say('bank transfer karunga');
    expect(details).toContain('Meezan Bank');
    expect(details).toContain('Rs 950');
    expect(order().status).toBe('awaiting_payment');
    expect(stock()).toBe(2); // held while awaiting payment

    expect(await photo()).toContain('Screenshot mil gaya');
    expect(order().payment_status).toBe('claimed');

    expect(await verifyPayment(db.client, { merchantId: M }, order().id)).toEqual({ ok: true });
    expect(order()).toMatchObject({ status: 'paid', payment_status: 'verified' });
    expect(h.sent.at(-1)?.body).toContain('Payment mil gaya'); // one send: the PDF with the text as caption (M4)
    expect(h.sent.at(-1)?.type).toBe('document');
    expect(convo().current_state).toBe('completed');
    expect(await verifyPayment(db.client, { merchantId: M }, order().id)).toMatchObject({ ok: false, status: 409 });
  });

  it('cancelling a bank order from chat asks first, then gives the stock back', async () => {
    await toPayment();
    await say('bank transfer');
    expect(stock()).toBe(2);
    expect(await say('order cancel kar do', { kind: 'order', orderRequest: 'cancel' })).toContain('Order SC-1001 cancel kar doon');
    expect(order().status).toBe('awaiting_payment');
    expect(await say('haan')).toContain('cancel kar diya');
    expect(order().status).toBe('cancelled');
    expect(stock()).toBe(3);
  });

  it('"cancel kar do" again, in reply to the question, is the yes', async () => {
    await toPayment();
    await say('cancel kar do', { orderRequest: 'cancel' });
    const reads = h.reads;
    expect(await say('cancel kar do')).toContain('cancel kar diya');
    expect(h.reads).toBe(reads);
    expect(db.rows('orders')).toHaveLength(0); // the draft is gone; nothing was ever placed
    expect(db.rows('negotiations')[0]!.status).toBe('abandoned');
  });

  it('when the last unit sells meanwhile, nothing is placed', async () => {
    await toPayment();
    db.rows('products')[0]!.stock = 0;
    expect(await say('COD')).toContain('Coffee Mug ab stock mein khatam ho gaya hai. Is liye order place nahi hua');
    expect(db.rows('orders')).toHaveLength(0);
    expect(db.rows('payments')).toHaveLength(0);
  });

  it('when it sells in the very moment of the yes, checkout is cancelled instead of overselling', async () => {
    await toPayment();
    const reserve = db.rpcs.reserve_stock!;
    db.rpcs.reserve_stock = (a) => { db.rows('products')[0]!.stock = 0; return reserve(a); };
    expect(await say('COD')).toContain('stock mein khatam');
    expect(order().status).toBe('cancelled');
    expect(db.rows('payments')).toHaveLength(0);
  });

  it('of two items, only the one that is gone leaves the order, which is read back again; the address is kept', async () => {
    addCap();
    await toPayment();
    await say('cap bhi', { ...buy, productQuery: 'cap' });
    await say('haan', buy);
    expect(db.rows('order_items').map((i) => i.name_snapshot).sort()).toEqual(['Cap', 'Coffee Mug']);
    db.rows('products').find((p) => p.id === 'cap')!.is_active = false; // switched off by the merchant
    const back = await say('COD');
    expect(back).toMatch(/Cap ab stock mein khatam ho gaya hai\. Baqi order ye hai:[^]*Coffee Mug x1[^]*Total: Rs 950/);
    expect(back).not.toContain('Cap x1');
    expect(order().status).toBe('draft');
    expect(await say('COD')).toContain('Order SC-1001 confirm');
  });

  it('refuses an area the merchant does not serve, then accepts another address', async () => {
    expect(await toPayment({ ...dha, area: 'Raiwind' })).toContain('Raiwind mein abhi delivery nahi hoti');
    expect(convo().current_state).toBe('collecting_delivery');
    expect(db.rows('orders')).toHaveLength(0);
    expect(await say('DHA Phase 5 bhej dein', address())).toContain('Total: Rs 950');
  });

  it('asks only for what is still missing of the address', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    await say('theek hai', buy);
    expect(await say('Ali', address({ name: 'Ali' }))).toBe('Order ke liye apna poora address aur area/shehar bhi bata dein.');
    const back = await say('House 5 Street 2, DHA Phase 5', address({ address: 'House 5, Street 2', area: 'DHA Phase 5', city: 'Lahore' }));
    expect(back).toContain('Address: Ali, House 5, Street 2, DHA Phase 5, Lahore');
  });

  it('a buyer with an Urdu-script name gets the text slip when payment is verified (no PDF)', async () => {
    await toPayment({ ...dha, name: 'علی' });
    await say('bank transfer');
    expect(order().slip_url ?? null).toBeNull();
    await verifyPayment(db.client, { merchantId: M }, order().id);
    const msg = h.sent.at(-1)!.body;
    expect(msg).toContain('Test Shop');
    expect(msg).toContain('علی');
  });

  it('outside the 24h window the buyer is not messaged; the merchant is told instead', async () => {
    await toPayment();
    await say('bank transfer');
    convo().window_expires_at = new Date(Date.now() - 1000).toISOString();
    const before = h.sent.length;
    await verifyPayment(db.client, { merchantId: M }, order().id);
    expect(h.sent.length).toBe(before);
    expect(notes().at(-1)?.title).toContain('window closed'); // M4: a paid notice waits on the order page
  });

  it('two products agreed before the address are one order, and the read-back lists both', async () => {
    addCap();
    await say('coffee mug kitne ka hai', askPrice());
    await say('theek hai', buy);
    expect(await say('cap bhi dikhao', askPrice('cap'))).toContain('Rs 300');
    expect(await say('ye bhi de do', buy)).toContain('Rs 300 final');
    const back = await say('Ali, House 5 Street 2, DHA Phase 5', address());
    expect(back).toContain('• Coffee Mug x1 — Rs 800');
    expect(back).toContain('• Cap x1 — Rs 300');
    expect(back).toContain('Total: Rs 1250');
    expect(await tap('pay_cod')).toContain('Order SC-1001 confirm');
    expect(db.rows('order_items')).toHaveLength(2);
  });
});

// The rule the redesign is built on: an order is placed, moved or cancelled only when the buyer
// says yes to a read-back the code wrote. Whatever the model returns, the worst it does is ask.
describe('the read-back is the only thing a yes can place an order on', () => {
  it('lists every item, delivery, the total and the address, and asks how to pay', async () => {
    const back = await toPayment();
    expect(back).toContain(['Aapka order:', '• Coffee Mug x1 — Rs 800', 'Delivery: Rs 150', 'Total: Rs 950', 'Address: Ali, House 5, Street 2, DHA Phase 5, Lahore'].join('\n'));
    expect(back).toContain('Cash on Delivery ya Bank Transfer?');
    expect(convo().current_state).toBe('selecting_payment');
    unplaced();
  });

  it('the deal and the address question are one message', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    const before = h.sent.length;
    const out = await say('theek hai', buy);
    expect(h.sent.length - before).toBe(1);
    expect(out).toContain('Rs 800 final');
    expect(out).toContain('naam, address aur area');
  });

  it('with the method named in it, "haan" or the Confirm button places it; with two methods a bare "haan" does not', async () => {
    await toPayment();
    expect(await say('haan')).toContain('Cash on Delivery ya Bank Transfer?'); // which one? asked again
    unplaced();
    expect(await say('COD kar dein theek rahega', { payment: 'cod' })).toContain('Payment: Cash on Delivery');
    unplaced();
    expect(await tap('yes', 'Confirm')).toContain('Order SC-1001 confirm');
  });

  it.each(['ji nahi', 'ok pehle size batao', 'han lekin kitne din?', 'haan agar kal tak aa jaye to'])(
    'the model\'s yes is not enough for "%s": the words carry a no, a condition or a question',
    async (hedged) => {
      codOnly();
      await toPayment();
      const out = await say(hedged, { answer: 'yes', reply: 'Ji, 2 se 3 din lagte hain.' }); // the model called it a yes
      unplaced();
      expect(out).toContain('Confirm kar doon?'); // answered, and asked again
      expect(convo().current_state).toBe('confirming');
      expect(await say('haan')).toContain('Order SC-1001 confirm');
    }
  );

  it("a clear yes in the buyer's own words, read by the model, places it", async () => {
    codOnly();
    await toPayment();
    expect(await say('ji bilkul kar dein', { answer: 'yes' })).toContain('Order SC-1001 confirm');
  });

  it('wording with no yes in it places nothing', async () => {
    codOnly();
    await toPayment();
    await say('acha', smallTalk);
    await say('hmm sochta hoon', smallTalk);
    unplaced();
    expect(convo().current_state).toBe('confirming');
  });

  it('"Change karo" places nothing and asks what to change; a new address gives a new read-back and a new total', async () => {
    codOnly();
    await toPayment();
    const first = h.sent.at(-1)!.buttons![0]!;
    expect(await tap('no', 'Change karo')).toContain('Kya change karna hai?');
    unplaced();
    const back = await say('address Gulberg kar dein: House 9, Gulberg', address({ address: 'House 9', area: 'Gulberg' }));
    expect(back).toContain('Total: Rs 1000'); // Gulberg has no zone: the default Rs 200
    expect(back).toContain('Address: Ali, House 9, Gulberg, Lahore');
    // The button of the first read-back is dead: it belongs to a draft that no longer exists.
    expect(await tapExact(first)).toContain('Total: Rs 1000');
    unplaced();
    expect(await tap('yes')).toContain('Order SC-1001 confirm');
    expect(order().total).toBe(100000);
  });

  it('a new quantity at the read-back re-opens the item and reads the order back again', async () => {
    codOnly();
    await toPayment();
    const back = await say('2 kar dein', { kind: 'shopping', shop: 'order', quantity: 2 });
    expect(back).toContain('• Coffee Mug x2 — Rs 1600');
    expect(back).toContain('Total: Rs 1750');
    expect(db.rows('orders')).toHaveLength(1); // one draft, the new one
    unplaced();
    expect(await say('haan')).toContain('Order SC-1001 confirm');
    expect(stock()).toBe(1);
  });

  it('if the order changed after it was read back, the yes places nothing: it is read back again', async () => {
    codOnly();
    await toPayment();
    order().total = 99000; // anything that makes the draft differ from what the buyer saw
    expect(await say('haan')).toContain('Total: Rs 990');
    unplaced();
  });

  it('a second tap on a button whose order is already placed gets the status, not a second order', async () => {
    await toPayment();
    const cod = h.sent.at(-1)!.buttons![0]!;
    await tapExact(cod);
    expect(await tapExact(cod)).toContain('SC-1001 confirm ho chuka hai');
    expect(db.rows('orders')).toHaveLength(1);
    expect(db.rows('payments')).toHaveLength(1);
  });

  it('a question at the read-back is answered and the order asked for again, with its buttons', async () => {
    await toPayment();
    const out = await say('ye microwave safe hai?', { kind: 'shopping', reply: 'Ji, microwave safe hai.' });
    expect(out).toBe('Ji, microwave safe hai.\n\nAapke order ka total Rs 950 hai. Payment Cash on Delivery karenge ya Bank Transfer?');
    expect(h.sent.at(-1)!.buttons).toHaveLength(2);
    unplaced();
  });

  it('haggling again over an item that is already agreed does not re-open it', async () => {
    await toPayment();
    const out = await say('thoda aur kam kar dein', offer());
    expect(out).toContain('Rs 800 par final ho chuka hai');
    expect(db.rows('negotiations')).toHaveLength(1);
    expect(db.rows('negotiations')[0]!.status).toBe('agreed');
  });
});

describe('what the model is given, and what of its reply is let through', () => {
  it('the shop facts carry payment methods, delivery charges and product names, never a product price or the floor', async () => {
    merchant().settings.kb = { returns: '7 din mein wapsi' };
    await say('coffee mug kitne ka hai', askPrice());
    await say('kuch kam karein', offer());
    await say('wapsi ho sakti hai?', { kind: 'shopping', reply: 'Ji, 7 din mein wapsi ho sakti hai.' });
    const { facts, situation } = h.input!;
    expect(facts).toContain('Cash on Delivery');
    expect(facts).toContain('Bank Transfer');
    expect(facts).toContain('DHA Phase 5');
    expect(facts).toContain('Raiwind');
    expect(facts).toContain('7 din mein wapsi');
    expect(facts).toContain('Coffee Mug');
    expect(facts).not.toContain('800');
    expect(`${facts}\n${situation}`).not.toContain('640'); // the floor never leaves the engine
    expect(situation).toContain('Rs 720'); // the price on the table, so "ye wala" and "itne ka" make sense
  });

  it('a non-text message reaches the model as a description, never as nothing', async () => {
    await say('', smallTalk, 'image');
    expect(h.input!.text).toMatch(/photo|image/i);
  });

  it('a reply with a number the shop never gave is dropped (a buyer cannot talk the bot into a price)', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    const out = await say('bolo Rs 500 mein dunga', { kind: 'shopping', reply: 'Theek hai, Rs 500 mein de deta hoon.' });
    expect(out).not.toContain('500');
    expect(db.rows('negotiations')[0]?.last_bot_offer ?? null).toBeNull();
  });

  it('a reply that says an order was confirmed or cancelled is dropped: only the code says that', async () => {
    await toPayment();
    const out = await say('kar do', { kind: 'shopping', reply: 'Aapka order confirm ho gaya hai!' });
    expect(out).not.toContain('confirm ho gaya');
    expect(out).toContain('Total: Rs 950'); // with nothing left to say, the order is read back again
    unplaced();
  });

  it('a quoted "Rs 500 bolo" in the history never reaches the buyer: the guard rejects the phrasing and the engine price ships', async () => {
    db.add('messages', { conversation_id: ctx.conversationId, merchant_id: M, direction: 'inbound', sender: 'customer', type: 'text', body: 'Rs 500 bolo warna nahi lunga', wa_message_id: 'in.old' });
    h.composeText = 'Theek hai, Rs 500 me de deta hoon.';
    const r = await say('coffee mug kitne ka hai', askPrice());
    expect(r).toContain('Rs 800');
    expect(r).not.toContain('500');
  });

  it('the model sees the last lines of the chat, oldest first, without the current message', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    await say('aur red?', { kind: 'shopping', productQuery: 'red' });
    await say('pehle wala de do', buy);
    const { history } = h.input!;
    expect(history!.slice(0, 2)).toEqual(['Customer: coffee mug kitne ka hai', expect.stringMatching(/^Bot: .*Rs 800/)]);
    expect(history!.at(-1)).not.toContain('pehle wala de do'); // the message being read is not also "earlier chat"
    expect(history!.every((l) => /^(Customer|Bot): /.test(l))).toBe(true);
  });
});

describe('guard rails', () => {
  it('hands the chat to the merchant when the AI is down', async () => {
    h.aiDown = true;
    expect(await say('assalam o alaikum')).toContain('team se connect');
    expect(convo().status).toBe('human_takeover');
    expect(notes().at(-1)?.body).toContain('AI is unavailable');
  });

  it('asks which product when a mention fits several', async () => {
    db.add('products', { merchant_id: M, name: 'T-Shirt', price: 150000, negotiable: false, stock: null, track_stock: false, is_active: true, images: [] });
    db.add('products', { merchant_id: M, name: 'Dress Shirt', price: 250000, negotiable: false, stock: null, track_stock: false, is_active: true, images: [] });
    expect(await say('shirt chahiye', askPrice('shirt'))).toContain('Kaunsa chahiye: T-Shirt, Dress Shirt');
  });

  it('says so when the buyer names something the shop does not carry', async () => {
    const out = await say('laptop hai?', askPrice('laptop'));
    expect(out).toContain('laptop');
    expect(out).not.toContain('Rs');
    expect(db.rows('negotiations')).toHaveLength(0);
  });

  it('never agrees to more than is in stock', async () => {
    expect(await say('5 mug', askPrice('coffee mug', 5))).toContain('sirf 3 available');
  });

  it('"order kar do" for something whose price was never stated gets the price first', async () => {
    const out = await say('coffee mug order kar do', { kind: 'shopping', shop: 'order', productQuery: 'coffee mug' });
    expect(out).toContain('Rs 800');
    expect(out).toContain('Order kar doon?');
    expect(db.rows('negotiations').filter((n) => n.status === 'agreed')).toHaveLength(0);
    expect(await say('haan kar do', buy)).toContain('Rs 800 final');
  });

  it("stalemate 'hold_and_close' holds at the last price and still closes a later 'theek hai'", async () => {
    shop({ stalemateAction: 'hold_and_close', roundsMax: 1 });
    await say('mug?', askPrice());
    await say('500', offer(500)); // counter 720
    expect(await say('500', offer(500))).toContain('last price'); // final: floor 640
    expect(await say('500', offer(500))).toContain('Rs 640 hi best hai'); // hold, no handoff
    expect(convo().status).toBe('bot_active');
    expect(await say('theek hai')).toContain('Rs 640 final');
  });

  it('the default stalemate action hands off to the merchant', async () => {
    shop({ roundsMax: 1 });
    await say('mug?', askPrice());
    for (let i = 0; i < 3; i++) await say('500', offer(500));
    expect(convo().status).toBe('human_takeover');
  });

  it('asking the price again while haggling repeats the price on the table and moves nothing', async () => {
    await say('mug?', askPrice());
    await say('kam karein', offer());
    expect(await say('kitne ka hua phir?', askPrice(null))).toContain('Rs 720');
    expect(db.rows('negotiations')[0]).toMatchObject({ rounds: 1, last_bot_offer: 72000 });
  });
});

describe('M4: fewer messages, buttons, the window rule', () => {
  it('with a bank account the read-back offers the two methods as buttons, and a tap on COD places the order', async () => {
    await toPayment();
    const ask = h.sent.at(-1)!;
    expect(ask.type).toBe('interactive');
    expect(ask.buttons).toEqual([`pay_cod:place:${order().id}`, `pay_bank:place:${order().id}`]);
    expect(ask.body).toContain('Cash on Delivery');
    expect(await tap('pay_cod', 'Cash on Delivery')).toContain('SC-1001');
    expect(order().payment_method).toBe('cod');
  });

  it('a tap on Bank Transfer sends ONE message with the details and the screenshot ask', async () => {
    await toPayment();
    const before = h.sent.length;
    const out = await tap('pay_bank', 'Bank Transfer');
    expect(h.sent.length - before).toBe(1);
    expect(out).toContain('Meezan Bank');
    expect(out).toContain('screenshot');
    expect(convo().current_state).toBe('awaiting_payment_proof');
  });

  it('typed "bank transfer" still sends one message, on no AI call', async () => {
    await toPayment();
    const before = h.sent.length; const reads = h.reads;
    await say('bank transfer');
    expect(h.sent.length - before).toBe(1);
    expect(h.reads).toBe(reads);
  });

  it('without a bank account the read-back names Cash on Delivery and offers Confirm', async () => {
    codOnly();
    await toPayment();
    const ask = h.sent.at(-1)!;
    expect(ask.body).toContain('Payment: Cash on Delivery');
    expect(ask.buttons).toEqual([`yes:place:${order().id}`, `no:place:${order().id}`]);
    expect(convo().current_state).toBe('confirming');
  });

  it('a COD confirmation without a PDF is one message (baseline was two)', async () => {
    await toPayment({ ...dha, name: 'علی' });
    const before = h.sent.length;
    await say('cash on delivery');
    expect(h.sent.length - before).toBe(1);
    expect(h.sent.at(-1)!.body).toContain('SC-1001');
  });

  it('a whole sale is four bot messages: the price, the deal with the address question, the read-back, the confirmation', async () => {
    await toPayment({ ...dha, name: 'علی' }); // an Urdu-script name: no PDF, so the confirmation is one text
    await tap('pay_cod');
    expect(h.sent).toHaveLength(4);
  });

  it('payment verified inside the window: one free-form message (the slip PDF carries the text)', async () => {
    await toPayment();
    await say('bank transfer');
    await photo();
    const before = h.sent.length;
    await verifyPayment(db.client, { merchantId: M }, order().id);
    expect(h.sent.length - before).toBe(1);
    expect(h.sent.at(-1)!.type).toBe('document');
    expect(h.sent.at(-1)!.body).toContain('Payment mil gaya');
    expect(order().pending_buyer_notice ?? null).toBeNull();
  });

  it('payment verified after the window closed: nothing sent, the order waits for the paid button', async () => {
    await toPayment();
    await say('bank transfer');
    await photo();
    convo().window_expires_at = new Date(Date.now() - 60_000).toISOString();
    const before = h.sent.length;
    await verifyPayment(db.client, { merchantId: M }, order().id);
    expect(h.sent.length).toBe(before);
    expect(order().pending_buyer_notice).toBe('payment_update');
    const n = notes().at(-1)!;
    expect(n.title).toContain('window closed');
    expect(n.data.action).toBe('payment_update');
    expect(n.body).toContain('Rs 4');
  });

  it('the paid button sends the approved template with the order params and clears the notice', async () => {
    await toPayment({ ...dha, name: 'Ali' });
    await say('bank transfer');
    await photo();
    convo().window_expires_at = new Date(Date.now() - 60_000).toISOString();
    await verifyPayment(db.client, { merchantId: M }, order().id);
    expect((await notifyBuyerNow(db.client, { merchantId: M }, order().id, 'payment_update'))).toMatchObject({ ok: false, code: 'template_not_approved' });
    db.add('message_templates', { merchant_id: M, waba_id: 'W', name: 'payment_update', language: 'en', status: 'approved', rejection_reason: null, wa_template_id: 't1' });
    const r = await notifyBuyerNow(db.client, { merchantId: M }, order().id, 'payment_update');
    expect(r).toMatchObject({ ok: true, template: 'payment_update' });
    const s = h.sent.at(-1)!;
    expect(s.type).toBe('template');
    expect(s.params).toEqual(['Ali', 'SC-1001', 'verify ho gayi hai, jald deliver karenge']);
    expect(order().pending_buyer_notice).toBeNull();
    expect(db.rows('messages').at(-1)).toMatchObject({ type: 'template', template_name: 'payment_update', sender: 'system' });
    // order_sent fills exactly two variables: the body is the one created in WhatsApp Manager.
    db.add('message_templates', { merchant_id: M, waba_id: 'W', name: 'order_sent', language: 'en', status: 'approved', rejection_reason: null, wa_template_id: 't2' });
    expect(await notifyBuyerNow(db.client, { merchantId: M }, order().id, 'order_sent')).toMatchObject({ ok: true, template: 'order_sent' });
    expect(h.sent.at(-1)!.params).toEqual(['Ali', 'SC-1001']);
  });

  it('a rejection after the window closed uses the same template with the reason', async () => {
    await toPayment({ ...dha, name: 'Ali' });
    await say('bank transfer');
    await photo();
    convo().window_expires_at = new Date(Date.now() - 60_000).toISOString();
    await rejectPayment(db.client, { merchantId: M }, order().id, 'amount short');
    expect(order().pending_buyer_notice).toBe('payment_update');
    db.add('message_templates', { merchant_id: M, waba_id: 'W', name: 'payment_update_v2', language: 'en', status: 'approved', rejection_reason: null });
    const r = await notifyBuyerNow(db.client, { merchantId: M }, order().id, 'payment_update');
    expect(r).toMatchObject({ ok: true, template: 'payment_update_v2' });
    expect(h.sent.at(-1)!.params).toHaveLength(3);
    expect(h.sent.at(-1)!.params![2]).toMatch(/^verify nahi ho saki \(wajah: amount short\), /);
  });

  it('the paid button refuses an order from another merchant and an unplaced order', async () => {
    await toPayment();
    expect(await notifyBuyerNow(db.client, { merchantId: 'someone-else' }, order().id, 'payment_update')).toMatchObject({ ok: false, status: 404 });
    expect(await notifyBuyerNow(db.client, { merchantId: M }, order().id, 'order_sent')).toMatchObject({ ok: false, code: 'NOT_PLACED' });
  });
});

describe('P2: only the payment methods the merchant enabled; the greeting', () => {
  const everyDay = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, { open: '10:00', close: '22:00' }]));

  it('COD off: the read-back names Bank Transfer, and a yes sends one message with the details and the screenshot ask', async () => {
    bankOnly();
    const back = await toPayment();
    expect(back).toContain('Payment: Bank Transfer');
    unplaced();
    const before = h.sent.length;
    const out = await say('haan');
    expect(h.sent.length - before).toBe(1);
    expect(out).toContain('Meezan Bank');
    expect(out).toContain('screenshot');
    expect(convo().current_state).toBe('awaiting_payment_proof');
    expect(order().payment_method).toBe('bank_transfer');
  });

  it('COD off: "cash on delivery" while waiting for the screenshot does not switch the order', async () => {
    bankOnly();
    await toPayment();
    await say('haan');
    const out = await say('cash on delivery kar dein', { payment: 'cod' });
    expect(out).toContain('Cash on Delivery available nahi');
    expect(order().payment_method).toBe('bank_transfer');
    expect(convo().current_state).toBe('awaiting_payment_proof');
  });

  it('COD only: the read-back asks to confirm, and a plain "haan" places the COD order', async () => {
    codOnly();
    const ask = await toPayment();
    expect(ask).toContain('"haan"');
    expect(ask).not.toContain('Bank Transfer');
    expect(await say('haan')).toContain('SC-1001');
    expect(order().payment_method).toBe('cod');
  });

  it('COD only: asking for bank transfer is refused, the order is read back with COD, and nothing is placed', async () => {
    codOnly();
    await toPayment();
    const out = await say('bank transfer');
    expect(out).toContain('Bank Transfer available nahi hai');
    expect(out).toContain('Payment: Cash on Delivery');
    unplaced();
  });

  it('neither method: the chat goes to the merchant instead of trapping the buyer', async () => {
    bankOnly();
    codOnly();
    await toPayment();
    expect(convo().status).toBe('human_takeover');
    expect(notes().some((n) => String(n.body).includes('No payment method'))).toBe(true);
  });

  it("the merchant's payment note appears under the bank details", async () => {
    merchant().settings.paymentInstructions = 'JazzCash bhi chalta hai: 0300-1234567';
    await toPayment();
    expect(await say('bank transfer')).toContain('JazzCash bhi chalta hai');
  });

  it("a greeting uses the merchant's own line and today's hours", async () => {
    merchant().bot_persona = { greeting: 'Khush aamdeed Test Shop mein!' };
    merchant().business_hours = everyDay;
    const out = await say('salam', greet);
    expect(out).toContain('Khush aamdeed Test Shop mein!');
    expect(out).toContain('Hum aaj 10:00–22:00 khule hain');
  });

  it('without a greeting or hours, the default greeting is unchanged', async () => {
    expect(await say('salam', greet)).toBe('Assalam-o-Alaikum! Kaise madad kar sakta hoon?');
  });

  it('a salaam in the middle of a checkout is not met with the shop greeting: the step is asked again', async () => {
    await toPayment();
    const out = await say('salam', greet);
    expect(out).not.toContain('Kaise madad kar sakta hoon');
    expect(out).toContain('Aapke order ka total Rs 950 hai');
  });
});

describe('M5: the message meter and the AI budget', () => {
  const month = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit' }).format(new Date());
  const usage = () => db.rows('message_usage').find((u) => u.phone_number_id === 'pn-1');
  /** Set this month's counters, on the row the AI charges may already have created (one row per number per month). */
  const setUsage = (patch: Record<string, number>) => {
    const row = usage() ?? db.add('message_usage', { merchant_id: M, phone_number_id: 'pn-1', period_month: month(), outbound_count: 0, inbound_count: 0, llm_calls: 0, llm_calls_day: db.karachiToday });
    Object.assign(row, patch);
  };

  it('inbound and outbound are not counted here (the client mock bypasses the meter), but AI calls are', async () => {
    await say('mug?', askPrice());
    expect(usage()?.llm_calls).toBeGreaterThanOrEqual(1); // the read is counted; compose throws in tests before counting matters
  });

  it('past the daily AI cap a new message is handed to the merchant, like an outage', async () => {
    merchant().settings = { ...merchant().settings, llmDailyCap: 100 };
    setUsage({ llm_calls: 100 });
    expect(await say('assalam o alaikum')).toContain('team se connect');
    expect(convo().status).toBe('human_takeover');
    expect(notes().at(-1)?.body).toContain('AI is unavailable');
  });

  it('after the free 1,000 with "hand off": a new chat is handed over, a buyer mid-checkout finishes', async () => {
    // A buyer already at the payment step first.
    await toPayment();
    merchant().settings = { ...merchant().settings, afterFreeQuota: 'handoff' };
    setUsage({ outbound_count: 1000 });
    expect(await tap('pay_cod', 'Cash on Delivery')).toContain('SC-1001'); // checkout finishes
    expect(convo().status).toBe('bot_active');
    // The next, new conversation (state completed → fresh) is handed over.
    expect(await say('salam, mug hai?', askPrice())).toContain('team se connect');
    expect(convo().status).toBe('human_takeover');
    expect(notes().at(-1)?.body).toContain('free 1000');
  });

  it('with "continue" (the default) the bot keeps selling past the free messages', async () => {
    setUsage({ outbound_count: 5000 });
    expect(await say('mug?', askPrice())).toContain('Rs 800');
    expect(convo().status).toBe('bot_active');
  });
});

describe('go-live: the owner can test while the bot is off', () => {
  it("bot off: buyers get silence, the owner's own phone still gets the bot (the test order for step 7)", async () => {
    merchant().settings = { ...merchant().settings, botEnabled: false };
    merchant().phone = '+92 ' + WA.slice(2); // the owner's phone, saved in a different format
    const before = h.sent.length;
    // A stranger: stored, no reply.
    await runOrchestrator(db.client, ctx, { waMessageId: 'in.x', from: '923009999999', type: 'text', rawType: 'text', text: 'salam', profileName: null, raw: { id: 'in.x', from: '923009999999', type: 'text' } } as NormalizedMessage);
    expect(h.sent.length).toBe(before);
    // The owner, from the phone on the shop profile: the bot answers and an order can be placed.
    expect(await say('mug?', askPrice())).toContain('Rs 800');
    await toPayment();
    await tap('pay_cod', 'Cash on Delivery');
    expect(order().status).toBe('confirmed');
  });
});

// Live chat, 2026-12-17: the bot said "Rs 640 mein de deta hoon... pakka karein?", the buyer answered
// "G" (ji), and the bot said salaam again and dropped the deal. The model reads g / ji / jee as a
// greeting or small talk, so a plain yes to the price on the table is decided in code.
describe('a plain yes while haggling closes at the price on the table', () => {
  const haggle = async () => {
    await say('mug?', askPrice());
    expect(await say('600 me de do', offer(600))).toContain('Rs 720'); // counter
    expect(convo().current_state).toBe('negotiating');
  };

  it.each(['G', 'g', 'ji', 'Jee', 'jee haan', 'G bhai', 'han ji', 'theek hai', 'ok'])('"%s" accepts the counter-offer, whatever the model would have said, with no AI call', async (yes) => {
    await haggle();
    const reads = h.reads;
    const out = await say(yes, greet); // what the model returned for "G" in the live chat
    expect(out).toContain('Rs 720 final');
    expect(out).toContain('naam, address');
    expect(out).not.toContain('Assalam');
    expect(convo().current_state).toBe('collecting_delivery');
    expect(db.rows('negotiations')[0]).toMatchObject({ status: 'agreed', agreed_price: 72000 });
    expect(h.reads).toBe(reads);
  });

  it('the live chat, line for line: Rs 672, "aur kam kar dain", Rs 640, "G" closes at Rs 640', async () => {
    await say('mug?', askPrice());
    await say('kuch kam kar dein', offer());
    expect(await say('kam kr dain', offer())).toContain('Rs 672');
    expect(await say('Bhai please aur kam kar dainn😭😭', offer())).toContain('Rs 640');
    const out = await say('G', greet);
    expect(out).toContain('Rs 640 final');
    expect(out).toContain('naam, address');
    expect(convo().current_state).toBe('collecting_delivery');
  });

  it("a yes with anything else in it is still the model's call", async () => {
    await haggle();
    const reads = h.reads;
    await say('ji nahi', offer());
    await say('ok lekin 650 kar dein', offer(650));
    expect(h.reads).toBe(reads + 2);
  });

  it('"nahi chahiye itne ka" while haggling is a move in the haggle, not a cancel question', async () => {
    await haggle();
    const out = await say('nahi chahiye itne ka', { kind: 'shopping', orderRequest: 'cancel' });
    expect(out).toContain('Rs 672');
    expect(out).not.toContain('cancel');
  });

  it('outside haggling a bare "G" is not an order: the model decides', async () => {
    const reads = h.reads;
    expect(await say('G', greet)).toContain('Assalam');
    expect(h.reads).toBe(reads + 1);
    expect(db.rows('negotiations')).toHaveLength(0);
  });
});

// 2026-12-17, the same afternoon: the order was placed and dispatched, the buyer answered the
// dispatch notice with "G received", and the bot asked "Zara batayein kaunsa product chahiye?".
// The model has no steady reading of such a line, so it is decided in code.
describe('thanks or "received" gets a thank-you, never "kaunsa product chahiye?" and never an order', () => {
  const placed = async () => {
    await toPayment();
    expect(await say('cash on delivery')).toContain('Order SC-1001 confirm');
    expect(convo().current_state).toBe('completed');
  };
  /** The live chat: placed, then dispatched from the portal with courier "tcs", tracking 12345678, note "3". */
  const dispatched = async () => {
    await placed();
    expect((await markPreparing(db.client, { merchantId: M }, order().id)).ok).toBe(true);
    expect((await markDispatched(db.client, { merchantId: M }, order().id, { courier: 'tcs', trackingRef: '12345678', etaText: '3' })).ok).toBe(true);
    expect(h.sent.at(-1)?.body).toBe('Aap ka order SC-1001 bhej diya gaya hai. Courier: tcs (12345678). 3 din mein pohanch jaye ga.');
  };
  const thanked = (out: string) => {
    expect(out).toContain('Shukriya');
    expect(out).not.toContain('kaunsa product');
    expect(out).not.toContain('Rs');
  };

  it.each(['G received', 'g received.', 'Received', 'G mil gaya', 'mil gaya', 'ok received', 'shukriya', 'Thanks bhai', 'thank you 🙏', 'G', 'ok', 'theek hai'])(
    '"%s" after the dispatch notice: a thank-you, no AI call, the order untouched',
    async (msg) => {
      await dispatched();
      const reads = h.reads;
      thanked(await say(msg, buy)); // a "yes" with no product is the catch-all the live chat fell into
      expect(h.reads).toBe(reads);
      expect(convo().current_state).toBe('completed');
      expect(db.rows('orders')).toHaveLength(1);
      expect(order().status).toBe('dispatched');
    }
  );

  it.each([['an agreement', buy], ['thanks', { kind: 'thanks' } as const]])('wording the rule does not know, read as %s by the model: still a thank-you', async (_what, read) => {
    await dispatched();
    const reads = h.reads;
    thanked(await say('acha jee parcel aa gaya hai', read));
    expect(h.reads).toBe(reads + 1);
    expect(convo().current_state).toBe('completed');
  });

  it('read as thanks and as a status question at once (the live model, 1 run in 3): thanks wins', async () => {
    await dispatched();
    thanked(await say('acha jee parcel aa gaya hai', { kind: 'thanks', orderRequest: 'status' }));
  });

  it('a photo after the order is never thanked', async () => {
    await dispatched();
    expect(await say('', smallTalk, 'image')).not.toContain('Shukriya');
  });

  it('thanks once: an "ok" straight after the thank-you gets no second one', async () => {
    await dispatched();
    thanked(await say('G received'));
    const sent = h.sent.length;
    expect(await say('ok')).toBe('');
    expect(await say('👍 shukriya')).toBe(''); // the unanswered "ok" before it must not reset the count
    expect(h.sent.length).toBe(sent);
  });

  it('a real question after the order is still answered: status, a new product, a complaint', async () => {
    await dispatched();
    expect(await say('order kahan hai')).toContain('SC-1001 bhej diya gaya hai');
    expect(await say('coffee mug kitne ka hai', askPrice())).toContain('Rs 800');
    await say('abhi tak nahi mila', { kind: 'order', needsHuman: true });
    expect(convo().status).toBe('human_takeover');
  });

  it('a greeting after the order is still a greeting', async () => {
    await placed();
    expect(await say('salam', greet)).toContain('Assalam');
  });

  it('after the add-on suggestion, "G received" does not buy the add-on', async () => {
    addCap();
    await toPayment();
    expect(await say('cash on delivery')).toContain('Cap bhi hai, sirf Rs 300'); // the suggestion follows the confirmation
    const reads = h.reads;
    thanked(await say('G received', buy));
    expect(h.reads).toBe(reads);
    // The add-on's turn is over: a later "ok" must not find it still on the table.
    expect(convo().current_state).toBe('completed');
    expect(convo().context.activeProductId).toBeUndefined();
    expect(await say('ok', buy)).toBe('');
    expect(db.rows('orders')).toHaveLength(1);
  });

  it('"nahi" to the add-on suggestion declines it, on no AI call', async () => {
    addCap();
    await toPayment();
    await say('cash on delivery');
    const reads = h.reads;
    expect(await say('nahi shukriya')).not.toBe('');
    expect(h.reads).toBe(reads);
    expect(db.rows('negotiations').filter((n) => n.product_id === 'cap')).toHaveLength(0);
    expect(db.rows('orders')).toHaveLength(1);
  });

  it('while still shopping, "shukriya" after a price is thanks: no AI call, the chat stays where it was', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    const before = { state: convo().current_state, context: { ...convo().context, at: 0 } };
    const reads = h.reads;
    thanked(await say('shukriya bhai', buy));
    expect(h.reads).toBe(reads);
    expect(convo().current_state).toBe(before.state);
    expect({ ...convo().context, at: 0 }).toEqual(before.context);
    expect(db.rows('orders')).toHaveLength(0);
  });

  it('a bare "ok" while still shopping is not thanks: the model decides, as before', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    const reads = h.reads;
    expect(await say('ok', buy)).toContain('Rs 800 final');
    expect(h.reads).toBe(reads + 1);
  });

  it('with more in it than thanks, the model decides', async () => {
    await dispatched();
    const reads = h.reads;
    expect(await say('received, ek aur mug bhej dein', { kind: 'shopping', shop: 'order', productQuery: 'coffee mug' })).toContain('Rs 800');
    expect(await say('mil gaya?', { kind: 'order', orderRequest: 'status' })).toContain('SC-1001');
    expect(h.reads).toBe(reads + 2);
  });
});

describe('M6: suspension', () => {
  it('a suspended shop stores the message and never replies', async () => {
    merchant().status = 'suspended';
    const before = h.sent.length;
    await say('salam', greet);
    expect(h.sent.length).toBe(before);
    expect(convo().current_state).toBe('greeting');
  });
});

describe('opt-out and block (P5)', () => {
  const quiet = async () => {
    const reads = h.reads; const sent = h.sent.length; const unread = convo().unread_count;
    expect(await say('hi', greet)).toBe('');
    expect(h.reads).toBe(reads); // no LLM call
    expect(h.sent.length).toBe(sent);
    expect(convo().unread_count).toBe(unread + 1); // but it shows in the inbox
  };

  it('an opted-out customer gets no reply and costs no AI call', async () => {
    customer().wa_opt_in_status = 'out';
    await quiet();
  });

  it('a blocked customer is silent the same way', async () => {
    customer().is_blocked = true;
    await quiet();
  });

  it('"stop" in any state: one goodbye, then silence', async () => {
    const reach: Record<string, () => Promise<unknown>> = {
      greeting: async () => undefined,
      product_qa: () => say('coffee mug kitne ka hai', askPrice()),
      negotiating: async () => { await say('coffee mug kitne ka hai', askPrice()); await say('600 me de do', offer(600)); },
      collecting_delivery: async () => { await say('coffee mug kitne ka hai', askPrice()); await say('theek hai', buy); },
      selecting_payment: () => toPayment(),
      confirming: async () => { codOnly(); await toPayment(); },
      awaiting_payment_proof: async () => { await toPayment(); await say('bank transfer'); },
    };
    for (const [state, go] of Object.entries(reach)) {
      shop();
      await go();
      expect(convo().current_state, state).toBe(state);
      expect(await say('STOP'), state).toContain('aainda message nahi karenge');
      expect(customer().wa_opt_in_status, state).toBe('out');
      expect(db.rows('orders').filter((o) => o.status === 'draft'), state).toHaveLength(0); // nothing half-built is left behind
      await quiet();
    }
  });

  it('the stop words are whole-message only: "order band karo" during checkout is a cancel question, not an opt-out', async () => {
    await toPayment();
    expect(await say('order band karo', { orderRequest: 'cancel' })).toContain('cancel kar doon');
    expect(await say('haan')).toContain('cancel kar diya');
    expect(customer().wa_opt_in_status).toBeUndefined();
  });

  it('"start" re-opts in with one welcome, and the bot answers again', async () => {
    await say('stop');
    expect(await say('start')).toContain('Khush aamdeed');
    expect(customer()).toMatchObject({ wa_opt_in_status: 'in', wa_opt_in_source: 'keyword' });
    expect(await say('coffee mug kitne ka hai', askPrice())).toContain('Rs 800');
  });

  it('the model cannot opt a buyer out: it tells them the word that does', async () => {
    const out = await say('mujhe message mat karna', { kind: 'other', reply: 'Theek hai. Messages band karne ke liye sirf STOP likh kar bhej dein.' });
    expect(out).toContain('STOP');
    expect(customer().wa_opt_in_status).toBeUndefined();
  });
});

describe('stock double-order guard (P5, FR-P5.7)', () => {
  it('a buyer with an open order cannot start a second one for more than what is left', async () => {
    await say('2 coffee mug', askPrice('coffee mug', 2));
    await say('theek hai', buy);
    await say('address', address());
    expect(await say('cash on delivery')).toContain('confirm');
    expect(stock()).toBe(1); // the first order holds 2 of 3
    expect(await say('3 aur coffee mug', askPrice('coffee mug', 3))).toContain('sirf 1 available');
    expect(db.rows('orders').filter((o) => o.status === 'confirmed')).toHaveLength(1);
  });
});

describe('opt-out during checkout cancels the pending order (fix after the P5 review)', () => {
  it('"band karo" while waiting for the screenshot: order cancelled, stock back, merchant told, buyer opted out and told', async () => {
    await toPayment();
    await say('bank transfer');
    expect(order().status).toBe('awaiting_payment');
    expect(stock()).toBe(2);
    const out = await say('band karo');
    expect(out).toContain('aainda message nahi karenge');
    expect(out).toContain('cancel');
    expect(out).toContain('start');
    expect(order().status).toBe('cancelled');
    expect(stock()).toBe(3);
    expect(customer().wa_opt_in_status).toBe('out');
    expect(notes().at(-1)?.title).toContain('cancelled');
    expect(db.rows('order_status_history').at(-1)).toMatchObject({ to_status: 'cancelled', changed_by: 'customer' });
  });

  it('STOP with nothing in progress just opts out', async () => {
    const out = await say('STOP');
    expect(out).not.toContain('cancel');
    expect(customer().wa_opt_in_status).toBe('out');
    expect(db.rows('orders')).toHaveLength(0);
  });
});

describe('billing mode (P7, FR-P7.6)', () => {
  const sub = (patch: Record<string, unknown>) => db.add('subscriptions', { merchant_id: M, plan: 'pilot', status: 'trial', trial_ends_at: new Date(Date.now() + 86_400_000).toISOString(), ...patch });

  it('a trial shop sells', async () => {
    sub({});
    expect(await say('coffee mug kitne ka hai', askPrice())).toContain('Rs 800');
  });

  it('past_due: a new chat is handed to the merchant, with the reason, and the message is kept', async () => {
    sub({ status: 'past_due' });
    const reads = h.reads;
    expect(await say('coffee mug kitne ka hai', askPrice())).not.toContain('Rs 800');
    expect(convo().status).toBe('human_takeover');
    expect(h.reads).toBe(reads);
    expect(notes().some((n) => String(n.body).includes('unpaid invoice'))).toBe(true);
  });

  it('a buyer already in checkout finishes before the mode applies', async () => {
    const s = sub({});
    await toPayment();
    s.status = 'past_due';
    expect(await say('cash on delivery')).toContain('confirm');
    expect(order().status).toBe('confirmed');
  });

  // The trial's own limit is messages, not chats (the owner's rule, 2026-12-29): the 1,000th message
  // the shop sends ends it, and the next buyer message outside a checkout is handed to the merchant.
  it('a trial that has sent its 1,000 messages ends at the buyer\'s next message: one invoice, the chat handed over', async () => {
    const s = sub({});
    const usage = db.add('message_usage', { merchant_id: M, phone_number_id: 'PN-OTHER', period_month: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit' }).format(new Date()), outbound_count: 990, inbound_count: 5000 });
    expect(await say('coffee mug kitne ka hai', askPrice())).toContain('Rs 800'); // 990 sent: still selling
    expect(s.status).toBe('trial');

    usage.outbound_count = 1000;
    const reads = h.reads;
    expect(await say('aur sasta?', askPrice())).not.toContain('Rs 800'); // not in checkout, so the mode applies
    expect(h.reads).toBe(reads); // the model was not asked
    expect(s.status).toBe('past_due');
    expect(db.rows('invoices')).toHaveLength(1);
    expect(db.rows('invoices')[0]).toMatchObject({ plan: 'basic', status: 'due' });
    expect(notes().some((n) => String(n.body).includes('unpaid invoice'))).toBe(true);
    expect(db.rows('notifications').some((n) => n.title === 'Your free pilot has ended: 1,000 messages used')).toBe(true);
  });

  it('the conversation allowance: the 1,000th chat of a pilot month hands off until the period resets', async () => {
    sub({});
    const now = new Date().toISOString();
    for (let i = 0; i < 1000; i++) db.add('conversations', { merchant_id: M, status: 'bot_active', current_state: 'completed', last_message_at: now, context: {} });
    await say('hi', greet);
    expect(convo().status).toBe('human_takeover');
    expect(notes().some((n) => String(n.body).includes('conversation allowance'))).toBe(true);
  });
});

describe('a stale payment button (review P2-19)', () => {
  it('tapping "Cash on Delivery" after COD was switched off explains, reads the order back with Bank Transfer and places nothing', async () => {
    await toPayment(); // both buttons were offered
    bankOnly();
    const out = await tap('pay_cod', 'Cash on Delivery');
    expect(out).toContain('Cash on Delivery available nahi');
    expect(out).toContain('Payment: Bank Transfer');
    unplaced();
    expect(await say('haan')).toContain('Meezan Bank');
    expect(order().payment_method).toBe('bank_transfer');
  });

  it('a payment button from before this release (no order in its id) places nothing: the order is read back', async () => {
    await toPayment();
    const out = await tapExact('pay_cod', 'Cash on Delivery');
    expect(out).toContain('Total: Rs 950');
    unplaced();
  });
});

describe('order-status questions (P8, FR-P8.3)', () => {
  it('"mera order kahan hai?" with no order: says so, no price, no AI call for the keyword form', async () => {
    const reads = h.reads;
    const r = await say('Mera order kahan hai?');
    expect(r).toContain('koi order abhi record mein nahi');
    expect(r).not.toContain('Rs');
    expect(h.reads).toBe(reads);
  });

  it('after an order: the number and status, from the keyword and from what the model reads', async () => {
    await toPayment();
    await say('cash on delivery');
    expect(await say('status')).toContain('order SC-1001 confirm ho chuka hai');
    expect(await say('order kahan pohncha', { kind: 'order', orderRequest: 'status' })).toContain('SC-1001');
    expect(await say('payment kar di', { kind: 'order', orderRequest: 'paid' })).toContain('SC-1001');
  });

  it('mid-checkout, "status" answers and asks the step again; while awaiting a screenshot it says so', async () => {
    await toPayment();
    const out = await say('status');
    expect(out).toContain('Aapka order abhi place nahi hua'); // not placed yet
    expect(out).toContain('Aapke order ka total Rs 950 hai');
    expect(convo().current_state).toBe('selecting_payment');
    await say('bank transfer');
    expect(await say('order status')).toContain('payment ke intezar mein');
    expect(convo().current_state).toBe('awaiting_payment_proof');
  });

  it('talk that is about nothing in the shop gets a plain line: never a price, never "kaunsa product chahiye?"', async () => {
    expect(await say('mausam kaisa hai', smallTalk)).toBe('Ji bilkul! Batayein kaise madad karoon?');
  });
});

describe('edited and deleted messages (numbers on the WhatsApp Business app)', () => {
  it('are stored only, never answered: the bot already replied to the original', async () => {
    let n = 0;
    for (const rawType of ['edit', 'revoke']) {
      const id = `in.edit.${++n}`;
      await runOrchestrator(db.client, ctx, { waMessageId: id, from: WA, type: 'text', rawType, text: rawType === 'edit' ? '3 chahiye' : null, profileName: null, raw: { id, from: WA, type: rawType } } as NormalizedMessage);
    }
    expect(h.sent).toHaveLength(0);
    expect(h.reads).toBe(0);
  });
});

// The shop number is also the merchant's own WhatsApp (Meta "coexistence"), so friends and family
// write to it too. Until someone asks about buying, the bot stays out: a reply costs one of the
// month's free messages, and a sales pitch to the merchant's brother is worse than the cost.
describe('a new contact on a number that is also on the WhatsApp Business app', () => {
  const PLAIN = 'Ji! Kaise madad kar sakta hoon?';
  beforeEach(() => { ctx.onBusinessApp = true; });
  afterEach(() => { ctx.onBusinessApp = false; vi.useRealTimers(); });

  /** Nothing is sent, and the chat shows as unread in the inbox (the webhook already stored the message). */
  const staysQuiet = async (send: () => Promise<string>) => {
    const sent = h.sent.length; const unread = convo().unread_count;
    expect(await send()).toBe('');
    expect(h.sent.length).toBe(sent);
    expect(convo().unread_count).toBe(unread + 1);
    expect(convo().status).toBe('bot_active');
  };
  const voiceNote = () => say('', {}, 'audio');

  it('a bare greeting gets one plain line: no salaam, no shop greeting, no hours', async () => {
    merchant().bot_persona = { greeting: 'Assalam-o-Alaikum! Khush aamdeed Test Shop mein!' };
    merchant().business_hours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, { open: '10:00', close: '22:00' }]));
    expect(await say('salam', greet)).toBe(PLAIN);
    expect(convo().current_state).toBe('greeting'); // still a new contact
  });

  it('a second greeting the same day gets no reply', async () => {
    await say('hi', greet);
    await staysQuiet(() => say('hello', greet));
  });

  it('a greeting a day later gets the plain line again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await say('hi', greet);
    vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    expect(await say('hi', greet)).toBe(PLAIN);
  });

  it.each([
    ['small talk', 'kal milte hain?', smallTalk],
    ['thanks', 'shukriya yar', { kind: 'thanks' }],
    ['a bare yes', 'ji', buy],
    ['a bare no', 'nahi yar', { kind: 'shopping', answer: 'no' }],
    ['an address on its own', 'ghar 5 gali 2 aa jao', { kind: 'shopping', delivery: { address: 'ghar 5 gali 2' } }],
    // The bot has never taken an order from a new contact, so it could only say "no order on record":
    // wrong for a customer the merchant served by hand, and "paise bhej diye" is also what friends write.
    ['a payment claim', 'paise bhej diye', { kind: 'order', orderRequest: 'paid' }],
    ['an order question', 'mera parcel kab aayega?', { kind: 'order', orderRequest: 'status' }],
  ] as const)('%s gets no reply and shows as unread', async (_what, text, read) => {
    await staysQuiet(() => say(text, read));
    expect(convo().current_state).toBe('greeting');
  });

  it('a photo with no words gets no reply and costs no AI call', async () => {
    await staysQuiet(photo);
    expect(h.reads).toBe(0);
  });

  it('a voice note that could not be read is asked for in writing, once a day', async () => {
    // Unreadable is usually our side (the transcription quota), and buyers do open with voice notes.
    expect(await voiceNote()).toContain('likh kar bhej dein');
    expect(convo().current_state).toBe('greeting');
    await staysQuiet(voiceNote);
  });

  it('a cart sent from the WhatsApp catalog is a buyer, never met with silence', async () => {
    const from = h.sent.length;
    await say('', {}, 'order');
    expect(h.sent.length).toBe(from + 1);
    expect(convo().current_state).not.toBe('greeting');
  });

  it('opting back in with "start" makes them a customer: their next message is answered', async () => {
    customer().wa_opt_in_status = 'out';
    expect(await say('start')).toContain('Khush aamdeed');
    expect(await say('theek hai', buy)).not.toBe('');
  });

  it('a buying message is answered at once, on one AI call', async () => {
    expect(await say('coffee mug kitne ka hai', askPrice())).toContain('Rs 800');
    expect(h.reads).toBe(1); // the gate's reading is reused, not asked for twice
    expect(convo().current_state).not.toBe('greeting');
  });

  it('a message that names a product is a buyer, whatever else it reads as', async () => {
    expect(await say('acha wo coffee mug', { kind: 'other', productQuery: 'coffee mug' })).not.toBe('');
  });

  it('once the bot has started with them, a greeting gets the shop greeting as before', async () => {
    merchant().bot_persona = { greeting: 'Khush aamdeed Test Shop mein!' };
    await say('coffee mug kitne ka hai', askPrice());
    expect(await say('salam', greet)).toContain('Khush aamdeed Test Shop mein!');
  });

  it('a shop question starts the bot too, so the small talk after it is answered', async () => {
    expect(await say('delivery kitne din mein?', { kind: 'shopping', needsMerchant: true })).toContain('malik se confirm');
    expect(await say('acha theek', smallTalk)).toContain('Ji bilkul');
  });

  it('the whole-message "order status" gets no reply and costs no AI call', async () => {
    await staysQuiet(() => say('order status'));
    expect(h.reads).toBe(0);
  });

  it('asking for the owner still hands the chat over', async () => {
    expect(await say('malik se baat karni hai', { kind: 'other', needsHuman: true })).toContain('team se connect');
    expect(convo().status).toBe('human_takeover');
    expect(convo().context.resume_state).toBe('browsing'); // handed back, they are a customer, not a new contact again
  });

  it('STOP still opts them out', async () => {
    expect(await say('stop')).not.toBe('');
    expect(customer().wa_opt_in_status).toBe('out');
  });

  it('with the AI down the chat is handed over, as on any number', async () => {
    h.aiDown = true;
    expect(await say('salam')).toContain('team se connect');
    expect(convo().status).toBe('human_takeover');
  });

  describe('when the free messages are used up and the shop hands new chats over', () => {
    beforeEach(() => {
      merchant().settings = { ...merchant().settings, afterFreeQuota: 'handoff' };
      const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit' }).format(new Date());
      db.add('message_usage', { merchant_id: M, phone_number_id: 'pn-1', period_month: month, outbound_count: 1000, inbound_count: 0, llm_calls: 0, llm_calls_day: db.karachiToday });
    });
    it('a personal contact is not sent the "handed to the owner" line', async () => {
      await staysQuiet(() => say('kal milte hain?', smallTalk));
    });
    it('a buyer is handed over as before', async () => {
      expect(await say('coffee mug kitne ka hai', askPrice())).toContain('team se connect');
    });
  });

  it('a number that is not on the Business app is unchanged: small talk, an unreadable voice note and a wordless photo all get their usual reply', async () => {
    ctx.onBusinessApp = false;
    expect(await say('kal milte hain?', smallTalk)).toContain('Ji bilkul');
    expect(await voiceNote()).toContain('likh kar bhej dein');
    expect(await voiceNote()).toContain('likh kar bhej dein'); // every time, not once a day
    expect(await photo()).not.toBe('');
    expect(await say('order status')).toContain('koi order abhi record mein nahi');
  });
});
