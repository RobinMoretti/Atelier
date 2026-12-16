# Atelier

Boîte à outils de bureau (macOS, Windows, Linux) : palette de couleurs, floutage des visages en vidéo, tri des mails pro et todo.

## Installer l'app (utilisateur·ices)

1. Aller dans **Releases** (colonne de droite du repo) et télécharger le fichier de ton système :
   - **macOS** : `.dmg` → glisser Atelier dans Applications. Au premier lancement macOS bloque l'app (non signée) : *Réglages Système → Confidentialité et sécurité → Ouvrir quand même*.
   - **Windows** : `.msi` ou `-setup.exe`. Si SmartScreen s'affiche : *Informations complémentaires → Exécuter quand même*.
   - **Linux** : `.AppImage` (`chmod +x` puis lancer) ou `.deb`.
2. Certains outils utilisent des programmes à installer à part :
   - **Mails** : [Claude Code](https://docs.claude.com/en/docs/claude-code) connecté à un compte.
   - **Floutage des visages** (onglet Vidéo) : [uv](https://docs.astral.sh/uv/) et [ffmpeg](https://ffmpeg.org/).

## Profil personnel

Ce qui est propre à chaque personne reste hors du repo, dans un fichier `profile.json` (facultatif) du dossier de config de l'app :
- macOS : `~/Library/Application Support/eu.robinmoretti.atelier/`
- Windows : `%APPDATA%\eu.robinmoretti.atelier\`
- Linux : `~/.config/eu.robinmoretti.atelier/`

```json
{ "who": "Prénom Nom (métier, ce que tu fais)" }
```

« who » présente la personne à Claude pour l'analyse des mails. Sans lui, Claude parle de « l'utilisateur·ice ».

## Faire un retour

Onglet **Issues → New issue**, puis choisir :
- 🐞 **Un bug** : quelque chose ne marche pas.
- 💡 **Une idée** : amélioration d'interface, nouvelle fonctionnalité.

Une issue = un sujet. Les captures d'écran aident beaucoup.

## Feuille de route

La todo du projet, ce sont les [Issues](https://github.com/RobinMoretti/Atelier/issues) : une issue par chantier ou par idée (💡), par bug (🐞), et une recette par version (✅).

## Développer

Prérequis : [Node.js](https://nodejs.org/) LTS, [Rust](https://rustup.rs/), et les [dépendances système de Tauri](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev   # lance l'app en mode développement
npm test            # tests
```

Pas d'étape de build pour l'interface : `src/` est servi tel quel.

La connexion Google a besoin de l'identifiant OAuth du projet Google Cloud « Atelier », fourni au build (jamais dans le code) :

```sh
export ATELIER_GOOGLE_CLIENT_ID="…apps.googleusercontent.com"
export ATELIER_GOOGLE_CLIENT_SECRET="…"
```

Pour les releases, les mêmes valeurs sont des secrets du repo GitHub (*Settings → Secrets and variables → Actions*). Sans elles, l'app fonctionne mais le bouton « Connecter Google » affiche que la connexion n'est pas configurée.

## Publier une nouvelle version

1. Monter la version dans `src-tauri/tauri.conf.json` (ex. `0.2.0`), committer, pousser.
2. GitHub → **Actions → Release → Run workflow**. Les 3 OS sont compilés (~15-20 min).
3. Dans **Releases**, relire le brouillon `v0.2.0`, écrire ce qui change, **Publish**.
