import {type ErrorBoundaryProps} from 'expo-router';
import {useEffect} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {reportDiagnosticError} from './diagnostics';

export function AppScreenErrorBoundary({error, retry}: ErrorBoundaryProps) {
  useEffect(() => {
    reportDiagnosticError(error, 'fatal', {boundary: 'screen'});
  }, [error]);

  return (
    <View style={styles.container}>
      <Text
        selectable
        accessibilityLabel="Something went wrong. The app hit an unexpected problem."
        accessibilityRole="alert"
        style={styles.title}
      >
        Something went wrong
      </Text>
      <Text selectable style={styles.message}>
        The app hit an unexpected problem. Try again, or reopen Chatski if it keeps happening.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Reloads this screen"
        onPress={() => void retry()}
        style={({pressed}) => [styles.retryButton, pressed && styles.pressed]}
      >
        <Text style={styles.retryText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    gap: 12,
    justifyContent: 'center',
    padding: 24,
  },
  message: {
    color: '#59636e',
    fontSize: 16,
    lineHeight: 23,
  },
  pressed: {opacity: 0.7},
  retryButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#1677ff',
    borderCurve: 'continuous',
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 18,
  },
  retryText: {color: '#ffffff', fontWeight: '700'},
  title: {
    color: '#11181c',
    fontSize: 24,
    fontWeight: '700',
  },
});
