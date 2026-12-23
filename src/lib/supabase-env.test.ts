import { afterEach, describe, expect, it } from 'vitest';
import { supabaseAnonKey, supabaseUrl } from './supabase-env';

afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
});

describe('supabaseUrl', () => {
  it('rewrites the .supabase.com typo to .supabase.co', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abc123.supabase.com';
    expect(supabaseUrl()).toBe('https://abc123.supabase.co');
  });

  it('leaves a correct URL alone, trimming space and trailing slash', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = ' https://abc123.supabase.co/ ';
    expect(supabaseUrl()).toBe('https://abc123.supabase.co');
  });

  it('is undefined when unset', () => {
    expect(supabaseUrl()).toBeUndefined();
    expect(supabaseAnonKey()).toBeUndefined();
  });
});
