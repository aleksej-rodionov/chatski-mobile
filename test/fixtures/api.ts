import type {ApiErrorDto} from '@/domain';

export function createApiErrorFixture(overrides: Partial<ApiErrorDto['error']> = {}): ApiErrorDto {
  return {
    error: {
      code: 'TEST_ERROR',
      message: 'Test error',
      requestId: 'request-test',
      ...overrides,
    },
  };
}
