import { describe, it, expect, beforeEach } from 'vitest';
import { FakeDb } from '../test-support/fake-db';
import { normalizeWebsite, saveWebsite, signupPrefill } from './signup-prefill';

describe('normalizeWebsite', () => {
  it('keeps a full link and adds https:// to one typed without it', () => {
    expect(normalizeWebsite('https://alistore.pk')).toBe('https://alistore.pk/');
    expect(normalizeWebsite('instagram.com/alistore')).toBe('https://instagram.com/alistore');
    expect(normalizeWebsite('  www.facebook.com/alistore  ')).toBe('https://www.facebook.com/alistore');
    expect(normalizeWebsite('HTTP://Example.com/Shop')).toBe('http://example.com/Shop');
  });

  it('empty means "no link" (null), which is allowed', () => {
    expect(normalizeWebsite('')).toBeNull();
    expect(normalizeWebsite('   ')).toBeNull();
    expect(normalizeWebsite(null)).toBeNull();
  });

  it('refuses what is not a link to a page (undefined), rather than guess', () => {
    for (const bad of ['@alistore', 'alistore', 'ali store.com', 'ftp://alistore.pk', 'javascript:alert(1)', 'http://localhost', 'https://user:secret@alistore.pk', `https://alistore.pk/${'a'.repeat(200)}`, 42, {}]) {
      expect(normalizeWebsite(bad), String(bad)).toBeUndefined();
    }
  });
});

describe('signupPrefill: what Meta\'s popup is opened with', () => {
  const shop = { business_name: 'Ali Store', email: 'ali@example.com', phone: '923001234567', timezone: 'Asia/Karachi', settings: { website: 'https://instagram.com/alistore' } };

  it('fills the business screen when name, email, link and country are all known', () => {
    expect(signupPrefill(shop)).toEqual({
      website: 'https://instagram.com/alistore',
      business: { name: 'Ali Store', email: 'ali@example.com', website: 'https://instagram.com/alistore', address: { country: 'PK' }, timezone: 'UTC+05:00' },
    });
  });

  it('sends nothing at all when one of the four Meta requires is missing: a half-filled screen is untested', () => {
    expect(signupPrefill({ ...shop, settings: {} })).toEqual({ website: null, business: null });
    expect(signupPrefill({ ...shop, email: null }).business).toBeNull();
    expect(signupPrefill({ ...shop, phone: null }).business).toBeNull();
    expect(signupPrefill({ ...shop, phone: '447700900123' }).business).toBeNull(); // not a Pakistani number: country unknown
    expect(signupPrefill({ ...shop, email: null }).website).toBe('https://instagram.com/alistore');
    expect(signupPrefill(null)).toEqual({ website: null, business: null });
  });

  it('a stored link that is not a link is ignored', () => {
    expect(signupPrefill({ ...shop, settings: { website: 'javascript:alert(1)' } })).toEqual({ website: null, business: null });
  });

  it('cuts the name at Meta\'s 75 characters and leaves an unknown time zone out', () => {
    const p = signupPrefill({ ...shop, business_name: 'A'.repeat(90), timezone: 'Mars/Olympus' });
    expect(p.business!.name).toHaveLength(75);
    expect(p.business).not.toHaveProperty('timezone');
  });
});

describe('saveWebsite', () => {
  let db: FakeDb;
  beforeEach(() => {
    db = new FakeDb();
    db.add('merchants', { id: 'M1', business_name: 'Ali Store', email: 'ali@example.com', phone: '923001234567', timezone: 'Asia/Karachi', settings: { codEnabled: true } });
  });
  const settings = () => db.rows('merchants')[0]!.settings;

  it('stores the tidied link beside the other settings and returns the pre-fill', async () => {
    const p = await saveWebsite(db.client, 'M1', 'facebook.com/alistore');
    expect(settings()).toEqual({ codEnabled: true, website: 'https://facebook.com/alistore' });
    expect(p?.business?.website).toBe('https://facebook.com/alistore');
  });

  it('an empty value clears it', async () => {
    await saveWebsite(db.client, 'M1', 'facebook.com/alistore');
    const p = await saveWebsite(db.client, 'M1', '  ');
    expect(settings()).toEqual({ codEnabled: true });
    expect(p).toEqual({ website: null, business: null });
  });

  it('a bad value changes nothing and answers null', async () => {
    expect(await saveWebsite(db.client, 'M1', '@alistore')).toBeNull();
    expect(settings()).toEqual({ codEnabled: true });
  });
});
