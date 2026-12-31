// The 19 wrong replies found in the audit of 2026-12-17 (CHANGELOG), one test each. Cases 1-5 are
// the ones that placed, switched or cancelled an order, or moved a price, on words that did not
// ask for it. Each has a second test for the day the model misreads the same words: the code
// still does nothing but ask.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { M, WA, ctx, addCap, address, askPrice, buy, convo, db, h, notes, offer, order, placeBank, placeCod, say, shop, stock, tap, toPayment } from '../test-support/flow-harness';
import type { NormalizedMessage } from '../whatsapp/types';
import { runOrchestrator } from './orchestrator';
import { etaLine, markDispatched, markPreparing } from './order-stages';
import { rejectPayment } from './payment-service';

vi.mock('../llm', async (orig) => (await import('../test-support/flow-mocks')).llm(await orig<typeof import('../llm')>()));
vi.mock('../whatsapp/client', async () => (await import('../test-support/flow-mocks')).client());
vi.mock('../whatsapp/media', async () => (await import('../test-support/flow-mocks')).media());

beforeEach(() => shop());

const untouched = () => {
  expect(order().status).toBe('draft');
  expect(order().order_number ?? null).toBeNull();
  expect(db.rows('payments')).toHaveLength(0);
};

describe('1. at the payment step, a question that mentions cash or delivery is not a choice of Cash on Delivery', () => {
  it.each([
    'delivery par kitne paise lagenge?',
    'cash nahi hai abhi',
    'cash on delivery pe extra charges hain?',
  ])('"%s" is answered, the step is asked again, and no order is placed', async (q) => {
    await toPayment();
    const out = await say(q, { kind: 'shopping', reply: 'Ji, DHA Phase 5 ki delivery Rs 150 hai.' });
    untouched();
    expect(out).toContain('DHA Phase 5 ki delivery Rs 150 hai'); // the answer is the model's
    expect(out).toContain('Rs 950'); // then the step resumes: the total, and how to pay
    expect(convo().current_state).toBe('selecting_payment');
    expect(await tap('pay_cod', 'Cash on Delivery')).toContain('Order SC-1001 confirm'); // the buyer can still finish
  });

  it('when the model itself reads the question as choosing COD, the buyer gets the order read back, and only a yes places it', async () => {
    await toPayment();
    const back = await say('cash on delivery pe extra charges hain?', { payment: 'cod' });
    untouched();
    expect(back).toContain('Coffee Mug x1');
    expect(back).toContain('Total: Rs 950');
    expect(back).toContain('Payment: Cash on Delivery');
    expect(await say('haan')).toContain('Order SC-1001 confirm');
    expect(order()).toMatchObject({ status: 'confirmed', payment_method: 'cod', total: 95000 });
  });
});

describe('2. while the bot waits for the screenshot, a remark about delivery or cash does not switch the order to COD', () => {
  it.each([
    ['delivery pe kab tak aayega?', { kind: 'order', reply: 'Ye main malik se confirm kar ke batata hoon.', needsMerchant: true }],
    ['maine cash jama karwa diya hai', { kind: 'order', orderRequest: 'paid' }],
  ] as const)('"%s" leaves the bank order as it is and asks for the screenshot', async (q, read) => {
    await placeBank();
    const out = await say(q, read);
    expect(order()).toMatchObject({ status: 'awaiting_payment', payment_method: 'bank_transfer' });
    expect(out).toContain('screenshot');
    expect(out).not.toContain('confirm ✅');
  });

  it('"COD kar dein" as the live model reads it (a payment choice AND a change) still asks, never hands the chat over', async () => {
    await placeBank();
    const ask = await say('COD kar dein', { kind: 'order', payment: 'cod', orderRequest: 'change' });
    expect(ask).toContain('Cash on Delivery par kar doon');
    expect(convo().status).toBe('bot_active');
    expect(order().payment_method).toBe('bank_transfer');
  });

  it('a real "COD kar dein" is asked back first, and the order switches only on a yes', async () => {
    await placeBank();
    const ask = await say('COD kar dein', { payment: 'cod' });
    expect(order().payment_method).toBe('bank_transfer');
    expect(ask).toContain('Cash on Delivery par kar doon');
    expect(ask).toContain('Rs 950');
    expect(await say('haan')).toContain('Order SC-1001 confirm');
    expect(order()).toMatchObject({ status: 'confirmed', payment_method: 'cod' });
  });
});

