// Gestion des projets (openProjectsModal / loadDemoProject / Google Drive)
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Google from 'expo-auth-session/providers/google';
import * as WebBrowser from 'expo-web-browser';

import { COLORS, GOOGLE_CLIENT_ID, DRIVE_SCOPES } from '../constants';
import { buildDemoProject } from '../demoProject';
import { listLocalProjects, saveLocalProject, deleteLocalProject, setActiveProjectId } from '../storage';
import { fetchCloudProjects, loadProjectFromDrive } from '../drive';

WebBrowser.maybeCompleteAuthSession();

export default function ProjectsModal({
  visible,
  onClose,
  currentProject,
  onMountProject,
  showToast,
}) {
  const [localProjects, setLocalProjects] = useState([]);
  const [cloudProjects, setCloudProjects] = useState([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveConnected, setDriveConnected] = useState(false);
  const driveToken = React.useRef(null);

  const [, , promptAsync] = Google.useAuthRequest({
    expoClientId: GOOGLE_CLIENT_ID,
    iosClientId: GOOGLE_CLIENT_ID,
    androidClientId: GOOGLE_CLIENT_ID,
    scopes: DRIVE_SCOPES,
  });

  const refreshLocal = useCallback(async () => {
    const list = await listLocalProjects();
    setLocalProjects(list);
  }, []);

  useEffect(() => {
    if (visible) refreshLocal();
  }, [visible, refreshLocal]);

  // Connexion Google Drive
  async function handleDriveConnect() {
    try {
      const result = await promptAsync();
      if (result.type !== 'success' || !result.authentication?.accessToken) {
        showToast('Connexion Google annulée', 'warning');
        return;
      }
      const token = result.authentication.accessToken;
      driveToken.current = token;
      setDriveLoading(true);
      const projects = await fetchCloudProjects(token);
      setCloudProjects(projects);
      setDriveConnected(true);
      showToast(`${projects.length} projet(s) trouvé(s) sur Drive ✔`, 'cloud');
    } catch (e) {
      console.warn(e);
      showToast('Erreur Drive : ' + e.message, 'error');
    } finally {
      setDriveLoading(false);
    }
  }

  async function handleLoadCloud(folder) {
    if (!driveToken.current) {
      showToast('Connectez-vous à Google Drive d\'abord', 'warning');
      return;
    }
    try {
      setDriveLoading(true);
      showToast('Chargement du projet...', 'cloud');
      const project = await loadProjectFromDrive(driveToken.current, folder);
      await saveLocalProject(project);
      await setActiveProjectId(project.id);
      onMountProject(project);
    } catch (e) {
      console.warn(e);
      showToast('Erreur chargement : ' + e.message, 'error');
    } finally {
      setDriveLoading(false);
    }
  }

  async function handleLoadDemo() {
    const demo = buildDemoProject();
    await saveLocalProject(demo);
    await setActiveProjectId(demo.id);
    onMountProject(demo);
  }

  async function handleMountLocal(p) {
    await setActiveProjectId(p.id);
    onMountProject(p);
  }

  async function handleDeleteLocal(p) {
    Alert.alert('Supprimer le projet', `Supprimer « ${p.name} » de cet appareil ?`, [
      { text: 'Annuler', style: 'cancel' },
      {
        text: 'Supprimer',
        style: 'destructive',
        onPress: async () => {
          await deleteLocalProject(p.id);
          refreshLocal();
        },
      },
    ]);
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.panel}>
        <View style={styles.header}>
          <Text style={styles.title}>Projets</Text>
          <Pressable onPress={onClose}>
            <Text style={styles.close}>✕</Text>
          </Pressable>
        </View>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 40 }}>
          {/* Mode démo */}
          <Pressable style={[styles.demoCard, currentProject?.isDemo && styles.activeCard]} onPress={handleLoadDemo}>
            <Text style={styles.demoTitle}>app_test_snc</Text>
            <Text style={styles.demoMeta}>Projet démo intégré (CARE + Points_Terrain)</Text>
          </Pressable>

          {/* Projets locaux */}
          <Text style={styles.sectionTitle}>Sur cet appareil ({localProjects.length})</Text>
          {localProjects.map((p) => (
            <View key={p.id} style={[styles.card, currentProject?.id === p.id && styles.activeCard]}>
              <Pressable style={{ flex: 1 }} onPress={() => handleMountLocal(p)}>
                <Text style={styles.cardTitle}>{p.name}</Text>
                <Text style={styles.cardMeta}>
                  {(p.schema?.layer_order || []).length} couche(s)
                </Text>
              </Pressable>
              <Pressable onPress={() => handleDeleteLocal(p)}>
                <Text style={styles.deleteBtn}>🗑</Text>
              </Pressable>
            </View>
          ))}

          {/* Google Drive */}
          <Text style={styles.sectionTitle}>Google Drive</Text>
          <Pressable style={styles.driveBtn} onPress={handleDriveConnect}>
            <Text style={styles.driveBtnText}>
              {driveConnected ? '🔄 Rafraîchir les projets Drive' : '☁ Connecter Google Drive'}
            </Text>
          </Pressable>
          {driveLoading && <ActivityIndicator color={COLORS.accent} style={{ marginTop: 10 }} />}
          {driveConnected &&
            cloudProjects.map((folder) => (
              <Pressable key={folder.id} style={styles.card} onPress={() => handleLoadCloud(folder)}>
                <Text style={styles.cardTitle}>{folder.name}</Text>
                <Text style={styles.cardMeta}>Projet cloud Drive</Text>
              </Pressable>
            ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(2,6,23,0.6)' },
  panel: {
    maxHeight: '80%',
    backgroundColor: COLORS.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 14,
    paddingHorizontal: 14,
    paddingBottom: 30,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  title: { color: COLORS.textPrimary, fontSize: 16, fontWeight: '700' },
  close: { color: COLORS.textSecondary, fontSize: 18, padding: 4 },
  sectionTitle: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: 14,
    marginBottom: 8,
  },
  demoCard: {
    backgroundColor: COLORS.bgDark,
    borderWidth: 1,
    borderColor: COLORS.accentYellow,
    borderRadius: 12,
    padding: 12,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bgDark,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  activeCard: { borderColor: COLORS.accent },
  cardTitle: { color: COLORS.textPrimary, fontWeight: '700', fontSize: 14 },
  cardMeta: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
  deleteBtn: { fontSize: 18, paddingHorizontal: 8 },
  driveBtn: {
    backgroundColor: 'rgba(14,165,233,0.15)',
    borderWidth: 1,
    borderColor: COLORS.accent,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  driveBtnText: { color: COLORS.accent, fontWeight: '700', fontSize: 13 },
});
