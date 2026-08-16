import type {PropsWithChildren, ReactNode} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

type AuthScreenProps = PropsWithChildren<{
  description?: string;
  footer?: ReactNode;
  title: string;
}>;

export function AuthScreen({children, description, footer, title}: AuthScreenProps) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.card}>
        <View style={styles.heading}>
          <Text selectable style={styles.title}>
            {title}
          </Text>
          {description ? (
            <Text selectable style={styles.description}>
              {description}
            </Text>
          ) : null}
        </View>
        {children}
        {footer}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 24,
    maxWidth: 480,
    width: '100%',
  },
  content: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  description: {
    color: '#59636e',
    fontSize: 16,
    lineHeight: 23,
  },
  heading: {gap: 8},
  title: {
    color: '#11181c',
    fontSize: 32,
    fontWeight: '700',
  },
});
