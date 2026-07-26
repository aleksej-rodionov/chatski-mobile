import {cleanup} from '@testing-library/react-native';

process.env.EXPO_PUBLIC_API_URL ??= 'http://localhost';

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
});
