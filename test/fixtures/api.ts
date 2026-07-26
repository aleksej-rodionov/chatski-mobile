type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
};

export function createApiErrorFixture(
  overrides: Partial<ApiErrorBody['error']> = {},
): ApiErrorBody {
  return {
    error: {
      code: 'TEST_ERROR',
      message: 'Test error',
      requestId: 'request-test',
      ...overrides,
    },
  };
}
