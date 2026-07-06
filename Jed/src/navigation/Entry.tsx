import { View, StyleSheet, Platform } from "react-native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { EntryStackParamList } from "./types";
import WelcomeScreen from "../screens/entry/WelcomeScreen";
import RolesScreen from "../screens/entry/RolesScreen";
import OnboardingScreen from "../screens/entry/OnboardingScreen";
import { OnboardingButton } from "../components/OnboardingButton";
import { Show, useObservable } from "@legendapp/state/react";
import { OnboardingContext, createOnboardingState, type OnboardingState } from "../store";
import { MascotScene } from "../mascot/Scene";


const Stack = createNativeStackNavigator<EntryStackParamList>();

// Placeholder until the real screen lands — hoisted so the navigator sees a stable
// component type (an inline arrow would remount the subtree on every Entry render).
function OnboardUserPlaceholder() {
  return <></>;
}

/**
 * Entry flow. The Sprite is rendered as a sibling overlay ABOVE the stack navigator (not
 * inside any single screen) so it persists across Welcome → Onboarding → OnboardUser,
 * staying docked at the top-left while the screens change beneath it. Screens read
 * `useSpriteDockRect` to reserve space around it.
 */
export default function Entry (){
    // Owns the Entry flow's state (see store/onboarding.ts's header
    // comment for the full reasoning) — created once here via
    // useObservable, NOT a module-level global, since it's scoped to
    // this flow's lifetime only. Direct JSX children below (MascotScene,
    // OnboardingButton) get it as a plain prop; the navigator-rendered
    // screens (Welcome/Roles/Onboarding, which React Navigation
    // instantiates, not Entry's own JSX) reach the SAME reference via
    // OnboardingContext/useOnboarding$() instead.
    const onboarding$ = useObservable<OnboardingState>(() => createOnboardingState());
    return(
    <OnboardingContext.Provider value={onboarding$}>
    <View style={styles.container}>
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        // On iOS 'ios_from_right' resolves to the real UIKit push, which greys out
        // the outgoing screen (parallax dimming view). 'simple_push' is the same
        // slide + parallax on the native UIKit spring, minus the dim. Android's
        // ios_from_right has no dim, so it stays.
        animation: Platform.OS === "ios" ? "simple_push" : "ios_from_right",
        // simple_push draws a subtle black overlay (10% alpha) unless disabled —
        // off for a fully clean slide.
        fullScreenGestureShadowEnabled: false,
        // Declared on the nested stack too (not just RootNavigator): on Fabric,
        // screens asserts bar style at THIS stack's screen mounts — if the style
        // only lives on the root screen, the assertion can race that prop and
        // fall back to light icons. See RootNavigator for the full story.
        ...Platform.select({
          android: { statusBarStyle: "dark" } as const,
        }),
      }}>
        <Stack.Screen
          name="Welcome"
          component={WelcomeScreen}
        />
        <Stack.Screen
          name="Roles"
          component={RolesScreen}
        />
        <Stack.Screen
          name="Onboarding"
          component={OnboardingScreen}
        />
        <Stack.Screen
          name="OnboardUser"
          component={OnboardUserPlaceholder}
        />
    </Stack.Navigator>
    <MascotScene onboarding$={onboarding$} />
    {/* Mount latch: set by the sprite when the first line finishes typing; cleared by
        the button itself after its spring-down exit lands. Entry never re-renders —
        Show subscribes internally. */}
    <Show if={onboarding$.mounted}>
      <OnboardingButton onboarding$={onboarding$} />
    </Show>
    </View>
    </OnboardingContext.Provider>
    )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});