import type {SessionTokens} from './session-storage';

export function getSessionRouteGuards(session: SessionTokens | null) {
  return {
    canAccessApp: session !== null,
    canAccessAuth: session === null,
  };
}
