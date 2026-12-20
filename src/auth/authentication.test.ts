import {normalizeEmail, validateLogin, validatePassword} from './authentication';
import {validateEmail} from './registration';

describe('authentication validation', () => {
  it('normalizes email addresses', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
  });

  it('validates login fields', () => {
    expect(validateLogin({email: 'invalid', password: ''})).toEqual({
      email: 'Enter a valid email address.',
      password: 'Enter your password.',
    });
  });

  it('uses the backend email and password limits', () => {
    expect(validateEmail('user@example.com')).toBeUndefined();
    expect(validatePassword('secure-password')).toBeUndefined();
    expect(validatePassword('short')).toBe('Password must be 12–128 characters.');
  });
});
