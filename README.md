# Atelier

Boîte à outils de bureau (macOS, Windows, Linux) : palette, réseaux sociaux, vidéo, masque, CV, mails, todo, style, Directus.

## Installer l'app (utilisateur·ices)

1. Aller dans **Releases** (colonne de droite du repo) et télécharger le fichier de ton système :
   - **macOS** : `.dmg` → glisser Atelier dans Applications. Au premier lancement macOS bloque l'app (non signée) : *Réglages Système → Confidentialité et sécurité → Ouvrir quand même*.
   - **Windows** : `.msi` ou `-setup.exe`. Si SmartScreen s'affiche : *Informations complémentaires → Exécuter quand même*.
   - **Linux** : `.AppImage` (`chmod +x` puis lancer) ou `.deb`.
2. Certains outils utilisent des programmes à installer à part :
   - **Propositions IA** (légendes, mails, CMS) : [Claude Code](https://docs.claude.com/en/docs/claude-code) connecté à un compte.
   - **Floutage des visages** (onglet Vidéo) : [uv](https://docs.astral.sh/uv/) et [ffmpeg](https://ffmpeg.org/).

## Profil personnel

Ce qui est propre à chaque personne reste hors du repo, dans un fichier `profile.json` du dossier de config de l'app :
- macOS : `~/Library/Application Support/eu.robinmoretti.atelier/`
- Windows : `%APPDATA%\eu.robinmoretti.atelier\`
- Linux : `~/.config/eu.robinmoretti.atelier/`

```json
{
  "who": "Prénom Nom (métier, ce que tu fais)",
  "who_en": "First Last (what you do, in English)",
  "pad_url": "https://pad.exemple.fr",
  "cms_url": "https://directus.exemple.fr",
  "style_html": "<h1>Mon style</h1><p>…</p>"
}
```

Tous les champs sont facultatifs : sans eux, les prompts parlent de « l'utilisateur·ice », et les onglets Pads et CV demandent l'adresse.

## Faire un retour

Onglet **Issues → New issue**, puis choisir :
- 🐞 **Un bug** : quelque chose ne marche pas.
- 💡 **Une idée** : amélioration d'interface, nouvelle fonctionnalité.

Une issue = un sujet. Les captures d'écran aident beaucoup.

## Développer

Prérequis : [Node.js](https://nodejs.org/) LTS, [Rust](https://rustup.rs/), et les [dépendances système de Tauri](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev   # lance l'app en mode développement
npm test            # tests
```

Pas d'étape de build pour l'interface : `src/` est servi tel quel.

## Publier une nouvelle version

1. Monter la version dans `src-tauri/tauri.conf.json` (ex. `0.2.0`), committer, pousser.
2. GitHub → **Actions → Release → Run workflow**. Les 3 OS sont compilés (~15-20 min).
3. Dans **Releases**, relire le brouillon `v0.2.0`, écrire ce qui change, **Publish**.