describe('3. "COD nahi chahiye, bank transfer karunga" chooses bank transfer; it never cancels', () => {
  it('the order is read back with Bank Transfer, and a yes places it', async () => {
    await toPayment();
    const back = await say('COD nahi chahiye, bank transfer karunga', { payment: 'bank' });
    untouched();
    expect(back).toContain('Payment: Bank Transfer');
    expect(back).toContain('Total: Rs 950');
    expect(await say('haan')).toContain('Meezan Bank');
    expect(order()).toMatchObject({ status: 'awaiting_payment', payment_method: 'bank_transfer' });
  });

  it('when the model reads it as a cancel, the buyer is asked before anything is cancelled', async () => {
    await toPayment();
    const ask = await say('COD nahi chahiye, bank transfer karunga', { orderRequest: 'cancel' });
    untouched();
    expect(ask).toContain('cancel kar doon');
    expect(await say('nahi nahi', { answer: 'no' })).not.toContain('cancel kar diya');
    untouched();
  });
});

describe('4. "ok" after the add-on suggestion buys nothing, however often it is said', () => {
  const codOnlyWithAddOn = async () => {
    addCap();
    db.rows('bank_accounts')[0]!.is_active = false; // COD only: the shop where a second "ok" placed SC-1002
    await toPayment();
    expect(await say('haan')).toContain('Cap bhi hai, sirf Rs 300'); // SC-1001 confirmed, then the suggestion
  };

  it('two "ok"s place no second order and start none', async () => {
    await codOnlyWithAddOn();
    await say('ok', buy); // the model read the live "ok" as an accept
    await say('ok', buy);
    expect(db.rows('orders')).toHaveLength(1);
    expect(db.rows('negotiations').filter((n) => n.product_id === 'cap')).toHaveLength(0);
  });

  it('asking for the add-on in words reads the new order back; a yes to that places it', async () => {
    await codOnlyWithAddOn();
    const back = await say('haan cap bhi bhej dein', buy);
    expect(back).toContain('Cap x1');
    expect(back).toContain('Total: Rs 450'); // 300 + DHA delivery 150
    expect(db.rows('orders').filter((o) => o.status !== 'draft')).toHaveLength(1);
    expect(await say('haan')).toContain('Order SC-1002 confirm');
  });
});

