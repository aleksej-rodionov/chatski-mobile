import type {LoginInput} from './auth-api';
import {validateEmail} from './registration';

export type LoginErrors = Partial<Record<keyof LoginInput, string>>;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateLogin(input: LoginInput): LoginErrors {
  const errors: LoginErrors = {};
  const emailError = validateEmail(input.email);

  if (emailError) errors.email = emailError;
  if (!input.password) errors.password = 'Enter your password.';

  return errors;
}

export function validatePassword(password: string): string | undefined {
  if (password.length < 12 || password.length > 128) {
    return 'Password must be 12–128 characters.';
  }

  return undefined;
}
