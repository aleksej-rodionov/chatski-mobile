import {reportDiagnosticError} from './diagnostics';

describe('reportDiagnosticError', () => {
  it('redacts Error details before returning diagnostic events', () => {
    const error = new TypeError('token leaked in thrown message');
    error.stack = 'stack with secret-token';

    expect(reportDiagnosticError(error, 'recoverable', {flow: 'sign_in'})).toEqual({
      context: {flow: 'sign_in'},
      error: {name: 'TypeError'},
      severity: 'recoverable',
    });
  });

  it('normalizes non-Error throws', () => {
    expect(reportDiagnosticError('boom', 'fatal')).toEqual({
      context: undefined,
      error: {name: 'NonError'},
      severity: 'fatal',
    });
  });

  it('does not write raw exception details to non-test logs', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const consoleError = jest.spyOn(console, 'error').mockImplementation();
    const error = new Error('secret-token');
    error.stack = 'stack with secret-token';

    try {
      process.env.NODE_ENV = 'production';

      reportDiagnosticError(error, 'fatal');

      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret-token');
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });
});