describe('an order named by its number', () => {
  const cancel = { kind: 'order', orderRequest: 'cancel' } as const;
  /** SC-1001 is placed, and a cap is on the table. */
  const placedAndLooking = async () => {
    addCap();
    db.rows('merchants')[0]!.settings.upsellEnabled = false;
    await placeCod();
    await say('cap kitne ki hai', askPrice('cap'));
  };

  it('is the one that is cancelled, not the one being built, which goes on', async () => {
    await placedAndLooking();
    await say('order kar dein', buy);
    await say('DHA Phase 5 bhej dein', address());
    expect(await say('SC-1001 cancel kar do', cancel)).toContain('Order SC-1001 cancel kar doon?');
    expect(await say('haan')).toMatch(/order SC-1001 cancel kar diya hai[^]*Cap x1/);
    expect(db.rows('orders').map((o) => [o.order_number ?? 'draft', o.status])).toEqual([['SC-1001', 'cancelled'], ['draft', 'draft']]);
  });

  it('a cancel that names none, with one on its way and one being built, says which it means', async () => {
    await placedAndLooking();
    await say('order kar dein', buy);
    expect(await say('cancel kar do', cancel)).toContain('Naya order, jo abhi place nahi hua, cancel kar doon?');
  });

  it.each(['SC-1001 cancel kar do', 'mera order cancel kar do'])('"%s" while haggling never moves the price of something else', async (text) => {
    await placedAndLooking();
    await say('100 kar dein', offer(100));
    const at = db.rows('negotiations').at(-1)!.last_bot_offer;
    expect(await say(text, cancel)).toContain('Order SC-1001 cancel kar doon?');
    expect(db.rows('negotiations').at(-1)!.last_bot_offer).toBe(at);
  });

  it('a new address for it does not go to the one being built', async () => {
    await placedAndLooking();
    await say('order kar dein', buy);
    await say('SC-1001 ka pata House 77 DHA Phase 6 kar dein', { kind: 'order', orderRequest: 'change', delivery: { address: 'House 77', area: 'DHA Phase 6' } });
    expect(convo().status).toBe('human_takeover');
    expect(notes().at(-1)!.body).toContain('wants to change order SC-1001 (confirmed)');
    expect(JSON.stringify(convo().context)).not.toContain('House 77');
  });

  it('is the one that goes to Cash on Delivery, not the newest', async () => {
    db.rows('merchants')[0]!.settings.upsellEnabled = false;
    db.rows('products')[0]!.stock = 9;
    await placeBank();
    await placeBank();
    expect(db.rows('orders').map((o) => o.order_number)).toEqual(['SC-1001', 'SC-1002']);
    expect(await say('SC-1001 ko cod kar dein', { kind: 'order', payment: 'cod', orderRequest: 'change' })).toContain('Order SC-1001 ko Cash on Delivery');
    await say('haan');
    expect(db.rows('orders').map((o) => o.payment_method)).toEqual(['cod', 'bank_transfer']);
  });

  it('cancelled, the other one still waits for its payment, and the chat knows it', async () => {
    db.rows('products')[0]!.stock = 9;
    await placeBank();
    await placeBank();
    await say('SC-1002 cancel kar do', cancel);
    expect(await say('haan')).toContain('Aapke order SC-1001 ki payment abhi baqi hai');
    expect(await say('ok', buy)).toContain('SC-1001 payment ke intezar mein');
  });

  it('an older one of the same buyer is found too', async () => {
    await placedAndLooking();
    db.add('orders', { ...order(), id: 'later', order_number: 'SC-1002', status: 'preparing', placed_at: '2099-01-01T00:00:00Z' });
    expect(await say('SC-1001 kahan hai', { kind: 'order', orderRequest: 'status' })).toContain('SC-1001 confirm ho chuka');
  });
});

describe('an order whose payment screenshot has arrived', () => {
  it('is cancelled by the merchant, not by a "haan": there may be money to give back', async () => {
    await placeBank();
    await say('', {}, 'image');
    await say('cancel kar do', { kind: 'order', orderRequest: 'cancel' });
    expect(order().status).toBe('awaiting_payment');
    expect(convo().status).toBe('human_takeover');
    expect(notes().at(-1)!.body).toContain('already sent a payment screenshot');
  });

  it('"stop" leaves it, and all its items, in place', async () => {
    await placeBank();
    await say('', {}, 'image');
    const items = db.rows('order_items').length;
    await say('stop');
    expect([order().status, db.rows('order_items').length]).toEqual(['awaiting_payment', items]);
  });
});

it('a buyer’s cancel that crosses the merchant’s "preparing" cancels nothing', async () => {
  await placeCod();
  await say('cancel kar do', { kind: 'order', orderRequest: 'cancel' });
  const left = stock();
  const from = db.from.bind(db);
  let reads = 0;
  db.from = ((table: string) => { if (table === 'orders' && ++reads === 3) order().status = 'preparing'; return from(table); }) as typeof db.from;
  const said = await say('haan');
  db.from = from as typeof db.from;
  expect(said).not.toContain('cancel kar diya');
  expect([order().status, stock(), convo().status]).toEqual(['preparing', left, 'human_takeover']);
});

