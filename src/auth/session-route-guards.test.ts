import type {SessionTokens} from './session-storage';
import {getSessionRouteGuards} from './session-route-guards';

const tokens: SessionTokens = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
};

describe('getSessionRouteGuards', () => {
  it('only exposes app routes to an authenticated session', () => {
    expect(getSessionRouteGuards(tokens)).toEqual({
      canAccessApp: true,
      canAccessAuth: false,
    });
  });

  it('only exposes auth routes without a session', () => {
    expect(getSessionRouteGuards(null)).toEqual({
      canAccessApp: false,
      canAccessAuth: true,
    });
  });
});
