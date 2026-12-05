/**
 * Native ⇄ WebView bridge.
 *
 * The web app installs a shim (web/src/lib/native.ts) that replaces the Web
 * Speech API with this bridge. Everything below is transport + native calls:
 *
 *   web  → native : stt:start / stt:stop / tts:speak / tts:cancel / haptic
 *   native → web  : stt:started / stt:result / stt:end / stt:error /
 *                   tts:started / tts:done / tts:error / native:ready
 */
import { Platform } from 'react-native';
import type { RefObject } from 'react';
import * as Speech from 'expo-speech';
import * as Haptics from 'expo-haptics';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

type Payload = Record<string, any>;

/** The subset of the WebView handle the bridge needs. */
export interface WebViewHandle {
  injectJavaScript(script: string): void;
  goBack(): void;
  reload(): void;
  stopLoading(): void;
}

export interface BridgeOptions {
  webRef: RefObject<WebViewHandle | null>;
  onChangeServer?: () => void;
  onLog?: (message: string) => void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));

export function createBridge({ webRef, onChangeServer, onLog }: BridgeOptions) {
  const inject = (payload: Payload) => {
    const json = JSON.stringify(payload);
    webRef.current?.injectJavaScript(
      `window.__honeyNative && window.__honeyNative(${json}); true;`,
    );
  };

  let recognizing = false;

  /* ------------------------------------------------------- native → web */

  const subscriptions: { remove(): void }[] = [];

  try {
    subscriptions.push(
      ExpoSpeechRecognitionModule.addListener('result', (event: any) => {
        const transcript = event?.results?.[0]?.transcript ?? '';
        if (!transcript) return;
        if (event.isFinal) inject({ type: 'stt:result', final: transcript });
        else inject({ type: 'stt:result', interim: transcript });
      }),
      ExpoSpeechRecognitionModule.addListener('start', () => {
        recognizing = true;
        inject({ type: 'stt:started' });
      }),
      ExpoSpeechRecognitionModule.addListener('end', () => {
        recognizing = false;
        inject({ type: 'stt:end' });
      }),
      ExpoSpeechRecognitionModule.addListener('error', (event: any) => {
        recognizing = false;
        inject({
          type: 'stt:error',
          error: event?.error || 'unknown',
          message: event?.message || '',
        });
      }),
    );
  } catch (error) {
    onLog?.(`speech recognition module unavailable: ${String(error)}`);
  }

  /* ------------------------------------------------------- web → native */

  async function startRecognition(message: Payload) {
    try {
      let permission = await ExpoSpeechRecognitionModule.getPermissionsAsync();
      if (!permission.granted && permission.canAskAgain !== false) {
        permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      }
      if (!permission.granted) {
        inject({ type: 'stt:error', error: 'not-allowed', message: 'Microphone permission denied' });
        inject({ type: 'stt:end' });
        return;
      }
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
        inject({ type: 'stt:error', error: 'service-not-allowed', message: 'No speech service on this device' });
        inject({ type: 'stt:end' });
        return;
      }

      ExpoSpeechRecognitionModule.start({
        lang: typeof message.lang === 'string' ? message.lang : 'en-GB',
        interimResults: true,
        continuous: Boolean(message.continuous),
        requiresOnDeviceRecognition: false,
        addsPunctuation: true,
      });
    } catch (error) {
      inject({ type: 'stt:error', error: 'audio-capture', message: String(error) });
      inject({ type: 'stt:end' });
    }
  }

  function speak(message: Payload) {
    const id = String(message.id || '');
    const text = String(message.text || '');
    if (!text.trim()) {
      inject({ type: 'tts:done', id });
      return;
    }
    Speech.speak(text, {
      language: typeof message.lang === 'string' ? message.lang : 'en-GB',
      rate: clamp(Number(message.rate ?? 1), 0.4, 2),
      pitch: clamp(Number(message.pitch ?? 1), 0.5, 2),
      onStart: () => inject({ type: 'tts:started', id }),
      onDone: () => inject({ type: 'tts:done', id }),
      onStopped: () => inject({ type: 'tts:stopped', id }),
      onError: () => inject({ type: 'tts:error', id }),
    });
  }

  function haptic(pattern: unknown) {
    const strength = Array.isArray(pattern) ? pattern.length : Number(pattern) || 1;
    const style =
      strength > 40
        ? Haptics.ImpactFeedbackStyle.Heavy
        : strength > 15
          ? Haptics.ImpactFeedbackStyle.Medium
          : Haptics.ImpactFeedbackStyle.Light;
    Haptics.impactAsync(style).catch(() => undefined);
  }

  function handleMessage(raw: string) {
    let message: Payload;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || message.channel !== 'honey') return;

    switch (message.type) {
      case 'hello':
        inject({ type: 'native:ready', platform: Platform.OS });
        onLog?.('bridge handshake');
        break;
      case 'stt:start':
        void startRecognition(message);
        break;
      case 'stt:stop':
        if (recognizing) ExpoSpeechRecognitionModule.stop();
        break;
      case 'stt:abort':
        recognizing = false;
        ExpoSpeechRecognitionModule.abort();
        break;
      case 'tts:speak':
        speak(message);
        break;
      case 'tts:cancel':
        void Speech.stop();
        break;
      case 'tts:pause':
        try {
          Speech.pause();
        } catch {
          /* Android has no pause */
        }
        break;
      case 'tts:resume':
        try {
          Speech.resume();
        } catch {
          /* Android has no resume */
        }
        break;
      case 'haptic':
        haptic(message.pattern);
        break;
      case 'shell:changeServer':
        onChangeServer?.();
        break;
      default:
        break;
    }
  }

  function suspend() {
    // Called when the app backgrounds — release the mic and the speaker.
    try {
      recognizing = false;
      ExpoSpeechRecognitionModule.abort();
    } catch {
      /* not running */
    }
    void Speech.stop().catch(() => undefined);
  }

  function dispose() {
    subscriptions.forEach((subscription) => subscription.remove());
    try {
      ExpoSpeechRecognitionModule.abort();
    } catch {
      /* noop */
    }
    void Speech.stop().catch(() => undefined);
  }

  return { handleMessage, suspend, dispose };
}
