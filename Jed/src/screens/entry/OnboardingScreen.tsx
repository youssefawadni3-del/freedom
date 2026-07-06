import { StyleSheet, View } from 'react-native';
import { useMount } from '@legendapp/state/react';
import { useOnboarding$ } from '../../store';
import { STATIC_TEXTS } from '../../constants/Speech';
import { OnboardingPager } from '../../components/onboarding/OnboardingPager';

/**
 * Entry → Onboarding. Thin wrapper around the role-driven pager. The bubble sits beside
 * the sprite BELOW the progress strip, so it coexists with the header; individual steps
 * can override the line later.
 */
export default function OnboardingScreen() {
  const onboarding$ = useOnboarding$();
  useMount(() => {
    onboarding$.spriteSpeech.set(STATIC_TEXTS.fallback);
  });

  return (
    <View style={styles.container}>
      <OnboardingPager />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
});
