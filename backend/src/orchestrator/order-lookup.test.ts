// Reading an order number and a mobile number the way people type them. The rules of the lookup itself are
// tested through whole chats in web-chat/web-chat.test.ts.
import { describe, expect, it } from 'vitest';
import { isNumber, orderDetails } from './order-lookup';

const P = '923001234567';

describe('orderDetails', () => {
  it.each([
    ['SC-1042 0300-1234567', '1042', P],
    ['sc 1042, +92 300 1234567', '1042', P],
    ['mera order sk1042 hai aur number 923001234567', '1042', P],
    ['0300 123 4567', null, P],
    ['3001234567', null, P],
    ['1042', '1042', null],
    ['#1042', '1042', null],
    ['1042 hai ji', '1042', null],
    ['main ne kal kiya tha, order number 1042', '1042', null],
    ['1042 0300-1234567', '1042', P],
  ])('asked for them: %s', (text, number, phone) => { expect(orderDetails(text, true)).toEqual({ number, phone }); });

  it.each(['2500 mein de do', 'polo 2500 ka hai?', 'polo order karna hai 2500 mein de do', 'kitne ka hai 1500 wala', 'Rs 3000 discount', '0421234567', '0300123', 'salam'])('not an order number, even then: %s', (text) => {
    expect(orderDetails(text, true)).toEqual({ number: null, phone: null });
  });

  it('a bare number counts only when it was asked for', () => {
    expect(orderDetails('1042', false).number).toBeNull();
    expect(orderDetails('SC-1042 kahan hai', false).number).toBe('1042');
  });

  it('SC- and the older SK- are one series', () => {
    expect([isNumber('SC-1042', '1042'), isNumber('SK-1042', '1042'), isNumber('SC-10421', '1042'), isNumber(null, '1042')]).toEqual([true, true, false, false]);
  });
});
