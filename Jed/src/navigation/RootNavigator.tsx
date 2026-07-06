import { createNativeStackNavigator } from '@react-navigation/native-stack';
import MainTabs from './MainTabs';
import Entry from './Entry';
import { userState$ } from '../store';
import type { RootStackParamList } from './types';
import { useValue } from '@legendapp/state/react';

const Stack = createNativeStackNavigator<RootStackParamList>();

/**
 * Root navigator — gates between Entry (onboarding) and Main (app).
 *
 * When `isOnboarded` is `false`, only the Entry screens (Welcome, Onboarding) are mounted.
 * Once `true`, the Entry screens are unmounted, and Main (MainTabs) is mounted instead.
 *
 * This flat structure is the best practice recommended by React Navigation. It ensures:
 * 1. Automatic, optimal native screen transitions between Entry and Main.
 * 2. Unmounting of Entry screens on success, preventing hardware back/swipe-back to onboarding.
 * 3. Minimal navigation nesting overhead, maximizing rendering performance.
 */
export const RootNavigator = function RootNavigator() {
  // Tracked read (observer wraps this component) — whole-component
  // structure genuinely depends on this (Entry vs Main is a different
  // Stack.Screen, not a prop change), the sanctioned use of `observer`
  // per the legend-state skill rather than `$`-bound props.
  const isOnboarded = useValue(userState$.user.isOnboarded);

  // Android status bar: the theme (windowLightStatusBar) gives dark icons during
  // splash, but on Fabric react-native-screens ALWAYS seizes status-bar ownership
  // at screen mount (statusBarHidden arrives non-null with its codegen default)
  // and then re-asserts style on every transition — falling back to LIGHT icons
  // if no screen declares one. So the style must be declared here; screens then
  // enforces dark on every transition instead of stomping it. Static on purpose:
  // splash and app are both light, nothing needs to switch at runtime.
  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        animation: 'fade',
      }}>
      {isOnboarded ? (
        <Stack.Screen name="Main" component={MainTabs} />
      ) : (
        <Stack.Screen name="Entry" component={Entry} />
      )}
    </Stack.Navigator>
  );
}
