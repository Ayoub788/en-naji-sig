// Panneau des couches (toggleLayersDrawer / refreshLayersDrawerUI)
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { COLORS } from '../constants';

export default function LayersDrawer({
  visible,
  onClose,
  project,
  layersVisible,
  onToggleLayer,
  onZoomLayer,
  onAddFeature,
}) {
  if (!project) return null;
  const order = project.schema?.layer_order || [];

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.panel}>
        <View style={styles.header}>
          <Text style={styles.title}>Couches du projet</Text>
          <Pressable onPress={onClose}>
            <Text style={styles.close}>✕</Text>
          </Pressable>
        </View>

        <ScrollView style={{ flex: 1 }}>
          {order.length === 0 && (
            <Text style={styles.empty}>Aucune couche dans ce projet.</Text>
          )}
          {order.map((name) => {
            const meta = project.schema.layers[name];
            const count = project.layersData?.[name]?.features?.length || 0;
            const visible = layersVisible[name];
            return (
              <View key={name} style={styles.layerCard}>
                <View style={styles.layerTopRow}>
                  <View style={[styles.colorDot, { backgroundColor: meta.color }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.layerName}>{name}</Text>
                    <Text style={styles.layerMeta}>
                      {meta.geometry} · {count} entité(s) · {meta.fields?.length || 0} champ(s)
                    </Text>
                  </View>
                  <Switch
                    value={!!visible}
                    onValueChange={() => onToggleLayer(name)}
                    thumbColor={visible ? COLORS.accent : COLORS.cardLight}
                    trackColor={{ true: 'rgba(14,165,233,0.4)', false: COLORS.card }}
                  />
                </View>
                <View style={styles.layerActions}>
                  <Pressable style={styles.actionBtn} onPress={() => onZoomLayer(name)}>
                    <Text style={styles.actionText}>Zoom</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.actionBtn, { backgroundColor: COLORS.accentGreen }]}
                    onPress={() => {
                      onClose();
                      onAddFeature(name);
                    }}
                  >
                    <Text style={[styles.actionText, { fontWeight: '700' }]}>+ Nouvelle entité</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.6)' },
  panel: {
    maxHeight: '65%',
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 14,
    paddingBottom: 30,
    paddingHorizontal: 14,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  title: { color: COLORS.textPrimary, fontSize: 15, fontWeight: '700' },
  close: { color: COLORS.textSecondary, fontSize: 18, padding: 4 },
  empty: { color: COLORS.textSecondary, fontSize: 13, textAlign: 'center', marginTop: 20 },
  layerCard: {
    backgroundColor: COLORS.bgDark,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 10,
    marginBottom: 10,
  },
  layerTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  colorDot: { width: 14, height: 14, borderRadius: 7 },
  layerName: { color: COLORS.textPrimary, fontWeight: '700', fontSize: 13 },
  layerMeta: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
  layerActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actionBtn: {
    backgroundColor: COLORS.cardLight,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  actionText: { color: COLORS.textPrimary, fontSize: 12 },
});
