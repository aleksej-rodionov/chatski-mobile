import {reportDiagnosticError} from './diagnostics';

describe('reportDiagnosticError', () => {
  it('normalizes Error instances for diagnostics sinks', () => {
    const error = new TypeError('boom');

    expect(reportDiagnosticError(error, 'recoverable', {flow: 'sign_in'})).toMatchObject({
      context: {flow: 'sign_in'},
      error: {message: 'boom', name: 'TypeError'},
      severity: 'recoverable',
    });
  });

  it('normalizes non-Error throws', () => {
    expect(reportDiagnosticError('boom', 'fatal')).toEqual({
      context: undefined,
      error: {message: 'boom', name: 'NonError'},
      severity: 'fatal',
    });
  });
});