it.each([[5, 'draft'], [0, 'confirmed'], [600, 'confirmed']])('a WhatsApp "COD" sent %i seconds before the read-back: %s', async (seconds, status) => {
  await toPayment();
  const id = 'in.timed';
  const at = Math.floor((Date.parse(convo().context.confirm.at) - seconds * 1000) / 1000);
  await runOrchestrator(db.client, ctx, { waMessageId: id, from: WA, type: 'text', rawType: 'text', text: 'COD', profileName: null, raw: { id, from: WA, type: 'text', timestamp: String(at) } } as NormalizedMessage);
  expect(order().status).toBe(status);
});

it('"ok" to the bank details is not a second order', async () => {
  await placeBank();
  const reads = h.reads;
  expect(await say('ok', buy)).toContain('Payment ka screenshot yahan bhej dein');
  expect(h.reads).toBe(reads);
  expect(db.rows('orders')).toHaveLength(1);
  expect(db.rows('negotiations').filter((n) => n.status === 'ongoing')).toHaveLength(0);
});

it('a corrected address that leaves something missing takes the old order off the table', async () => {
  await toPayment();
  db.rows('merchants')[0]!.settings.upsellEnabled = false;
  convo().context.delivery.area = null; // what the website does with a mobile number that is not one
  await say('House 9 kar dein', { kind: 'shopping', delivery: { address: 'House 9' } });
  expect(db.rows('orders')).toHaveLength(0);
  expect(await say('COD')).not.toContain('confirm ✅');
  expect(db.rows('orders').filter((o) => o.status !== 'draft')).toHaveLength(0);
});

it('a status question about a parcel on its way also says when, in the merchant’s words', async () => {
  await placeCod();
  Object.assign(order(), { status: 'dispatched', eta_text: '2-3' });
  expect(await say('mera order kahan hai')).toContain('bhej diya gaya hai.\n\n2-3 din mein pohanch jaye ga.');
});

describe('5. a question after a quote never moves the price', () => {
  it.each(['cash on delivery hai?', 'COD available hai?'])('"%s" is answered, and the price is still Rs 800', async (q) => {
    await say('coffee mug kitne ka hai', askPrice());
    const out = await say(q, { kind: 'shopping', reply: 'Ji, Cash on Delivery available hai.' });
    expect(out).toContain('Cash on Delivery available hai');
    expect(out).not.toContain('720');
    expect(db.rows('negotiations').every((n) => n.last_bot_offer == null)).toBe(true);
    expect(await say('ok', buy)).toContain('Rs 800 final');
  });

  it('an address sent after the quote orders at the quoted price, and is read back before anything is placed', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    const out = await say('Ali, House 5 Street 2, DHA Phase 5 Lahore', address());
    expect(out).not.toContain('720');
    expect(out).toContain('Total: Rs 950');
    untouched();
  });

  it('a discount comes only when the buyer asks for one', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    expect(await say('kuch kam karein', { kind: 'shopping', shop: 'offer' })).toContain('Rs 720');
  });
});


const customer = () => db.rows('customers')[0]!;
const handedOver = () => convo().status === 'human_takeover';
const photo = () => say('', {}, 'image');

describe('6. once the screenshot has arrived, the bot stops asking for it', () => {
  it('a question after it is answered, with no second "screenshot bhej dein"', async () => {
    await placeBank();
    expect(await photo()).toContain('Screenshot mil gaya');
    const out = await say('kab tak confirm hoga?', { kind: 'order', reply: 'Verify hote hi aapko bata denge.' });
    expect(out).toBe('Verify hote hi aapko bata denge.');
  });

  it('"payment kar di hai" is told the screenshot is with the shop', async () => {
    await placeBank();
    await photo();
    const out = await say('payment kar di hai', { kind: 'order', orderRequest: 'paid' });
    expect(out).toContain('Screenshot mil chuka hai');
    expect(out).not.toContain('bhej dein');
  });
});

