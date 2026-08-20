import {Stack} from 'expo-router/stack';

export default function AuthLayout() {
  return (
    <Stack screenOptions={{headerBackButtonDisplayMode: 'minimal'}}>
      <Stack.Screen name="sign-in" options={{title: 'Sign in'}} />
      <Stack.Screen name="sign-up" options={{title: 'Create account'}} />
      <Stack.Screen name="forgot-password" options={{title: 'Forgot password'}} />
      <Stack.Screen name="reset-password" options={{title: 'Reset password'}} />
      <Stack.Screen name="verification-sent" options={{title: 'Verify email'}} />
      <Stack.Screen name="verify-email" options={{title: 'Verify email'}} />
    </Stack>
  );
}
