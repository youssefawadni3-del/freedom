import { StyleSheet, View } from 'react-native';
import { useMount } from '@legendapp/state/react';
import { useOnboarding$ } from '../../store';
import { STATIC_TEXTS } from '../../constants/Speech';
import { RoleScreen } from '../../components/onboarding/screens/RoleScreen';

/**
 * Entry → Roles. Thin wrapper: sets the sprite's line (screens own the script),
 * delegates the UI to components/onboarding. The CTA re-enables when a role is picked.
 */
export default function RolesScreen() {
  const onboarding$ = useOnboarding$();
  useMount(() => {
    onboarding$.spriteSpeech.set(STATIC_TEXTS.roleSelection);
  });

  return (
    <View style={styles.container}>
      <RoleScreen />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
});