describe('7. "malik se confirm kar ke batata hoon" tells the merchant', () => {
  const unknown = { kind: 'shopping', productQuery: 'coffee mug', reply: 'Ye main malik se confirm kar ke batata hoon.', needsMerchant: true } as const;

  it('writes one notification with the question and marks the chat unread', async () => {
    const out = await say('ye mug dishwasher safe hai?', unknown);
    expect(out).toContain('malik se confirm');
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toMatchObject({ type: 'bot_needs_help', data: { conversationId: convo().id } });
    expect(notes()[0]!.body).toContain('ye mug dishwasher safe hai?');
    expect(convo().unread_count).toBe(1);
  });

  it('a second unknown question minutes later bumps the unread count, without a second alert', async () => {
    await say('ye mug dishwasher safe hai?', unknown);
    await say('aur microwave mein chalega?', unknown);
    expect(notes()).toHaveLength(1);
    expect(convo().unread_count).toBe(2);
  });

  it('the buyer is told so even when the model wrote no reply', async () => {
    expect(await say('warranty hai?', { kind: 'shopping', needsMerchant: true })).toContain('malik se confirm kar ke batata hoon');
    expect(notes()).toHaveLength(1);
  });
});

describe('8. after an order is placed, a cancel or a change reaches someone', () => {
  it('"order cancel kar do" asks first, and a yes cancels the confirmed order and gives the stock back', async () => {
    await placeCod();
    expect(stock()).toBe(2);
    const ask = await say('order cancel kar do', { kind: 'order', orderRequest: 'cancel' });
    expect(ask).toContain('Order SC-1001 cancel kar doon');
    expect(order().status).toBe('confirmed');
    expect(await say('haan')).toContain('cancel kar diya');
    expect(order().status).toBe('cancelled');
    expect(stock()).toBe(3);
    expect(notes().some((n) => n.title === 'Order cancelled by customer')).toBe(true);
  });

  it('a "nahi" to that question leaves the order as it is', async () => {
    await placeCod();
    await say('order cancel kar do', { kind: 'order', orderRequest: 'cancel' });
    expect(await say('nahi')).toContain('cancel nahi kiya');
    expect(order().status).toBe('confirmed');
  });

  it('an order already being prepared is not cancelled from the chat: the merchant gets it', async () => {
    await placeCod();
    await markPreparing(db.client, { merchantId: M }, order().id);
    await say('order cancel kar do', { kind: 'order', orderRequest: 'cancel' });
    expect(order().status).toBe('preparing');
    expect(handedOver()).toBe(true);
    expect(notes().at(-1)!.body).toContain('SC-1001');
  });

  it('"address change karna hai" goes to the merchant with the order number, never "kaunsa product chahiye?"', async () => {
    await placeCod();
    const out = await say('address change karna hai', { kind: 'order', orderRequest: 'change' });
    expect(out).not.toContain('kaunsa product');
    expect(handedOver()).toBe(true);
    expect(notes().at(-1)).toMatchObject({ type: 'takeover_request' });
    expect(notes().at(-1)!.body).toContain('SC-1001');
    expect(notes().at(-1)!.body).toContain('address change karna hai');
  });

  it('a new address sent after the order is the same request, and the placed order is not touched', async () => {
    await placeCod();
    await say('naya address: House 9, Model Town Lahore', { kind: 'order', delivery: { address: 'House 9', area: 'Model Town', city: 'Lahore' } });
    expect(handedOver()).toBe(true);
    expect(order().delivery_address).toBe('House 5, Street 2');
    expect(db.rows('orders')).toHaveLength(1);
  });
});

describe('9. "abhi tak nahi mila" is a problem for a person, not a status line', () => {
  it('hands the chat over and tells the merchant what the buyer said', async () => {
    await placeCod();
    await say('abhi tak nahi mila', { kind: 'order', needsHuman: true });
    expect(handedOver()).toBe(true);
    expect(notes().at(-1)!.body).toContain('abhi tak nahi mila');
  });
});

describe('10. a confirmed order that cannot be placed', () => {
  it.each(['next_order_number', 'reserve_stock'] as const)('with %s failing: the buyer gets an apology and a person, the merchant an alert', async (rpc) => {
    delete db.rpcs[rpc];
    await toPayment();
    const out = await tap('pay_cod', 'Cash on Delivery');
    expect(out).toContain('masla aa gaya');
    expect(out).not.toContain('kaunsa product');
    expect(out).not.toContain('SC-1001');
    untouched();
    expect(stock()).toBe(3);
    expect(handedOver()).toBe(true);
    expect(notes().at(-1)!.body).toContain('could not place it');
  });
});

