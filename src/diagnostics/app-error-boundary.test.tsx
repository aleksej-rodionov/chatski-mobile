import {render, waitFor} from '@testing-library/react-native';

import {AppScreenErrorBoundary} from './app-error-boundary';
import {reportDiagnosticError} from './diagnostics';

jest.mock('./diagnostics', () => ({
  reportDiagnosticError: jest.fn(),
}));

describe('<AppScreenErrorBoundary />', () => {
  it('shows a safe recovery state and reports the screen crash', async () => {
    const error = new Error('token leaked in thrown message');
    const retry = jest.fn().mockResolvedValue(undefined);

    const view = await render(<AppScreenErrorBoundary error={error} retry={retry} />);

    expect(view.getByRole('alert')).toBeOnTheScreen();
    expect(view.getByRole('button', {name: 'Try again'})).toBeOnTheScreen();
    expect(view.queryByText(error.message)).not.toBeOnTheScreen();
    await waitFor(() =>
      expect(reportDiagnosticError).toHaveBeenCalledWith(error, 'fatal', {boundary: 'screen'}),
    );
  });
});
