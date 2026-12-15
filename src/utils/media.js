// Gestion des médias (photo / vidéo / audio) — remplace Blob + File du web
import * as FileSystem from 'expo-file-system';

const MEDIA_DIR = `${FileSystem.documentDirectory}media`;

export async function ensureMediaDir(projectId) {
  const dir = `${MEDIA_DIR}/${projectId}`;
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  return dir;
}

// Copie un fichier local (uri) vers le dossier média du projet, renvoie { uri, filename }
export async function saveMediaFile(projectId, sourceUri, baseName, ext) {
  const dir = await ensureMediaDir(projectId);
  const filename = `${baseName}_${Date.now()}.${ext}`;
  const dest = `${dir}/${filename}`;
  await FileSystem.copyAsync({ from: sourceUri, to: dest });
  return { uri: dest, filename };
}

export async function readMediaAsBase64(uri) {
  return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
}

export function guessMime(ext) {
  const map = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    m4a: 'audio/mp4',
    caf: 'audio/x-caf',
    wav: 'audio/wav',
  };
  return map[(ext || '').toLowerCase()] || 'application/octet-stream';
}
