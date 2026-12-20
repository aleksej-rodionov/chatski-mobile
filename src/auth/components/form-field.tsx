import type {ComponentProps} from 'react';
import {StyleSheet, Text, TextInput, View} from 'react-native';

type FormFieldProps = ComponentProps<typeof TextInput> & {
  error?: string;
  label: string;
};

export function FormField({error, label, ...inputProps}: FormFieldProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...inputProps}
        accessibilityLabel={label}
        accessibilityHint={error}
        style={[styles.input, error ? styles.inputError : null]}
      />
      {error ? (
        <Text selectable accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {gap: 7},
  error: {color: '#c5221f', fontSize: 13},
  input: {
    backgroundColor: '#f3f5f7',
    borderColor: '#d7dde2',
    borderCurve: 'continuous',
    borderRadius: 12,
    borderWidth: 1,
    color: '#11181c',
    fontSize: 16,
    minHeight: 50,
    paddingHorizontal: 14,
  },
  inputError: {borderColor: '#c5221f'},
  label: {color: '#11181c', fontSize: 14, fontWeight: '600'},
});
