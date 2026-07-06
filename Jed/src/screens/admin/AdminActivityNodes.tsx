import { StyleSheet, Text, View } from 'react-native';

export default function AdminActivityNodes() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sujets</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: '600',
  },
});
