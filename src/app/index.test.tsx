import {render, screen} from '@testing-library/react-native';

import Index from './index';

describe('<Index />', () => {
  it('renders the product name', async () => {
    await render(<Index />);

    expect(screen.getByText('Chatski')).toBeOnTheScreen();
  });
});
