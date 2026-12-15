// Stockage local des projets — AsyncStorage (remplace localStorage du web)
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY_PROJECTS = 'ennajisig_projects_v1';
const KEY_ACTIVE = 'ennajisig_active_project_v1';

export async function listLocalProjects() {
  try {
    const raw = await AsyncStorage.getItem(KEY_PROJECTS);
    const map = raw ? JSON.parse(raw) : {};
    return Object.values(map);
  } catch (e) {
    console.warn('listLocalProjects', e);
    return [];
  }
}

export async function saveLocalProject(project) {
  try {
    const raw = await AsyncStorage.getItem(KEY_PROJECTS);
    const map = raw ? JSON.parse(raw) : {};
    map[project.id] = project;
    await AsyncStorage.setItem(KEY_PROJECTS, JSON.stringify(map));
    return true;
  } catch (e) {
    console.warn('saveLocalProject', e);
    return false;
  }
}

export async function deleteLocalProject(id) {
  try {
    const raw = await AsyncStorage.getItem(KEY_PROJECTS);
    const map = raw ? JSON.parse(raw) : {};
    delete map[id];
    await AsyncStorage.setItem(KEY_PROJECTS, JSON.stringify(map));
    return true;
  } catch (e) {
    console.warn('deleteLocalProject', e);
    return false;
  }
}

export async function getActiveProjectId() {
  return AsyncStorage.getItem(KEY_ACTIVE);
}

export async function setActiveProjectId(id) {
  if (id == null) await AsyncStorage.removeItem(KEY_ACTIVE);
  else await AsyncStorage.setItem(KEY_ACTIVE, id);
}
