function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** Builds an unsigned JWT-shaped token; clients only decode it, the server verifies it. */
export function createAccessTokenFixture(expiresAtMs: number, subject = 'user-1'): string {
  return [
    base64Url({alg: 'HS256', typ: 'JWT'}),
    base64Url({exp: Math.floor(expiresAtMs / 1000), sub: subject}),
    'signature',
  ].join('.');
}
