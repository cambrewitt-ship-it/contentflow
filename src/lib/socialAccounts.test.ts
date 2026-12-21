import { describe, expect, it } from 'vitest';
import { accountFullName, accountNames, accountShortName, platformName } from './socialAccounts';

describe('social account names (Zernio sends displayName/username, not name)', () => {
  it('shows the page name with the @handle on handle platforms', () => {
    expect(accountFullName({ platform: 'instagram', displayName: 'Harbour Coffee', username: 'harbourcoffee' })).toBe(
      'Harbour Coffee (@harbourcoffee)'
    );
  });
  it('does not add an @ for Facebook pages', () => {
    expect(accountFullName({ platform: 'facebook', displayName: 'Harbour Coffee', username: 'harbour.coffee' })).toBe(
      'Harbour Coffee (harbour.coffee)'
    );
  });
  it('shows just the handle when the profile name is the username', () => {
    expect(accountShortName({ platform: 'instagram', displayName: 'HarbourCoffee', username: '@harbourcoffee' })).toBe(
      '@harbourcoffee'
    );
  });
  it('falls back to the placeholder name, then null', () => {
    expect(accountShortName({ platform: 'facebook', name: 'Connecting…' })).toBe('Connecting…');
    expect(accountFullName({ platform: 'facebook' })).toBeNull();
  });
  it('lists two accounts on one platform without repeats', () => {
    const accounts = [
      { platform: 'facebook', displayName: 'Harbour Coffee' },
      { platform: 'facebook', displayName: 'Harbour Kids' },
      { platform: 'facebook', displayName: 'Harbour Coffee' },
    ];
    expect(accountNames(accounts, 'short')).toBe('Harbour Coffee, Harbour Kids');
    expect(accountNames([])).toBeNull();
  });
  it('names platforms', () => {
    expect(platformName('twitter')).toBe('X (Twitter)');
    expect(platformName('bluesky')).toBe('Bluesky');
  });
});
