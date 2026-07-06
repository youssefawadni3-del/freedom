// PLACEHOLDER — the real role-selection UI (student vs teacher cards,
// selection state, re-enabling the CTA once picked) is UI/product work,
// not built here. This exists only to satisfy RolesScreen.tsx's import
// and render something visible.
import { StyleSheet, Text, View } from 'react-native';

export function RoleScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.text}>RoleScreen placeholder</Text>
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
