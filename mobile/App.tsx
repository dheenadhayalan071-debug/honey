import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Shell } from './src/Shell';
import { SetupScreen } from './src/SetupScreen';
import { colors } from './src/theme';

const SERVER_KEY = 'honey:server:v1';

export default function App() {
  const [server, setServer] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(SERVER_KEY)
      .then((value) => {
        if (value) setServer(value);
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  const connect = useCallback((url: string) => {
    setServer(url);
    void AsyncStorage.setItem(SERVER_KEY, url).catch(() => undefined);
  }, []);

  const changeServer = useCallback(() => {
    setServer(null);
    void AsyncStorage.removeItem(SERVER_KEY).catch(() => undefined);
  }, []);

  if (!loaded) return <View style={styles.boot} />;

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {server ? (
        <Shell url={server} onChangeServer={changeServer} />
      ) : (
        <SetupScreen onConnected={connect} />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, backgroundColor: colors.bg },
});
