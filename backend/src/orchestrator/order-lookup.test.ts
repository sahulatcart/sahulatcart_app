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
    ['0300 1234 567', null, P],
    ['0300.1234567', null, P],
    ['order no. 1042', '1042', null],
    ['1042 mera order number hai', '1042', null],
  ])('asked for them: %s', (text, number, phone) => { expect(orderDetails(text, true)).toMatchObject({ number, phone }); });

  it.each(['2500 mein de do', 'polo 2500 ka hai?', 'polo order karna hai 2500 mein de do', 'kitne ka hai 1500 wala', 'Rs 3000 discount', '0421234567', '0300123', '0300 123456', '2500 wala polo order karna hai', 'mujhe 150 polo ka order dena hai', 'salam'])('not an order number, even then: %s', (text) => {
    expect(orderDetails(text, true)).toMatchObject({ number: null, named: false, phone: null });
  });

  it.each([
    ['۰۳۰۰-۱۲۳۴۵۶۷', false], ['SC-1042 0300-1234567', false], ['ye raha: 0300-1234567', true], ['0300-1234567, kapra phata hua nikla hai', true], ['SC-1042 cancel kar do, number 0300-1234567', true],
  ])('says whether there is more to read: %s', (text, more) => { expect(orderDetails(text, true)).toMatchObject({ phone: P, more }); });

  it.each(['Ali, House #123 Street 2 Gulberg, Lahore, 0300-1234567', 'H#456 Model Town 0300-1234567', 'Flat # 101, 0300-1234567'])('an address is no order: %s', (text) => {
    expect(orderDetails(text, false)).toMatchObject({ number: null, named: false, phone: P });
  });

  it('a bare number counts only when it was asked for', () => {
    expect(orderDetails('1042', false).number).toBeNull();
    for (const text of ['SC-1042 kahan hai', 'order number 1042 kahan hai', '#1042']) expect(orderDetails(text, false)).toMatchObject({ number: '1042', named: true });
  });

  it('SC- and the older SK- are one series', () => {
    expect([isNumber('SC-1042', '1042'), isNumber('SK-1042', '1042'), isNumber('SC-10421', '1042'), isNumber(null, '1042')]).toEqual([true, true, false, false]);
  });
});
