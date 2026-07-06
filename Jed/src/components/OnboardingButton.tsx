// The Entry flow's persistent CTA — mounted as a sibling ABOVE Entry's own
// Stack.Navigator (see navigation/Entry.tsx), so it stays docked at the
// screen bottom across Welcome -> Roles -> Onboarding -> OnboardUser
// instead of remounting per screen.
//
// Two separate observable gates drive it (see store/onboarding.ts):
//   - `mounted` (Entry.tsx's own <Show> wrapper) — is this component in
//     the tree at all.
//   - `buttonIn` — is it currently slid up into view. Set true once the
//     mascot's SECOND bubble finishes revealing (driver.ts, one-time
//     scheduleOnRN handoff) for a new user; already `true` from the
//     first frame for a returning one (see store/onboarding.ts's
//     hasVisitedEntry-derived defaults) — no slide-in plays at all in
//     that case, matching the mascot's own "already settled, no
//     cinematic" parked-mode behavior.
//
// Styling: ONE EaseView$ layer for the slide-in spring (not the
// two-layer shadow+face 3D press effect from an earlier draft of this
// button) — a flat, generously-rounded pill matching the rest of the
// app's soft, rounded-corner language (Nunito-Bold labels, `borderCurve:
// 'continuous'` throughout the mascot's own geometry). Press feedback is
// a plain opacity dip via Pressable's own pressed-state style callback —
// no extra animated layer for it.
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { $Pressable, $Text } from '@legendapp/state/react-native';
import { useNavigation, useNavigationState } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { Observable } from '@legendapp/state';
import { EaseView$ } from './reactive';
import type { OnboardingState } from '../store';
import type { RootStackParamList, EntryStackParamList } from '../navigation/types';

// Fixed order for now (a real onboarding-flow controller — branching by
// role, skip logic, validation gates — is separate, not-yet-built work;
// "navigate between screens for now" per the ask this was built against).
const ENTRY_SCREEN_ORDER: (keyof EntryStackParamList)[] = ['Welcome', 'Roles', 'Onboarding', 'OnboardUser'];

// UNVERIFIED on-device (no simulator/device in this environment) — the
// react-navigation nested-state shape (`route.state.routes[...]`) is
// standard, documented API, but this specific traversal hasn't been
// eye-tested. OnboardingButton sits OUTSIDE Entry's own <Stack.Navigator>
// (a sibling, by design — see navigation/Entry.tsx's own comment on why),
// so `useNavigation()` here resolves to the ROOT navigator, not the
// nested Entry stack — navigating INTO a nested stack from an ancestor
// (`navigate('Entry', { screen: next })`) is react-navigation's own
// supported pattern for exactly this, not custom ref plumbing.
function useAdvanceEntryScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const currentEntryScreen = useNavigationState((state) => {
    const entryRoute = state?.routes.find((r) => r.name === 'Entry');
    const nestedState = entryRoute?.state;
    if (!nestedState) return undefined;
    return nestedState.routes[nestedState.index ?? 0]?.name as keyof EntryStackParamList | undefined;
  });

  return () => {
    const idx = currentEntryScreen ? ENTRY_SCREEN_ORDER.indexOf(currentEntryScreen) : -1;
    const next = ENTRY_SCREEN_ORDER[idx + 1];
    if (next) {
      navigation.navigate('Entry', { screen: next });
    }
    // Reaching the end (OnboardUser, no next) intentionally does nothing
    // yet — finishing onboarding for real (mark userState$ done, run the
    // mascot's Reanimated exit sequence, switch to Main) is deliberately
    // deferred until onboarding's own UI is finished (see driver.ts's
    // `exiting` scaffold and V2_ROADMAP.md v3.4/v3.5).
  };
}

export function OnboardingButton({ onboarding$ }: { onboarding$: Observable<OnboardingState> }) {
  const { bottom } = useSafeAreaInsets();
  const handlePress = useAdvanceEntryScreen();

  return (
    <EaseView$
      initialAnimate={onboarding$.buttonIn.peek() ? { translateY: 0 } : { translateY: 100 }}
      $animate={() => (onboarding$.buttonIn.get() ? { translateY: 0 } : { translateY: 100 })}
      transition={{ type: 'spring', damping: 10, stiffness: 100, mass: 1 }}
      style={[styles.wrapper, { marginBottom: bottom + 12 }]}>
      <$Pressable onPress={handlePress} style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}>
        <$Text style={styles.label}>Continuer</$Text>
      </$Pressable>
    </EaseView$>
  );
}

// Placeholder brand blue (BUTTON_BLUE = the mascot's own ink/outline
// color — geometry.ts's COLORS.ink — reused here just to stay visually
// consistent until a real palette exists in constants/Colors.ts).
const BUTTON_BLUE = '#0f608b';

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 0,
  },
  button: {
    backgroundColor: BUTTON_BLUE,
    borderRadius: 28,
    paddingVertical: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  buttonPressed: {
    opacity: 0.85,
  },
  label: {
    fontFamily: 'Nunito-Bold',
    fontSize: 18,
    color: '#ffffff',
  },
});
