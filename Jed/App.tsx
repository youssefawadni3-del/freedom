/**
 * Jed — Root application component.
 *
 * @format
 */


import {StatusBar, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { useWhen } from '@legendapp/state/react';
import BootSplash from 'react-native-bootsplash';
import { RootNavigator } from './src/navigation';
import { appBoot$ } from './src/store';
// Custom Light Theme setting global screen background to white
const LightAppTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: '#ffffff',
  },
};
function App() {
  // V2_ROADMAP.md v3.8 (bugfix — Youssef: "mascot blinks at screen center
  // then slides from left" on first launch). Root cause: this used to
  // hide the splash straight from NavigationContainer's `onReady` —
  // unconditionally, with no relationship to appBoot$.framesSteady (the
  // mascot driver's OWN pre-play frame-health gate, V2_ROADMAP.md
  // workstream O). Navigation typically becomes "ready" well before the
  // mascot's gate finishes its warm-draw sequence (O revision 3/4 —
  // rig visible at the landing spot/screen CENTER, half-opacity, under
  // the still-opaque splash — see driver.ts's warmFrameIndex steps), so
  // `playing.value` could flip true PARTWAY through that sequence: the
  // frame callback would abandon the warm-draw mid-step (stuck at
  // "center, half-opacity") and jump straight into real playback on the
  // very next tick — but the display had already PRESENTED that
  // abandoned warm-draw frame first, for real, no longer hidden by a
  // splash that had already gone. That's the "blink at center" — then
  // real playback's own resetPose+renderRideIn immediately recomputes
  // the correct offscreen-left start, which is the "then slides from
  // left" tail. Fixed by waiting on appBoot$.framesSteady directly
  // instead of onReady — restores the ORIGINAL pre-v3.4 design this
  // accidentally dropped when the app moved to real navigation.
  useWhen(appBoot$.framesSteady, () => {
    BootSplash.hide({ fade: true }).then(() => {
      appBoot$.splashHidden.set(true);
    });
  });

  return (
    // Root hosts required by libraries: RNGH (GestureDetector/Pressable anywhere in the
    // tree) and keyboard-controller (KeyboardAvoidingView in onboarding steps).
    <GestureHandlerRootView style={styles.flex}>
      <StatusBar barStyle={"dark-content"} translucent backgroundColor="transparent" />
      <KeyboardProvider>
        {/* initialMetrics (V2_ROADMAP.md v3.1): without this, insets can
            still be an unmeasured default on the very first render(s) —
            Scene.tsx computes its live <Canvas> height directly from
            useSafeAreaInsets() every render, so a late correction forces
            Skia to reallocate its surface, a guaranteed hitch. Seeds the
            provider synchronously so the canvas never needs to resize
            post-mount. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <NavigationContainer theme={LightAppTheme}>
            <RootNavigator />
          </NavigationContainer>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});

export default App;
