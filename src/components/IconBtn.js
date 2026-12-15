// Bouton d'icône réutilisable (contrôles flottants)
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { COLORS } from '../constants';

export default function IconBtn({ label, onPress, big = false, active = false, accent = false }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        big && styles.big,
        active && styles.active,
        accent && styles.accent,
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={[styles.text, (big || accent) && styles.bigText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    backgroundColor: 'rgba(30,41,59,0.95)',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  big: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 0 },
  active: { borderColor: COLORS.accent, backgroundColor: 'rgba(14,165,233,0.35)' },
  accent: { backgroundColor: COLORS.accentGreen, borderColor: COLORS.accentGreen },
  text: { color: COLORS.textPrimary, fontSize: 11, fontWeight: '600' },
  bigText: { fontSize: 20, fontWeight: '700' },
});
