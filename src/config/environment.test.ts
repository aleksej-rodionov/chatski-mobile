import {createEnvironment} from './environment';

describe('createEnvironment', () => {
  it('creates a ws realtime URL from an http URL', () => {
    expect(createEnvironment('http://192.168.1.100:3000')).toEqual({
      apiBaseUrl: 'http://192.168.1.100:3000',
      webSocketUrl: 'ws://192.168.1.100:3000/ws',
    });
  });

  it('creates a wss realtime URL from an https URL and preserves its path', () => {
    expect(createEnvironment('https://api.example.com/v1/')).toEqual({
      apiBaseUrl: 'https://api.example.com/v1',
      webSocketUrl: 'wss://api.example.com/v1/ws',
    });
  });

  it('rejects a missing URL', () => {
    expect(() => createEnvironment(undefined)).toThrow('EXPO_PUBLIC_API_URL is required');
  });

  it('rejects invalid and unsupported URLs', () => {
    expect(() => createEnvironment('not a URL')).toThrow('EXPO_PUBLIC_API_URL must be a valid URL');
    expect(() => createEnvironment('ftp://example.com')).toThrow(
      'EXPO_PUBLIC_API_URL must use http:// or https://',
    );
  });

  it('rejects a URL fragment', () => {
    expect(() => createEnvironment('https://api.example.com/#dev')).toThrow(
      'EXPO_PUBLIC_API_URL must not contain a URL fragment',
    );
  });

  it('rejects query parameters', () => {
    expect(() => createEnvironment('https://api.example.com/v1?tenant=acme')).toThrow(
      'EXPO_PUBLIC_API_URL must not contain query parameters',
    );
  });
});
