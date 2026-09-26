import {cleanup} from '@testing-library/react-native';
import mockAsyncStorage from '@react-native-async-storage/async-storage/jest/async-storage-mock';

process.env.EXPO_PUBLIC_API_URL ??= 'http://localhost';

jest.mock('@react-native-async-storage/async-storage', () => mockAsyncStorage);

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
});
