import {z} from 'zod';

const accessTokenPayloadSchema = z.object({exp: z.number()});

function decodeBase64Url(value: string): string {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);

  return atob(base64 + padding);
}

/**
 * Reads the expiry of a JWT access token without verifying it; the server stays the authority.
 * Returns null when the token cannot be decoded.
 */
export function accessTokenExpiresAt(accessToken: string): number | null {
  const payload = accessToken.split('.')[1];

  if (payload === undefined) {
    return null;
  }

  try {
    return accessTokenPayloadSchema.parse(JSON.parse(decodeBase64Url(payload))).exp * 1000;
  } catch {
    return null;
  }
}

/** Treats undecodable tokens as expired so callers refresh instead of reusing them. */
export function accessTokenExpiresWithin(
  accessToken: string,
  durationMs: number,
  now: number,
): boolean {
  const expiresAt = accessTokenExpiresAt(accessToken);

  return expiresAt === null || expiresAt - now <= durationMs;
}
