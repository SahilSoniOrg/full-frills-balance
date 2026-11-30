import { colorizeBreakdownItems } from '../reportBreakdownColors';

type Item = { name: string; color?: string };

const PALETTE = ['#111111', '#222222', '#333333'] as const;

describe('colorizeBreakdownItems', () => {
  it('takes palette colours in series order', () => {
    const items: Item[] = [{ name: 'Food' }, { name: 'Rent' }, { name: 'Fuel' }];
    expect(colorizeBreakdownItems(items, PALETTE).map(item => item.color)).toEqual([
      '#111111',
      '#222222',
      '#333333',
    ]);
  });

  it('cycles the palette when there are more items than colours', () => {
    const items: Item[] = [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }];
    expect(colorizeBreakdownItems(items, PALETTE).map(item => item.color)).toEqual([
      '#111111',
      '#222222',
      '#333333',
      '#111111',
    ]);
  });

  it('keeps an explicit item colour such as a custom account accent', () => {
    const items: Item[] = [{ name: 'Savings', color: '#00AA88' }, { name: 'Food' }];
    // The palette index is the item's position, so an explicit colour doesn't shift the rest.
    expect(colorizeBreakdownItems(items, PALETTE).map(item => item.color)).toEqual([
      '#00AA88',
      '#222222',
    ]);
  });
});