describe('11. a PDF receipt is a payment proof', () => {
  it('is stored and filed like a screenshot', async () => {
    await placeBank();
    h.mediaType = 'application/pdf';
    expect(await say('', {}, 'document')).toContain('Screenshot mil gaya');
    expect(db.rows('payment_claims')).toHaveLength(1);
    expect(order().payment_status).toBe('claimed');
    expect(notes().some((n) => n.type === 'payment_claim')).toBe(true);
  });

  it('a file that is neither a picture nor a PDF is asked for again, and no claim is filed', async () => {
    await placeBank();
    h.mediaType = 'application/msword';
    expect(await say('', {}, 'document')).toContain('screenshot ya PDF receipt');
    expect(db.rows('payment_claims')).toHaveLength(0);
  });
});

describe('12. a checkout step does not wait for ever', () => {
  const twoDaysAgo = () => { convo().context.at = new Date(Date.now() - 2 * 86_400_000).toISOString(); };

  it('days after the address was asked for, a new question is answered and the old order is gone', async () => {
    addCap();
    await say('coffee mug kitne ka hai', askPrice());
    await say('theek hai', buy);
    expect(convo().current_state).toBe('collecting_delivery');
    twoDaysAgo();
    const out = await say('salam, cap bhi hai?', { kind: 'shopping', productQuery: 'cap', reply: 'Ji, Cap available hai.' });
    expect(out).toBe('Ji, Cap available hai.');
    expect(convo().current_state).not.toBe('collecting_delivery');
    expect(db.rows('negotiations').find((n) => n.product_id === 'mug')!.status).toBe('abandoned');
  });

  it('a read-back left for days is dropped with its draft: a late "haan" places nothing', async () => {
    await toPayment();
    twoDaysAgo();
    await say('haan', {});
    expect(db.rows('orders')).toHaveLength(0);
    expect(db.rows('payments')).toHaveLength(0);
  });

  it('the same day, the step is still there', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    await say('theek hai', buy);
    expect(await say('kitne din lagte hain?', { kind: 'shopping', reply: 'Ji, 2 se 3 din.' })).toContain('naam, address aur area');
    expect(convo().current_state).toBe('collecting_delivery');
  });

  it('a location pin is not read as an address: the model is told what it is, and the details are asked for', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    await say('theek hai', buy);
    const out = await say('', {}, 'location');
    expect(h.input!.text).toContain('location pin');
    expect(out).toContain('naam, address aur area');
  });
});

describe('13. "bas karo" while haggling is not an opt-out', () => {
  it('whatever the model reads, the buyer stays opted in; only the STOP words opt out', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    await say('kuch kam karein', offer());
    const out = await say('bas karo', { kind: 'other' });
    expect(customer().wa_opt_in_status).not.toBe('out');
    expect(out).toContain('Rs 720'); // the price on the table, restated
    await say('stop');
    expect(customer().wa_opt_in_status).toBe('out');
  });
});

describe('12b. the bot does not ask for the address twice in one message', () => {
  it('when the model\'s reply already asks for it, the bot\'s own line is left off', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    await say('theek hai', buy);
    const out = await say('', { kind: 'shopping', reply: 'Location pin mil gaya. Apna poora naam aur ghar ka address likh kar bhej dein.' }, 'location');
    expect(out).toBe('Location pin mil gaya. Apna poora naam aur ghar ka address likh kar bhej dein.');
    expect(convo().current_state).toBe('collecting_delivery');
  });
});

describe('14. a shop question before any product is answered', () => {
  it('"cash on delivery hai?" gets the answer, not "kaunsa product chahiye?"', async () => {
    const out = await say('cash on delivery hai?', { kind: 'shopping', reply: 'Ji, Cash on Delivery available hai.' });
    expect(out).toBe('Ji, Cash on Delivery available hai.');
    expect(db.rows('negotiations')).toHaveLength(0);
  });
});

