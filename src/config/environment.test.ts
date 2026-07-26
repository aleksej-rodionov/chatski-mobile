import assert from 'node:assert/strict';
import {before, describe, it} from 'node:test';

import type {createEnvironment as CreateEnvironment} from './environment.ts';

let createEnvironment: typeof CreateEnvironment;

before(async () => {
  process.env.EXPO_PUBLIC_API_URL = 'http://localhost';
  ({createEnvironment} = await import('./environment.ts'));
});

describe('createEnvironment', () => {
  it('creates a ws URL from an http URL', () => {
    assert.deepEqual(createEnvironment('http://192.168.1.100:3000'), {
      apiBaseUrl: 'http://192.168.1.100:3000',
      webSocketBaseUrl: 'ws://192.168.1.100:3000',
    });
  });

  it('creates a wss URL from an https URL and preserves its path', () => {
    assert.deepEqual(createEnvironment('https://api.example.com/v1/'), {
      apiBaseUrl: 'https://api.example.com/v1',
      webSocketBaseUrl: 'wss://api.example.com/v1',
    });
  });

  it('rejects a missing URL', () => {
    assert.throws(() => createEnvironment(undefined), /EXPO_PUBLIC_API_URL is required/);
  });

  it('rejects invalid and unsupported URLs', () => {
    assert.throws(() => createEnvironment('not a URL'), /EXPO_PUBLIC_API_URL must be a valid URL/);
    assert.throws(
      () => createEnvironment('ftp://example.com'),
      /EXPO_PUBLIC_API_URL must use http:\/\/ or https:\/\//,
    );
  });

  it('rejects a URL fragment', () => {
    assert.throws(
      () => createEnvironment('https://api.example.com/#dev'),
      /EXPO_PUBLIC_API_URL must not contain a URL fragment/,
    );
  });
});
