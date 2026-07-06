import { StyleSheet, View } from 'react-native';
import { useMount } from '@legendapp/state/react';
import { hasVisitedEntry, useOnboarding$ } from '../../store';
import { STATIC_TEXTS } from '../../constants/Speech';

/**
 * Entry → Welcome. Intentionally bare for now — the sprite is no longer rendered here; it
 * lives one level up (see navigation/Entry.tsx) so it persists across all entry screens.
 * Screens own the SCRIPT: each sets `spriteSpeech` to its line; the sprite overlay owns
 * rendering and delivers it once the entrance choreography lands (gated on spriteDocked$).
 */
export default function WelcomeScreen() {
  const onboarding$ = useOnboarding$();
  useMount(() => {
    onboarding$.spriteSpeech.set(hasVisitedEntry ? STATIC_TEXTS.welcomeBack : STATIC_TEXTS.welcomeNew);
  });

  return <View style={styles.container} />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
});
