type DiagnosticContext = Record<string, boolean | number | string | null | undefined>;

type DiagnosticEvent = {
  context?: DiagnosticContext;
  error: {
    name: string;
  };
  severity: 'fatal' | 'recoverable';
};

function normalizeError(error: unknown): DiagnosticEvent['error'] {
  if (error instanceof Error) {
    return {
      name: error.name,
    };
  }

  return {
    name: 'NonError',
  };
}

export function reportDiagnosticError(
  error: unknown,
  severity: DiagnosticEvent['severity'],
  context?: DiagnosticContext,
) {
  const event: DiagnosticEvent = {context, error: normalizeError(error), severity};

  if (process.env.NODE_ENV !== 'test') {
    console.error('[diagnostics]', event);
  }

  return event;
}
