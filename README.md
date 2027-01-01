# Atelier

Boîte à outils de bureau (macOS, Windows, Linux), libre et gratuite, pensée pour un petit groupe d'artistes, d'enseignant·es et de petites structures. Tout tourne sur ton ordinateur : il n'y a pas de serveur Atelier, chaque personne connecte ses propres comptes.

Présentation et règles de confidentialité : [robinmoretti.eu/atelier](https://robinmoretti.eu/atelier/).

## Les briques

Le menu de gauche est vide au départ : **+ Ajouter** ouvre le catalogue des briques. Chaque brique est un outil avec son nom, ses données et ses réglages (bouton **⚙ Réglages** dans sa page). On peut en ajouter plusieurs du même type, les réordonner (poignée ⋮⋮ au survol) et les supprimer.

| Brique | Ce qu'elle fait | Il faut |
|---|---|---|
| **Mails + Todo** | Analyse les mails d'un compte Gmail avec l'IA : rapport trié, brouillons de réponse (jamais envoyés), ajout et correction d'événements d'agenda (jamais de suppression ni d'invité), todo reliée aux mails (✉ ouvre le mail d'origine). Une brique par boîte mail (Pro, Perso…). | Un compte Google connecté, [Claude Code](https://docs.claude.com/en/docs/claude-code) installé avec un abonnement Claude ou une clé API de chat compatible OpenAI |
| **Palette** | Extrait la palette de couleurs d'une image, export .gpl (Godot, Aseprite, Krita, GIMP) ou hex (Lospec). | Rien |
| **Floutage vidéo** | Floute les visages d'une vidéo, son conservé (`nom_flou.mp4` à côté de l'original). | [uv](https://docs.astral.sh/uv/) et [ffmpeg](https://ffmpeg.org/) |

Pour Mails + Todo, Atelier lit lui-même les mails et l'agenda ; l'IA reçoit seulement le texte et propose. Ce sont les fonctions d'Atelier qui créent brouillons et événements : envoyer ou supprimer un mail n'existe pas dans le code.

## Installer l'app

1. Dans **[Releases](https://github.com/RobinMoretti/Atelier/releases)**, télécharge le fichier de ton système :
   - **macOS** : `.dmg` → glisser Atelier dans Applications. Au premier lancement macOS bloque l'app (non signée) : *Réglages Système → Confidentialité et sécurité → Ouvrir quand même*.
   - **Windows** : `.msi` ou `-setup.exe`. Si SmartScreen s'affiche : *Informations complémentaires → Exécuter quand même*.
   - **Linux** : `.AppImage` (`chmod +x` puis lancer) ou `.deb`.
2. Installe ce que demandent les briques que tu veux utiliser (tableau ci-dessus).
3. Lance Atelier, clique sur **+ Ajouter** et choisis une brique : ses réglages s'ouvrent pour la configurer.

### Connecter un compte Google

Dans les réglages d'une brique Mails + Todo (« + Connecter un autre compte ») ou dans **⚙ Réglages** en bas du menu. Ton navigateur s'ouvre sur la page de Google :

- Google affiche **« Google n'a pas validé cette application »** : clique sur *Paramètres avancés → Accéder à Atelier (non sécurisé)*. C'est normal : l'app n'a pas (encore) passé la validation payante de Google, ce qui la limite à 100 utilisateur·ices.
- Accepte les accès demandés (lecture des mails, brouillons, événements d'agenda).

L'accès est rangé dans le trousseau sécurisé de ton système. « Déconnecter » (dans ⚙ Réglages) le retire aussi chez Google.

### Choisir le fournisseur pour les rapports

Claude Code reste le choix par défaut. Dans **Réglages → IA**, indique une adresse de base HTTPS (par exemple `https://api.openai.com/v1`), un identifiant de modèle de chat et sa clé. **Tester et activer** consulte `/models` sans envoyer de mail. Le modèle doit y figurer. Ce test ne garantit pas que ton compte peut lancer une génération.

Le choix s’applique à toutes les boîtes. Avant chaque rapport par API, vérifie la destination et confirme le partage des données. Le fournisseur reçoit le contenu des fils, le calendrier, les tâches ouvertes, ton profil et les consignes. Il peut facturer chaque analyse. Une erreur interrompt le rapport sans renvoi à un autre service.

La clé est rangée dans le trousseau du système. L’adresse et le modèle sont aussi mémorisés dans les réglages locaux. Ne mets aucun secret dans l’adresse. Pour effacer la clé et retrouver le mode précédent, choisis **Revenir à Claude Code** et confirme.

### Où sont mes données ?

Sur ton ordinateur uniquement : briques, todos et rapports dans les données de l'app, accès Google dans le trousseau du système. Désinstaller l'app ne retire pas l'accès Google : fais « Déconnecter » avant, ou retire-le sur [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

### Profil (facultatif)

Un fichier `profile.json` dans le dossier de config de l'app présente la personne à l'IA pour l'analyse des mails :

- macOS : `~/Library/Application Support/eu.robinmoretti.atelier/`
- Windows : `%APPDATA%\eu.robinmoretti.atelier\`
- Linux : `~/.config/eu.robinmoretti.atelier/`

```json
{ "who": "Prénom Nom (métier, ce que tu fais)" }
```

Sans lui, l'IA parle de « l'utilisateur·ice ».

## Faire un retour

Onglet **[Issues](https://github.com/RobinMoretti/Atelier/issues) → New issue**, puis choisir :

- 🐞 **Un bug** : quelque chose ne marche pas.
- 💡 **Une idée** : amélioration d'interface, nouvelle fonctionnalité.
- ✅ **Recette d'une version** : un retour pour chaque brique.

Une issue = un sujet. Les captures d'écran aident beaucoup. Les issues sont publiques : n'y colle pas de contenu de mails ni de données personnelles.

## Feuille de route

La todo du projet, ce sont les [Issues](https://github.com/RobinMoretti/Atelier/issues) : les gros chantiers ont l'étiquette `chantier`, les idées `idée`. Les maquettes et le cahier des charges sont dans deux fichiers Figma (« Atelier - UX/UI » et « Atelier - specs »).

## Développer

Prérequis : [Node.js](https://nodejs.org/) LTS, [Rust](https://rustup.rs/), et les [dépendances système de Tauri](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev     # lance l'app en mode développement
npm test              # tests JS
cd src-tauri && cargo test   # tests Rust
```

- `src/` : l'interface, servie telle quelle (pas d'étape de build). `main.js` contient le catalogue des briques et le menu ; un `<template>` par vue dans `index.html`.
- `src-tauri/src/` : `google.rs` (connexion OAuth, trousseau), `gmail.rs` (lecture des mails et de l'agenda, brouillons, événements), `lib.rs` (commandes, appel de l'IA, floutage).
- Les couleurs, tailles de texte et arrondis sont des variables en haut de `src/styles.css`, reprises à l'identique dans Figma.
- En mode développement, l'app range ses données à part de l'app installée : tes vraies données ne sont pas touchées.

La connexion Google a besoin de l'identifiant OAuth du projet Google Cloud « Atelier », fourni au build (jamais dans le code) :

```sh
export ATELIER_GOOGLE_CLIENT_ID="…apps.googleusercontent.com"
export ATELIER_GOOGLE_CLIENT_SECRET="…"
```

Pour les releases, les mêmes valeurs sont des secrets du repo GitHub (*Settings → Secrets and variables → Actions*). Sans elles, l'app fonctionne mais la connexion Google affiche qu'elle n'est pas configurée.

## Publier une nouvelle version

La version macOS est signée avec le Developer ID de Robin : le trousseau reconnaît l'app d'une version à l'autre. La notarisation par Apple (qui supprime l'avertissement à l'installation) est en pause en attendant le renouvellement du contrat développeur : décommenter `APPLE_ID`, `APPLE_PASSWORD` et `APPLE_TEAM_ID` dans `.github/workflows/release.yml` pour la réactiver. En local : `export APPLE_SIGNING_IDENTITY="Developer ID Application: …"` avant `npm run tauri build`. Pour les releases, secrets du repo : `APPLE_CERTIFICATE` (le .p12 en base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (mot de passe d'app créé sur appleid.apple.com) et `APPLE_TEAM_ID`.


1. Monter la version dans `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` et `package.json` (ex. `0.3.0`), committer, pousser.
2. GitHub → **Actions → Release → Run workflow**. Les 3 systèmes sont compilés sur les serveurs de GitHub (~15-20 min, gratuit pour un repo public).
3. Dans **Releases**, relire le brouillon `v0.3.0`, écrire ce qui change, **Publish**.
