import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from './theme';

export function normalizeUrl(input: string): string {
  let value = input.trim();
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  return value.replace(/\/+$/, '');
}

export function SetupScreen({ onConnected }: { onConnected: (url: string) => void }) {
  const [value, setValue] = useState(process.env.EXPO_PUBLIC_HONEY_URL || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async (skipTest = false) => {
    const url = normalizeUrl(value);
    if (!url) {
      setError('Enter the address of your Honey Core server.');
      return;
    }
    if (skipTest) {
      onConnected(url);
      return;
    }

    setBusy(true);
    setError(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch(`${url}/api/health`, { signal: controller.signal });
      if (!response.ok) throw new Error(`server replied ${response.status}`);
      const data = await response.json();
      if (data?.name && data.name !== 'Honey') throw new Error('that server is not Honey');
      onConnected(url);
    } catch (caught: any) {
      setError(
        `Couldn't reach Honey at ${url}. ${caught?.message === 'Aborted' ? 'Timed out.' : caught?.message || ''}`,
      );
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.reactor}>
            <View style={styles.ringOuter} />
            <View style={styles.ringMid} />
            <View style={styles.core} />
          </View>

          <Text style={styles.title}>H O N E Y</Text>
          <Text style={styles.tagline}>OpenJarvis handset link</Text>

          <View style={styles.card}>
            <Text style={styles.label}>Honey Core address</Text>
            <TextInput
              value={value}
              onChangeText={setValue}
              placeholder="https://honey.yourdomain.com"
              placeholderTextColor={colors.mutedDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              inputMode="url"
              style={styles.input}
              returnKeyType="go"
              onSubmitEditing={() => void connect()}
            />
            <Text style={styles.hint}>
              Your deployed Honey app, or a LAN address like http://192.168.1.20:3000.
            </Text>

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <Pressable
              style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
              onPress={() => void connect()}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator color="#1a1206" />
              ) : (
                <Text style={styles.buttonText}>Link core</Text>
              )}
            </Pressable>

            <Pressable onPress={() => void connect(true)} style={styles.skip}>
              <Text style={styles.skipText}>Save without testing</Text>
            </Pressable>
          </View>

          <Text style={styles.footer}>
            Deploy Honey Core with `vercel --prod` or the Docker stack in deploy/. Then paste the URL
            above. You can change it later in Honey → Settings → Native shell.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  body: { paddingHorizontal: 24, paddingTop: 24, paddingBottom: 40, alignItems: 'center' },
  reactor: { width: 120, height: 120, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  ringOuter: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 1,
    borderColor: 'rgba(63,230,255,0.35)',
    borderStyle: 'dashed',
  },
  ringMid: {
    position: 'absolute',
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 3,
    borderColor: 'rgba(240,166,58,0.45)',
  },
  core: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accentBright,
    shadowColor: colors.accent,
    shadowOpacity: 0.9,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 12,
  },
  title: {
    marginTop: 22,
    fontSize: 24,
    letterSpacing: 10,
    color: '#f5f2ea',
    fontWeight: '700',
  },
  tagline: {
    marginTop: 6,
    fontSize: 10,
    letterSpacing: 3,
    textTransform: 'uppercase',
    color: colors.mutedDim,
  },
  card: {
    width: '100%',
    marginTop: 34,
    padding: 18,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: 'rgba(19,19,21,0.85)',
  },
  label: {
    fontSize: 10,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.muted,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: 'rgba(19,19,21,0.9)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: colors.text,
    fontSize: 16,
  },
  hint: { marginTop: 8, fontSize: 12, lineHeight: 17, color: colors.mutedDim },
  error: { marginTop: 12, fontSize: 12.5, lineHeight: 18, color: '#ffd9c7' },
  button: {
    marginTop: 16,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    backgroundColor: colors.accent,
    shadowColor: colors.accent,
    shadowOpacity: 0.5,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 0 },
  },
  buttonPressed: { opacity: 0.82 },
  buttonText: { color: '#1a1206', fontWeight: '800', letterSpacing: 2, fontSize: 13 },
  skip: { marginTop: 12, alignItems: 'center' },
  skipText: { color: colors.mutedDim, fontSize: 12, letterSpacing: 1 },
  footer: {
    marginTop: 26,
    fontSize: 11.5,
    lineHeight: 18,
    textAlign: 'center',
    color: colors.mutedDim,
    maxWidth: 320,
  },
});
