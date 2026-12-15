// EN_NAJI SIG — Application mobile React Native (Expo)
// Conversion du site web https://ayoub788.github.io/en-naji-sig/
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';

import MapScreen from './src/MapScreen';
import { COLORS } from './src/constants';

export default function App() {
  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <MapScreen />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bgDark },
});
