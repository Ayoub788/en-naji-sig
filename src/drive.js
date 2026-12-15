// Google Drive sync — équivalent des fonctions driveFetch / uploadBlobToDrive du HTML
// Utilise expo-auth-session (Google provider) + l'API REST Drive v3.
//
// IMPORTANT: pour que la connexion fonctionne sur mobile, il faut créer un
// Client ID OAuth "Application Android/iOS" dans Google Cloud Console et
// remplacer GOOGLE_CLIENT_ID dans src/constants.js (le Client ID web du
// HTML original ne marche pas tel quel sur Android).

import { DRIVE_ROOT_NAME } from './constants';

const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

async function driveFetch(accessToken, path, options = {}) {
  const res = await fetch(`https://www.googleapis.com/${path}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Drive API ${res.status}: ${txt}`);
  }
  return res;
}

// Cherche (ou crée) le dossier racine Naji_SIG_Projects
export async function getOrCreateDriveFolder(accessToken, name, parentId = null) {
  let q = `name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  if (parentId) q += ` and '${parentId}' in parents`;
  const res = await driveFetch(
    accessToken,
    `drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`
  );
  const data = await res.json();
  if (data.files && data.files.length > 0) return data.files[0].id;

  const createRes = await driveFetch(accessToken, 'drive/v3/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const created = await createRes.json();
  return created.id;
}

export async function getDriveRootFolder(accessToken) {
  return getOrCreateDriveFolder(accessToken, DRIVE_ROOT_NAME);
}

// Liste les projets (dossiers enfants du dossier racine)
export async function fetchCloudProjects(accessToken) {
  const rootId = await getDriveRootFolder(accessToken);
  const q = `'${rootId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await driveFetch(
    accessToken,
    `drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=50`
  );
  const data = await res.json();
  return data.files || [];
}

// Upload un fichier (multipart). Retourne l'id du fichier créé.
export async function uploadFileToDrive(accessToken, { name, mimeType, content, parentId }) {
  const boundary = 'ennajisig' + Date.now();
  const metadata = JSON.stringify({ name, ...(parentId ? { parents: [parentId] } : {}) });
  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await driveFetch(accessToken, 'upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return res.json();
}

// Télécharge le contenu d'un fichier par id
export async function downloadDriveFile(accessToken, fileId) {
  const res = await driveFetch(accessToken, `drive/v3/files/${fileId}?alt=media`);
  return res.text();
}

// Charge un projet cloud : folder + ses fichiers GeoJSON -> objet project
export async function loadProjectFromDrive(accessToken, folder) {
  const q = `'${folder.id}' in parents and trashed=false and name contains '.geojson'`;
  const res = await driveFetch(
    accessToken,
    `drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=100`
  );
  const data = await res.json();
  const files = data.files || [];

  const layersData = {};
  const layers = {};
  const layerOrder = [];

  for (const f of files) {
    const layerName = f.name.replace(/\.geojson$/, '');
    const content = await downloadDriveFile(accessToken, f.id);
    layersData[layerName] = JSON.parse(content);
    layerOrder.push(layerName);
    // Schéma minimal : champs découverts depuis la première feature
    const first = layersData[layerName]?.features?.[0];
    const fields = first
      ? Object.keys(first.properties || {}).map((k) => ({
          name: k,
          type: typeof first.properties[k] === 'number' ? 'Nombre' : 'Texte',
          choices: [],
        }))
      : [];
    const geomType = first?.geometry?.type || 'Point';
    layers[layerName] = {
      geometry: geomType,
      color: '#38bdf8',
      geojson_file: f.name,
      fields,
    };
  }

  return {
    id: folder.id,
    name: folder.name,
    isDemo: false,
    cloud: true,
    schema: { project_name: folder.name, crs: 'EPSG:4326', layer_order: layerOrder, layers },
    layersData,
  };
}

// Synchronise un projet : upload des GeoJSON de chaque couche
export async function syncProjectToDrive(accessToken, project) {
  const rootId = await getDriveRootFolder(accessToken);
  const projectId = project.id?.startsWith('demo_')
    ? await getOrCreateDriveFolder(accessToken, project.name, rootId)
    : project.id;

  for (const layerName of project.schema.layer_order) {
    const fc = project.layersData[layerName];
    if (!fc) continue;
    const filename = `${layerName}.geojson`;
    await uploadFileToDrive(accessToken, {
      name: filename,
      mimeType: 'application/geo+json',
      content: JSON.stringify(fc, null, 2),
      parentId: projectId,
    });
  }
  return projectId;
}
