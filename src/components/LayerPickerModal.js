// Sélecteur de couche pour démarrer une numérisation (closeLayerPickerModal / layer picker)
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, GEOM_LABELS } from '../constants';

export default function LayerPickerModal({ visible, onClose, project, onPick }) {
  if (!project) return null;
  const order = project.schema?.layer_order || [];

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={() => {}}>
          <Text style={styles.title}>Nouvelle entité — choisir une couche</Text>
          {order.map((name) => {
            const meta = project.schema.layers[name];
            return (
              <Pressable
                key={name}
                style={styles.option}
                onPress={() => onPick(name)}
              >
                <View style={[styles.dot, { backgroundColor: meta.color }]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.optionName}>{name}</Text>
                  <Text style={styles.optionMeta}>{GEOM_LABELS[meta.geometry] || meta.geometry}</Text>
                </View>
                <Text style={styles.plus}>+</Text>
              </Pressable>
            );
          })}
          <Pressable style={styles.cancel} onPress={onClose}>
            <Text style={styles.cancelText}>Annuler</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.7)', alignItems: 'center', justifyContent: 'center' },
  card: {
    width: '85%',
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  title: { color: COLORS.textPrimary, fontWeight: '700', fontSize: 14, marginBottom: 12 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.bgDark,
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  optionName: { color: COLORS.textPrimary, fontWeight: '600', fontSize: 13 },
  optionMeta: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
  plus: { color: COLORS.accentGreen, fontSize: 20, fontWeight: '700' },
  cancel: { alignItems: 'center', paddingVertical: 10 },
  cancelText: { color: COLORS.textSecondary, fontSize: 13 },
});
