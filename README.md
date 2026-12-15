# EN_NAJI SIG — Application Mobile (React Native / Expo)

Conversion de l'application web https://ayoub788.github.io/en-naji-sig/
(HTML + Leaflet + Tailwind) en application mobile native **React Native (Expo)**.

## Ce qui est converti (fonctionnalités identiques au site web)

| Fonctionnalité (web) | Équivalent mobile |
|---|---|
| Carte Leaflet | `react-native-maps` + tuiles `UrlTile` (mêmes fonds : Google Hybride, Google Satellite, OpenStreetMap) |
| GPS (pulse + cercle de précision) | `expo-location` (`watchPositionAsync`) + Marker/Circle |
| Numérisation Point / Ligne / Polygone (tap carte ou sommet GPS) | `onPress` carte + bouton "+ GPS" |
| Formulaire d'entité (Texte, Nombre, Liste de choix) | Modal React Native |
| Photo / Vidéo / Audio | `expo-image-picker` + `expo-av` (enregistrement vocal) |
| Projet démo `app_test_snc` (CARE + Points_Terrain) | `src/demoProject.js` (copie conforme) |
| Projets locaux (localStorage) | `AsyncStorage` |
| Google Drive (connexion, liste, chargement, sync GeoJSON) | `expo-auth-session` + API REST Drive v3 (`src/drive.js`) |
| Cycle des fonds de carte, zoom sur l'étendue | Boutons flottants |

## Démarrer (Darija / FR)

```bash
cd EnNajiSIG-mobile
npm install          # wla: npx expo install --fix bach yssahel versions
npx expo start       # scanne le QR code b Expo Go f telephone dyalek
```

## Construire un APK Android

Option A — EAS Build (recommandé, sans Android Studio) :

```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview   # profile "preview" = APK direct
```

Option B — local (avec Android Studio) :

```bash
npx expo prebuild -p android
npx expo run:android
```

## Configurer Google Drive (important)

Le `GOOGLE_CLIENT_ID` du site web est un Client ID **web** : il ne fonctionne
pas tel que pour une app Android/iOS. Pour activer la sync Drive :

1. Google Cloud Console → APIs & Services → Identifiants.
2. Créer un **Client ID OAuth de type Application Android** avec :
   - Nom du package : `com.ayoub788.ennajisig`
   - Empreinte SHA-1 de ta clé (via `eas credentials` ou keytool).
3. Remplacer `GOOGLE_CLIENT_ID` dans `src/constants.js`.
4. Activer l'API **Google Drive** sur le projet Cloud.

## Structure du projet

```
App.js                        — point d'entrée
app.json                      — config Expo (permissions, package Android)
eas.json                      — profils de build APK/AAB
src/
  constants.js                — couleurs, fonds de carte, config Drive
  demoProject.js              — projet démo (schéma + GeoJSON, comme le web)
  storage.js                  — projets locaux (AsyncStorage)
  drive.js                    — Google Drive REST (liste / upload / download)
  MapScreen.js                — écran principal (carte, GPS, numérisation)
  utils/geo.js                — conversions GeoJSON <-> react-native-maps
  utils/media.js              — stockage des photos / vidéos / notes vocales
  components/
    IconBtn.js                — boutons flottants
    Toast.js                  — notifications (showToast)
    LayersDrawer.js           — panneau des couches
    LayerPickerModal.js       — choix de couche pour nouvelle entité
    FeatureFormModal.js       — formulaire d'entité (tous types de champs)
    ProjectsModal.js          — projets locaux + Google Drive
```

## Notes

- Les fonds "Google Hybride/Satellite" utilisent les mêmes tuiles que le site
  web (mt1.google.com) via `UrlTile`.
- Les médias sont copiés dans `FileSystem.documentDirectory/media/<projet>/`.
- Le compteur "non synchronisé" s'incrémente à chaque ajout/suppression
  d'entité, comme le badge du site web.
