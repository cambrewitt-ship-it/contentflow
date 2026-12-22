import { describe, expect, it } from 'vitest';
import { extractHandles, extractHashtags, facebookCaption, type CaptionAccount } from './captionLibrary';

const account = (a: Partial<CaptionAccount>) => ({ id: 'x', name: '', ...a }) as CaptionAccount;

describe('facebookCaption (Facebook can’t tag through the API, so @handles become names)', () => {
  const accounts = [
    account({ name: 'Harbour Coffee', instagram: 'harbourcoffee', facebook: 'Harbour Coffee Roasters' }),
    account({ name: 'Harbour Coffee Kids', instagram: 'harbourcoffee.kids' }),
  ];

  it('swaps saved handles for the Facebook name, or the display name', () => {
    expect(facebookCaption('Thanks @harbourcoffee and @harbourcoffee.kids!', accounts)).toBe(
      'Thanks Harbour Coffee Roasters and Harbour Coffee Kids!'
    );
  });
  it('matches case-insensitively and handles a full stop after the handle', () => {
    expect(facebookCaption('Shout out @HarbourCoffee.', accounts)).toBe('Shout out Harbour Coffee Roasters.');
  });
  it('leaves unknown handles and email addresses alone', () => {
    const caption = 'Ask @someoneelse or email hello@harbourcoffee.com';
    expect(facebookCaption(caption, accounts)).toBe(caption);
  });
});

describe('extractHandles / extractHashtags', () => {
  it('finds handles but not email addresses', () => {
    expect(extractHandles('Hi @Joe.Bloggs, mail me at a@b.com @sam.')).toEqual(['joe.bloggs', 'sam']);
  });
  it('finds hashtags but not numbers', () => {
    expect(extractHashtags('Day #1 of #CoffeeWeek #café')).toEqual(['CoffeeWeek', 'café']);
  });
});
