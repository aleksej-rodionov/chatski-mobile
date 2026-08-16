import {Link} from 'expo-router';
import {StyleSheet, Text, View} from 'react-native';

export default function SignIn() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sign in</Text>
      <Link href="./sign-up" style={styles.link}>
        Create account
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  link: {color: '#0969c3', fontSize: 16},
  title: {
    fontSize: 32,
    fontWeight: '600',
  },
});
