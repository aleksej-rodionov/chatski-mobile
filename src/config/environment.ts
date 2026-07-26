import {z} from 'zod';

const httpUrlSchema = z
  .string({error: 'EXPO_PUBLIC_API_URL is required'})
  .trim()
  .min(1, 'EXPO_PUBLIC_API_URL is required')
  .url('EXPO_PUBLIC_API_URL must be a valid URL')
  .transform((value, context) => {
    const url = new URL(value);

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      context.addIssue({
        code: 'custom',
        message: 'EXPO_PUBLIC_API_URL must use http:// or https://',
      });

      return z.NEVER;
    }

    if (url.hash) {
      context.addIssue({
        code: 'custom',
        message: 'EXPO_PUBLIC_API_URL must not contain a URL fragment',
      });

      return z.NEVER;
    }

    if (url.search) {
      context.addIssue({
        code: 'custom',
        message: 'EXPO_PUBLIC_API_URL must not contain query parameters',
      });

      return z.NEVER;
    }

    return url.toString().replace(/\/$/, '');
  });

export type Environment = Readonly<{
  apiBaseUrl: string;
  webSocketBaseUrl: string;
}>;

export function createEnvironment(apiBaseUrl: string | undefined): Environment {
  const parsedApiBaseUrl = httpUrlSchema.parse(apiBaseUrl);
  const webSocketUrl = new URL(parsedApiBaseUrl);

  webSocketUrl.protocol = webSocketUrl.protocol === 'https:' ? 'wss:' : 'ws:';

  return Object.freeze({
    apiBaseUrl: parsedApiBaseUrl,
    webSocketBaseUrl: webSocketUrl.toString().replace(/\/$/, ''),
  });
}

export const environment = createEnvironment(process.env.EXPO_PUBLIC_API_URL);
