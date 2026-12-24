import { readRememberedLocale } from './locale-cookie';

describe('readRememberedLocale', () => {
  it('finds the chosen language among other cookies', () => {
    expect(readRememberedLocale('a=1; glossa-locale=uk; b=2')).toBe('uk');
  });

  it('ignores a missing cookie and a language Glossa does not have', () => {
    expect(readRememberedLocale('')).toBeUndefined();
    expect(readRememberedLocale('glossa-locale=xx')).toBeUndefined();
    expect(readRememberedLocale('not-glossa-locale=es')).toBeUndefined();
  });
});
