// Toast — équivalent showToast() du HTML
import React, { useEffect } from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import { COLORS } from '../constants';

const TYPE_COLORS = {
  info: COLORS.cardLight,
  check: COLORS.accentGreen,
  warning: COLORS.accentYellow,
  error: COLORS.accentRed,
  globe: COLORS.accent,
  location: COLORS.accent,
  edit: COLORS.accent,
  cloud: COLORS.accent,
};

export default function Toast({ toast, onDone }) {
  const opacity = React.useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!toast) return;
    opacity.setValue(0);
    Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.delay(2400),
      Animated.timing(opacity, { toValue: 0, duration: 300, useNativeDriver: true }),
    ]).start(() => onDone?.());
  }, [toast?.id]);

  if (!toast) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.toast, { backgroundColor: TYPE_COLORS[toast.type] || TYPE_COLORS.info, opacity }]}
    >
      <Text style={styles.text}>{toast.message}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    bottom: 70,
    alignSelf: 'center',
    zIndex: 100,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    maxWidth: '85%',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6,
  },
  text: { color: '#fff', fontSize: 12, fontWeight: '600', textAlign: 'center' },
});
