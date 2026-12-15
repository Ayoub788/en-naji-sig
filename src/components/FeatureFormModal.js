// Formulaire d'entité (openFeatureForm / saveFeatureForm / deleteCurrentFeature)
// Champs : Texte, Nombre, Liste de choix, Photo, Vidéo, Audio
import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Audio } from 'expo-av';

import { COLORS } from '../constants';
import { saveMediaFile } from '../utils/media';

export default function FeatureFormModal({
  visible,
  formContext, // { layerName, featureIndex, geometry }
  project,
  onClose,
  onSave,
  onDelete,
  showToast,
}) {
  const layerMeta = formContext ? project?.schema?.layers[formContext.layerName] : null;
  const existing =
    formContext?.featureIndex != null && project
      ? project.layersData?.[formContext.layerName]?.features?.[formContext.featureIndex]
      : null;

  const [values, setValues] = useState({});

  useEffect(() => {
    if (!visible || !formContext || !layerMeta) return;
    const init = {};
    (layerMeta.fields || []).forEach((f) => {
      init[f.name] = existing?.properties?.[f.name] ?? '';
    });
    setValues(init);
  }, [visible, formContext?.layerName, formContext?.featureIndex]);

  const geomSummary = useMemo(() => {
    if (!formContext?.geometry) return '';
    const g = formContext.geometry;
    if (g.type === 'Point') {
      const [lng, lat] = g.coordinates;
      return `Point (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    }
    if (g.type === 'LineString') return `Ligne — ${g.coordinates.length} sommets`;
    if (g.type === 'Polygon') return `Polygone — ${g.coordinates[0].length - 1} sommets`;
    return g.type;
  }, [formContext?.geometry]);

  if (!visible || !formContext || !layerMeta) return null;

  function setValue(name, v) {
    setValues((s) => ({ ...s, [name]: v }));
  }

  // ---- Photo / Vidéo (buildPhotoWidget / buildVideoWidget) ----
  async function pickMedia(field, mediaType) {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        showToast('Permission caméra refusée', 'error');
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes:
          mediaType === 'video'
            ? ImagePicker.MediaTypeOptions.Videos
            : ImagePicker.MediaTypeOptions.Images,
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const ext = (asset.uri.split('.').pop() || 'jpg').toLowerCase();
      const saved = await saveMediaFile(
        project.id,
        asset.uri,
        `${formContext.layerName}_${field.name}`,
        mediaType === 'video' ? (ext === 'mov' ? 'mov' : 'mp4') : ext
      );
      setValue(field.name, saved.uri);
      showToast(`${mediaType === 'video' ? 'Vidéo' : 'Photo'} ajoutée ✔`, 'check');
    } catch (e) {
      console.warn(e);
      showToast('Erreur média : ' + e.message, 'error');
    }
  }

  // ---- Audio (buildAudioWidget) ----
  const [recording, setRecording] = useState(null);
  const [isRecording, setIsRecording] = useState(false);

  async function startRecording(field) {
    try {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        showToast('Permission micro refusée', 'error');
        return;
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording: rec } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      setRecording(rec);
      setIsRecording(true);
    } catch (e) {
      showToast('Erreur enregistrement : ' + e.message, 'error');
    }
  }

  async function stopRecording(field) {
    try {
      setIsRecording(false);
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      setRecording(null);
      if (!uri) return;
      const ext = uri.endsWith('.caf') ? 'caf' : 'm4a';
      const saved = await saveMediaFile(project.id, uri, `${formContext.layerName}_${field.name}`, ext);
      setValue(field.name, saved.uri);
      showToast('Note vocale enregistrée ✔', 'check');
    } catch (e) {
      showToast('Erreur stop : ' + e.message, 'error');
    }
  }

  // ---- Sauvegarde (saveFeatureForm) ----
  function handleSave() {
    const properties = {};
    let valid = true;
    (layerMeta.fields || []).forEach((f) => {
      let v = values[f.name];
      if (f.type === 'Nombre' && v !== '' && v != null) {
        const n = parseFloat(v);
        if (isNaN(n)) valid = false;
        else v = n;
      }
      properties[f.name] = v ?? '';
    });
    if (!valid) {
      Alert.alert('Erreur', 'Un champ Nombre contient une valeur invalide.');
      return;
    }
    onSave({
      layerName: formContext.layerName,
      properties,
      geometry: formContext.geometry,
    });
  }

  function handleDelete() {
    Alert.alert('Supprimer', 'Supprimer cette entité ?', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Supprimer', style: 'destructive', onPress: onDelete },
    ]);
  }

  function renderField(field) {
    const v = values[field.name];
    switch (field.type) {
      case 'Texte':
        return (
          <TextInput
            style={styles.input}
            value={String(v ?? '')}
            onChangeText={(t) => setValue(field.name, t)}
            placeholder="Saisir du texte..."
            placeholderTextColor={COLORS.textSecondary}
          />
        );
      case 'Nombre':
        return (
          <TextInput
            style={styles.input}
            value={String(v ?? '')}
            onChangeText={(t) => setValue(field.name, t)}
            keyboardType="numbers-and-punctuation"
            placeholder="0"
            placeholderTextColor={COLORS.textSecondary}
          />
        );
      case 'Liste de choix':
        return (
          <View style={styles.chipsRow}>
            {(field.choices || []).map((c) => {
              const selected = v === c;
              return (
                <Pressable
                  key={c}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => setValue(field.name, selected ? '' : c)}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{c}</Text>
                </Pressable>
              );
            })}
          </View>
        );
      case 'Photo':
      case 'Vidéo': {
        const isPhoto = field.type === 'Photo';
        return (
          <View>
            <Pressable
              style={styles.mediaBtn}
              onPress={() => pickMedia(field, isPhoto ? 'photo' : 'video')}
            >
              <Text style={styles.mediaBtnText}>
                {isPhoto ? '📷 Prendre une photo' : '🎥 Filmer une vidéo'}
              </Text>
            </Pressable>
            {v ? (
              <View style={styles.mediaPreview}>
                <Text style={styles.mediaPreviewText} numberOfLines={1}>
                  {v.split('/').pop()}
                </Text>
                <Pressable onPress={() => setValue(field.name, '')}>
                  <Text style={styles.mediaDelete}>✕</Text>
                </Pressable>
              </View>
            ) : (
              <Text style={styles.mediaHint}>Aucun fichier</Text>
            )}
          </View>
        );
      }
      case 'Audio':
        return (
          <View>
            <Pressable
              style={[styles.mediaBtn, isRecording && { backgroundColor: COLORS.accentRed }]}
              onPress={() => (isRecording ? stopRecording(field) : startRecording(field))}
            >
              <Text style={styles.mediaBtnText}>
                {isRecording ? '⏹ Arrêter l\'enregistrement' : '🎙 Enregistrer une note vocale'}
              </Text>
            </Pressable>
            {v && !isRecording ? (
              <View style={styles.mediaPreview}>
                <Text style={styles.mediaPreviewText} numberOfLines={1}>
                  {v.split('/').pop()}
                </Text>
                <Pressable onPress={() => setValue(field.name, '')}>
                  <Text style={styles.mediaDelete}>✕</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      default:
        return (
          <TextInput
            style={styles.input}
            value={String(v ?? '')}
            onChangeText={(t) => setValue(field.name, t)}
          />
        );
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>
              {existing ? 'Modifier' : 'Nouvelle'} entité — {formContext.layerName}
            </Text>
            <Text style={styles.subtitle}>{geomSummary}</Text>
          </View>
          <Pressable onPress={onClose}>
            <Text style={styles.close}>✕</Text>
          </Pressable>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, paddingBottom: 120 }}>
          {(layerMeta.fields || []).map((field) => (
            <View key={field.name} style={styles.fieldBlock}>
              <Text style={styles.fieldLabel}>
                {field.name} <Text style={styles.fieldType}>({field.type})</Text>
              </Text>
              {renderField(field)}
            </View>
          ))}
        </ScrollView>

        <View style={styles.footer}>
          {existing && (
            <Pressable style={[styles.footerBtn, { backgroundColor: COLORS.accentRed }]} onPress={handleDelete}>
              <Text style={styles.footerBtnText}>Supprimer</Text>
            </Pressable>
          )}
          <Pressable
            style={[styles.footerBtn, { backgroundColor: COLORS.accentGreen, flex: 1 }]}
            onPress={handleSave}
          >
            <Text style={[styles.footerBtnText, { fontWeight: '700' }]}>Enregistrer l'entité</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bgDark },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 50,
    paddingBottom: 12,
    backgroundColor: COLORS.card,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { color: COLORS.textPrimary, fontWeight: '700', fontSize: 15 },
  subtitle: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
  close: { color: COLORS.textSecondary, fontSize: 20, padding: 6 },
  fieldBlock: { marginBottom: 16 },
  fieldLabel: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600', marginBottom: 6 },
  fieldType: { color: COLORS.textSecondary, fontWeight: '400', fontSize: 11 },
  input: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    color: COLORS.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: COLORS.card,
  },
  chipSelected: { backgroundColor: COLORS.accent, borderColor: COLORS.accent },
  chipText: { color: COLORS.textPrimary, fontSize: 12 },
  chipTextSelected: { color: '#fff', fontWeight: '700' },
  mediaBtn: {
    backgroundColor: COLORS.cardLight,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  mediaBtnText: { color: COLORS.textPrimary, fontSize: 13, fontWeight: '600' },
  mediaPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(16,185,129,0.15)',
    borderColor: COLORS.accentGreen,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 8,
  },
  mediaPreviewText: { color: COLORS.textPrimary, fontSize: 12, flex: 1 },
  mediaDelete: { color: COLORS.accentRed, fontSize: 14, paddingHorizontal: 6 },
  mediaHint: { color: COLORS.textSecondary, fontSize: 11, marginTop: 6 },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    paddingBottom: 34,
    backgroundColor: COLORS.card,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  footerBtn: { borderRadius: 12, paddingVertical: 13, alignItems: 'center', paddingHorizontal: 16 },
  footerBtnText: { color: '#fff', fontSize: 14 },
});
