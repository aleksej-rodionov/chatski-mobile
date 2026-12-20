import {createAccessTokenFixture} from '../../test/fixtures/jwt';
import {accessTokenExpiresAt, accessTokenExpiresWithin} from './access-token';

const now = Date.parse('2026-11-11T12:00:00.000Z');

describe('accessTokenExpiresAt', () => {
  it('reads the exp claim in milliseconds', () => {
    expect(accessTokenExpiresAt(createAccessTokenFixture(now + 60_000))).toBe(now + 60_000);
  });

  it('decodes base64url payloads with stripped padding', () => {
    const payload = Buffer.from(JSON.stringify({exp: 1, sub: '???a'})).toString('base64url');

    expect(payload).toMatch(/[-_]/);
    expect(payload.length % 4).not.toBe(0);
    expect(accessTokenExpiresAt(`header.${payload}.signature`)).toBe(1000);
  });

  it.each(['', 'not-a-jwt', 'header.%%%.signature', `header.${btoa('{"sub":"user"}')}.sig`])(
    'returns null for an undecodable token %p',
    token => {
      expect(accessTokenExpiresAt(token)).toBeNull();
    },
  );
});

describe('accessTokenExpiresWithin', () => {
  it('keeps a token that stays valid beyond the requested duration', () => {
    expect(accessTokenExpiresWithin(createAccessTokenFixture(now + 60_000), 30_000, now)).toBe(
      false,
    );
  });

  it('flags tokens that expire soon, are expired or cannot be decoded', () => {
    expect(accessTokenExpiresWithin(createAccessTokenFixture(now + 30_000), 30_000, now)).toBe(
      true,
    );
    expect(accessTokenExpiresWithin(createAccessTokenFixture(now - 1000), 30_000, now)).toBe(true);
    expect(accessTokenExpiresWithin('not-a-jwt', 30_000, now)).toBe(true);
  });
});
