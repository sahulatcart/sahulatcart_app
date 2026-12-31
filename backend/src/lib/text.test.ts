import { expect, it } from 'vitest';
import { cut, storable } from './text';
import { addressOf } from './too-many';

it('never cuts an emoji in half', () => {
  expect(cut('ab😊', 3)).toBe('ab');
  expect(cut('ab😊', 4)).toBe('ab😊');
  expect(cut('abc', 9)).toBe('abc');
});

it('takes out what Postgres refuses, and nothing else', () => {
  expect(storable('a\0b\ud83dc😊 اردو')).toBe('abc😊 اردو');
});

it.each([
  ['203.0.113.7', '203.0.113.7'], ['::ffff:203.0.113.7', '::ffff:203.0.113.7'],
  ['2001:db8:7:9:1:2:3:4', '2001:db8:7:9'], ['2001:0DB8:7:9::1', '2001:db8:7:9'], ['2001:db8::1', '2001:db8:0:0'], ['::1', '0:0:0:0'],
])('counts %s as %s', (ip, as) => expect(addressOf(ip)).toBe(as));
