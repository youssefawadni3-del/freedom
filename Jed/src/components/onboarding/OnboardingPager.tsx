// PLACEHOLDER — the real onboarding pager (per-step cards, swipe/dot
// navigation, role-driven content) is UI/product work, not built here.
// This exists only to satisfy OnboardingScreen.tsx's import and render
// something visible.
import { StyleSheet, Text, View } from 'react-native';

export function OnboardingPager() {
  return (
    <View style={styles.container}>
      <Text style={styles.text}>OnboardingPager placeholder</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontFamily: 'Nunito-Bold',
    color: '#9aa0a6',
  },
});
