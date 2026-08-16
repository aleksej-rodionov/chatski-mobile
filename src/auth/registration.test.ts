import {normalizeRegistrationInput, validateEmail, validateRegistration} from './registration';

describe('registration', () => {
  it('normalizes email and username without changing the password', () => {
    expect(
      normalizeRegistrationInput({
        email: '  User@Example.COM ',
        password: '  secure-password  ',
        username: ' Chatski_User ',
      }),
    ).toEqual({
      email: 'user@example.com',
      password: '  secure-password  ',
      username: 'chatski_user',
    });
  });

  it('accepts values matching backend constraints', () => {
    expect(
      validateRegistration({
        email: 'user@example.com',
        password: 'secure-password',
        username: 'chatski_user',
      }),
    ).toEqual({});
  });

  it('reports every invalid registration field', () => {
    expect(validateRegistration({email: 'invalid', password: 'short', username: 'No'})).toEqual({
      email: 'Enter a valid email address.',
      password: 'Password must be 12–128 characters.',
      username: 'Username must be 3–32 characters.',
    });
  });

  it.each(['user@', '@example.com', 'user@example', `${'a'.repeat(309)}@example.com`])(
    'rejects malformed email %s',
    email => {
      expect(validateEmail(email)).toBe('Enter a valid email address.');
    },
  );
});
