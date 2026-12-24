import { diffCatalogs, revertTextChanges } from './catalog-change';

describe('diffCatalogs', () => {
  it('lists only the texts that changed, were added or were removed', () => {
    expect(
      diffCatalogs(
        { nav: { home: 'Home', docs: 'Docs' }, bye: 'Bye' },
        { nav: { home: 'Start', docs: 'Docs', blog: 'Blog' } },
      ),
    ).toEqual([
      { path: ['nav', 'home'], before: 'Home', after: 'Start' },
      { path: ['bye'], before: 'Bye', after: null },
      { path: ['nav', 'blog'], before: null, after: 'Blog' },
    ]);
  });

  it('tells a key with a dot from a nested one, and an empty text from none', () => {
    expect(diffCatalogs({ 'a.b': '' }, { a: { b: '' } })).toEqual([
      { path: ['a.b'], before: '', after: null },
      { path: ['a', 'b'], before: null, after: '' },
    ]);
  });
});

describe('revertTextChanges', () => {
  it('keeps what was edited afterwards', () => {
    const changes = diffCatalogs({ a: '1', b: '1' }, { a: '2', c: '2' });

    expect(revertTextChanges({ a: '2', c: '2', later: 'x' }, changes)).toEqual({
      a: '1',
      b: '1',
      later: 'x',
    });
  });

  it('restores a text whose key had become a group, and back', () => {
    const text = { menu: 'Menu' };
    const group = { menu: { title: 'Menu' } };

    expect(revertTextChanges(group, diffCatalogs(text, group))).toEqual(text);
    expect(revertTextChanges(text, diffCatalogs(group, text))).toEqual(group);
  });
});
