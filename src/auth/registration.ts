import type {RegistrationInput} from './auth-api';

export type RegistrationErrors = Partial<Record<keyof RegistrationInput, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-z0-9_]+$/;

export function validateEmail(email: string): string | undefined {
  return EMAIL_PATTERN.test(email) && email.length <= 320
    ? undefined
    : 'Enter a valid email address.';
}

export function normalizeRegistrationInput(input: RegistrationInput): RegistrationInput {
  return {
    email: input.email.trim().toLowerCase(),
    password: input.password,
    username: input.username.trim().toLowerCase(),
  };
}

export function validateRegistration(input: RegistrationInput): RegistrationErrors {
  const errors: RegistrationErrors = {};

  const emailError = validateEmail(input.email);
  if (emailError) {
    errors.email = emailError;
  }
  if (input.username.length < 3 || input.username.length > 32) {
    errors.username = 'Username must be 3–32 characters.';
  } else if (!USERNAME_PATTERN.test(input.username)) {
    errors.username = 'Use lowercase letters, numbers, and underscores only.';
  }
  if (input.password.length < 12 || input.password.length > 128) {
    errors.password = 'Password must be 12–128 characters.';
  }

  return errors;
}