describe('15. a question in the middle of haggling', () => {
  it('is answered with the price on the table restated, so the "ok" after it answers a line that names it', async () => {
    await say('coffee mug kitne ka hai', askPrice());
    expect(await say('kuch kam karein', offer())).toContain('Rs 720');
    const out = await say('delivery kitne din mein?', { kind: 'shopping', reply: 'Ji, 2 se 3 din mein.' });
    expect(out).toContain('2 se 3 din mein');
    expect(out).toContain('Rs 720');
    expect(db.rows('negotiations')[0]).toMatchObject({ status: 'ongoing', last_bot_offer: 72000, rounds: 1 }); // the question moved nothing
    expect(await say('ok')).toContain('Rs 720 final');
  });
});

describe('16. the dispatch notice turns the "Delivery estimate" box into a sentence', () => {
  it.each([
    ['3', '3 din mein pohanch jaye ga.'],
    ['2-3', '2-3 din mein pohanch jaye ga.'],
    ['2–3 din', 'Delivery: 2–3 din.'],
    ['kal tak.', 'Delivery: kal tak.'],
  ])('"%s" becomes "%s"', (typed, line) => expect(etaLine(typed)).toBe(line));

  it('the buyer never gets a bare "3."', async () => {
    await placeCod();
    await markPreparing(db.client, { merchantId: M }, order().id);
    await markDispatched(db.client, { merchantId: M }, order().id, { courier: 'TCS', trackingRef: '12345678', etaText: '3' });
    expect(h.sent.at(-1)!.body).toBe('Aap ka order SC-1001 bhej diya gaya hai. Courier: TCS (12345678). 3 din mein pohanch jaye ga.');
  });
});

describe('17. the buyer is never sent a reason the merchant did not write', () => {
  const rejected = async (reason: string) => {
    await placeBank();
    await photo();
    await rejectPayment(db.client, { merchantId: M }, order().id, reason);
    return h.sent.at(-1)!.body;
  };

  it('a rejection with no reason has none, in any language', async () => {
    expect(await rejected('')).toBe('Maazrat, payment verify nahi ho saka. Baraye meharbani sahi screenshot dobara bhej dein.');
    expect(db.rows('payments')[0]!.rejection_reason).toBeNull();
  });

  it("the merchant's own reason is passed on, labelled as the reason", async () => {
    expect(await rejected('amount kam hai')).toContain('(wajah: amount kam hai)');
  });

  it('after a rejection the screenshot is asked for again', async () => {
    await rejected('');
    expect(await say('payment kar di thi', { kind: 'order', orderRequest: 'paid' })).toContain('screenshot yahan bhej dein');
    expect(await photo()).toContain('Screenshot mil gaya');
  });
});

describe('18. an unreadable voice note is not blamed on the buyer', () => {
  it('asks for it in writing without saying the recording was unclear', async () => {
    const out = await say('', {}, 'audio');
    expect(out).toContain('likh kar bhej dein');
    expect(out).not.toContain('wazeh nahi');
    expect(h.reads).toBe(0);
  });
});

describe('19. "Screenshot mil gaya" is said only when the merchant can open it', () => {
  it.each(['mediaDown', 'uploadDown'] as const)('%s: the buyer is asked to send it again, and nothing is filed', async (failure) => {
    await placeBank();
    h[failure] = true;
    const out = await photo();
    expect(out).toContain('dobara bhej dein');
    expect(out).not.toContain('mil gaya');
    expect(db.rows('payment_claims')).toHaveLength(0);
    expect(order().payment_status).toBe('unpaid');
    expect(notes().some((n) => n.type === 'payment_claim')).toBe(false);
    h[failure] = false;
    expect(await photo()).toContain('Screenshot mil gaya');
    expect(db.rows('payment_claims')).toHaveLength(1);
  });

  it('with no payment record to file it under, a person takes the chat', async () => {
    await placeBank();
    db.rows('payments').length = 0;
    const out = await photo();
    expect(out).not.toContain('mil gaya');
    expect(handedOver()).toBe(true);
    expect(notes().at(-1)!.body).toContain('SC-1001');
  });
});
