import { preferredLocale, readRememberedLocale } from './locale-cookie';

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

describe('preferredLocale', () => {
  it('takes the first language we have, by weight and ignoring the region', () => {
    expect(preferredLocale('es-ES,es;q=0.9,en;q=0.8')).toBe('es');
    expect(preferredLocale('fr-FR,fr;q=0.9,uk;q=0.8,en;q=0.7')).toBe('uk');
    expect(preferredLocale('en;q=0.5, uk-UA;q=0.9')).toBe('uk');
  });

  it('is undefined when none is ours, refused or missing', () => {
    expect(preferredLocale('')).toBeUndefined();
    expect(preferredLocale('fr,*;q=0.5')).toBeUndefined();
    expect(preferredLocale('es;q=0, fr')).toBeUndefined();
  });
});
