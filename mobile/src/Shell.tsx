import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewProps } from 'react-native-webview';
import type { ComponentType, Ref } from 'react';
import { createBridge, type WebViewHandle } from './bridge';
import { colors } from './theme';

/**
 * react-native-webview v14 declares `WebView<P = undefined>`, which collapses
 * its props to `never` when used in JSX. A thin cast keeps full prop typing.
 */
const Web = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle | null> }>;

const PRELUDE = `(function () {
  window.__honeyNativeQueue = window.__honeyNativeQueue || [];
  window.__honeyNative = function (payload) {
    try {
      if (window.__honeyNativeHandler) window.__honeyNativeHandler(payload);
      else window.__honeyNativeQueue.push(payload);
    } catch (error) {}
  };
  true;
})();`;

interface ShellProps {
  url: string;
  onChangeServer: () => void;
}

export function Shell({ url, onChangeServer }: ShellProps) {
  const webRef = useRef<WebViewHandle | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const bridge = useMemo(
    () =>
      createBridge({
        webRef,
        onChangeServer,
        onLog: (message) => console.log('[honey-bridge]', message),
      }),
    [onChangeServer],
  );

  useEffect(() => () => bridge.dispose(), [bridge]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') bridge.suspend();
    });
    return () => subscription.remove();
  }, [bridge]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) {
        webRef.current?.goBack();
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  const onShouldStartLoadWithRequest = useCallback(
    (request: { url: string; isTopFrame?: boolean }) => {
      if (request.isTopFrame === false) return true;
      if (/^(about:|data:|blob:|javascript:)/i.test(request.url)) return true;
      try {
        const target = new URL(request.url);
        const base = new URL(url);
        if (target.origin === base.origin) return true;
        void Linking.openURL(request.url).catch(() => undefined);
        return false;
      } catch {
        return true;
      }
    },
    [url],
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.frame}>
        <Web
          key={reloadKey}
          ref={webRef}
          source={{ uri: url }}
          originWhitelist={['*']}
          injectedJavaScriptBeforeContentLoaded={PRELUDE}
          onMessage={(event) => bridge.handleMessage(event.nativeEvent.data)}
          onLoadStart={() => setStatus((current) => (current === 'error' ? current : 'loading'))}
          onLoadEnd={() => setStatus((current) => (current === 'error' ? current : 'ready'))}
          onError={(event) => {
            setStatus('error');
            setError(event.nativeEvent.description || 'Could not load Honey.');
          }}
          onHttpError={(event) => {
            setStatus('error');
            setError(`Server returned ${event.nativeEvent.statusCode}.`);
          }}
          onNavigationStateChange={(state) => setCanGoBack(state.canGoBack)}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          applicationNameForUserAgent="HoneyShell/1.0"
          javaScriptEnabled
          domStorageEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          allowsBackForwardNavigationGestures
          setSupportMultipleWindows={false}
          overScrollMode="never"
          bounces={false}
          contentInsetAdjustmentBehavior="never"
          style={styles.web}
        />

        {status === 'loading' && (
          <View style={styles.overlay} pointerEvents="none">
            <View style={styles.spinner}>
              <ActivityIndicator color={colors.accent} size="large" />
            </View>
            <Text style={styles.overlayText}>Linking core…</Text>
          </View>
        )}

        {status === 'error' && (
          <View style={styles.overlay}>
            <Text style={styles.errorTitle}>Link failure</Text>
            <Text style={styles.errorText}>{error}</Text>
            <Text style={styles.errorUrl}>{url}</Text>
            <View style={styles.actions}>
              <Pressable
                style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}
                onPress={() => {
                  setStatus('loading');
                  setError(null);
                  setReloadKey((key) => key + 1);
                }}
              >
                <Text style={styles.buttonText}>Retry</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.ghost, pressed && { opacity: 0.8 }]}
                onPress={onChangeServer}
              >
                <Text style={styles.ghostText}>Change address</Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  frame: { flex: 1, backgroundColor: colors.bg },
  web: { flex: 1, backgroundColor: colors.bg },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    backgroundColor: 'rgba(3,7,12,0.92)',
  },
  spinner: { marginBottom: 16 },
  overlayText: {
    color: colors.muted,
    fontSize: 11,
    letterSpacing: 3,
    textTransform: 'uppercase',
  },
  errorTitle: {
    color: colors.danger,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 10,
  },
  errorText: { color: colors.text, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  errorUrl: { color: colors.mutedDim, fontSize: 12, marginTop: 8 },
  actions: { flexDirection: 'row', gap: 12, marginTop: 24 },
  button: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.accent,
  },
  buttonText: { color: '#1a1206', fontWeight: '800', letterSpacing: 1.5, fontSize: 12 },
  ghost: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
  },
  ghostText: { color: colors.muted, fontSize: 12, letterSpacing: 1.2 },
});
