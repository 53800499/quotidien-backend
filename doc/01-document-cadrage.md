# Document de Cadrage Backend — MonQuotidien API

## 1. Présentation & Vision Produit

**MonQuotidien** est une solution complète d'organisation personnelle, de gestion financière (**FAR**), de suivi des dettes/créances (**DEBT**) et de gestion des tâches (**TASK**), conçue selon le paradigme **Offline-First**.

L'application mobile (Flutter) fonctionne de manière autonome en local (SQLite / Drift) et se synchronise de façon bidirectionnelle et résiliente avec l'infrastructure Cloud (NestJS + Supabase PostgreSQL).

---

## 2. Accès & Environnements du Serveur

### 2.1 Environnement de Production Cloud (Render)
* **URL Publique du Serveur** : `https://quotidien-backend.onrender.com`
* **Documentation Interactive Swagger UI** : **[https://quotidien-backend.onrender.com/api/docs](https://quotidien-backend.onrender.com/api/docs)**
* **Racine de l'API REST (v1)** : `https://quotidien-backend.onrender.com/api/v1`
* **Health Check & Monitoring** : `https://quotidien-backend.onrender.com/api/v1/health`
* **Supabase DB Health** : `https://quotidien-backend.onrender.com/api/v1/health/db`

### 2.2 Environnement de Développement Local (Port 3005)
| Service / Interface | URL Locale (Desktop / Web / iOS) | URL Émulateur Android | Description |
| :--- | :--- | :--- | :--- |
| **Documentation Swagger UI** | `http://localhost:3005/api/docs` | `http://10.0.2.2:3005/api/docs` | Interface OpenAPI 3.0 locale |
| **Préfixe API REST (v1)** | `http://localhost:3005/api/v1` | `http://10.0.2.2:3005/api/v1` | Racine locale des endpoints métier |
| **Diagnostic API** | `http://localhost:3005/api/v1/health` | `http://10.0.2.2:3005/api/v1/health` | Statut du serveur local NestJS |
| **Diagnostic Supabase** | `http://localhost:3005/api/v1/health/db` | `http://10.0.2.2:3005/api/v1/health/db` | Connectivité Supabase PostgreSQL |

---

## 3. Architecture Technique

```text
┌──────────────────────────────────────────────────────────┐
│              Client Mobile Flutter (Quotidien)           │
│  - Base locale Drift / SQLite (WAL, Foreign Keys)        │
│  - SyncQueue résiliente + Dead Letter Queue (BLOCKED)    │
│  - Enveloppe Chiffrée V2 (.quotidien + SHA-256)          │
└────────────────────────────┬─────────────────────────────┘
                             │
                             │ HTTPS REST / JSON
                             │ Bearer JWT + X-Device-Id + Idempotency-Key
                             ▼
┌──────────────────────────────────────────────────────────┐
│              Backend API (NestJS 11 / Node.js)           │
│  - Port 3005 / Préfixe /api/v1                          │
│  - ValidationPipe strict (class-validator / transformer) │
│  - Documentation Swagger OpenAPI auto-générée            │
│  - Stratégies Auth Passport JWT (Access & Refresh)       │
│  - Moteur Ledger (Append-Only) & Résolution LWW          │
└────────────────────────────┬─────────────────────────────┘
                             │
                             │ Prisma ORM (v6.4.1)
                             │ PgBouncer Pooler (6543) / Direct (5432)
                             ▼
┌──────────────────────────────────────────────────────────┐
│           Supabase PostgreSQL Database (Cloud)           │
│  - Tables relationnelles avec indexation par userId      │
│  - Table sync_operations (server_seq BIGSERIAL)          │
│  - Tranches financières immuables & Audit Logs           │
└──────────────────────────────────────────────────────────┘
```

---

## 4. Les 3 Piliers de Résilience des Données

1. **Pilier 1 : État Local de Travail (Local Working State)**
   * Base SQLite locale durcie (`PRAGMA foreign_keys = ON;`, `PRAGMA journal_mode = WAL;`, `PRAGMA synchronous = NORMAL;`, `PRAGMA busy_timeout = 5000;`).
   * Zéro blocage réseau : l'utilisateur crée, modifie et consulte instantanément sans attendre de connexion internet.

2. **Pilier 2 : Moteur de Réplication (Sync Engine)**
   * **Idempotence garantie** : chaque opération locale possède un `idempotency_key` unique ; les doublons sont automatiquement ignorés côté serveur.
   * **Anti-LWW (Livre de comptes Ledger immuable)** : les flux financiers (`transactions`, `debt_payments`) ne sont jamais écrasés par un "Last-Write-Wins" simpliste ; ils sont enregistrés comme des événements combinés.
   * **LWW pour les métadonnées mutables** : les catégories, libellés de tâches et carnets de contacts utilisent l'horodatage et la version pour trancher en cas de conflit.
   * **Echo Cancellation** : lors du `GET /sync/pull`, le serveur filtre les opérations générées par le terminal demandeur (`deviceId != clientDeviceId`).
   * **Dead Letter Queue (DLQ)** : les opérations en échec prolongé passent en état `BLOCKED` pour intervention explicite sans perte silencieuse.

3. **Pilier 3 : Coffre-fort de Sauvegardes (.quotidien)**
   * Fichiers d'archive chiffrés avec enveloppe binaire V2 (contrôle de somme SHA-256 avant déchiffrement).
   * Restauration non destructive : création d'un instantané de sécurité avant remplacement, validation dans un bac à sable mémoire, et swap transactionnel SQLite.

---

## 5. Cartographie des Modules Backend (`src/features/`)

### 5.1 `auth` — Authentification & Sécurité
* `POST /api/v1/auth/register` : Inscription d'un nouvel utilisateur avec hash bcrypt.
* `POST /api/v1/auth/login` : Connexion, émission d'un Access Token JWT et d'un Refresh Token.
* `POST /api/v1/auth/refresh` : Renouvellement transparent des tokens avec rotation de session.
* `POST /api/v1/auth/logout` : Révocation de la session en base.
* `GET /api/v1/auth/me` : Profil de l'utilisateur connecté via `@CurrentUser()`.

### 5.2 `devices` — Gestion des Terminaux Mobiles
* `POST /api/v1/devices/register` : Enregistrement ou mise à jour d'un terminal (UUID, nom, modèle, OS, appVersion).
* `GET /api/v1/devices` : Liste des appareils synchronisés pour le compte.
* `PATCH /api/v1/devices/:id/push-token` : Mise à jour du token FCM / APNs pour les notifications.

### 5.3 `sync` — Moteur de Synchronisation Offline-First
* `POST /api/v1/sync/push` : Ingestion par lot d'opérations locales avec validation d'idempotence et routage Ledger / LWW.
* `GET /api/v1/sync/pull` : Récupération différentielle des changements distants depuis un curseur séquentiel (`cursor`), avec filtrage d'écho.

### 5.4 `far` — Finance, Comptes & Dépenses
* `GET /api/v1/far/accounts` & `POST /api/v1/far/accounts` : Comptes bancaires, espèces, épargne, mobile money.
* `GET /api/v1/far/categories` & `POST /api/v1/far/categories` : Catégories hiérarchiques et icônes.
* `GET /api/v1/far/transactions` & `POST /api/v1/far/transactions` : Transactions financières (Dépenses, Revenus, Transferts).
* `GET /api/v1/far/budgets` & `POST /api/v1/far/budgets` : Budgets périodiques et seuils d'alerte.
* `GET /api/v1/far/analytics/summary` : Synthèse financière calculée (revenus, dépenses, épargne nette).

### 5.5 `debt` — Dettes & Créances
* `GET /api/v1/debt/persons` & `POST /api/v1/debt/persons` : Carnet de contacts débiteurs/créanciers.
* `GET /api/v1/debt/items` & `POST /api/v1/debt/items` : Suivi des créances (`LENT`) et dettes (`BORROWED`).
* `POST /api/v1/debt/payments` : Enregistrement immuable des tranches de remboursement.
* `GET /api/v1/debt/summary` : Balance nette globale (ce que l'on me doit vs ce que je dois).

### 5.6 `task` — Tâches, Listes & To-Do
* `GET /api/v1/task/lists` & `POST /api/v1/task/lists` : Dossiers et listes de tâches personnalisées.
* `GET /api/v1/task/items` & `POST /api/v1/task/items` : Tâches avec priorités, échéances et récurrences.
* `PATCH /api/v1/task/items/:id/status` : Changement d'état (terminée / en cours).
* `POST /api/v1/task/subtasks` & `PATCH /api/v1/task/subtasks/:id` : Checklists et sous-tâches.
* `POST /api/v1/task/reminders` : Rappels programmés.

### 5.7 `backups` — Coffre-fort de Sauvegardes Cloud
* `POST /api/v1/backups/metadata` : Dépôt et traçabilité d'une archive `.quotidien` avec somme SHA-256.
* `GET /api/v1/backups` : Historique des sauvegardes disponibles pour restauration.
* `GET /api/v1/backups/:id` : Détails et validation d'intégrité d'une sauvegarde.

---

## 6. Guide de Connexion de l'Application Flutter

1. **Configuration de l'URL dans Flutter** (`quotidien/lib/core/constants/app_constants.dart`) :
   ```dart
   static const String apiBaseUrl = 'http://localhost:3005/api/v1';
   ```
2. **Résolution automatique pour l'émulateur Android** :
   * `ApiClient` convertit automatiquement `localhost` en `10.0.2.2` lorsqu'il s'exécute sur Android.
3. **Tester les endpoints en temps réel** :
   * Ouvrez votre navigateur sur : **[http://localhost:3005/api/docs](http://localhost:3005/api/docs)**
   * Utilisez le bouton "Authorize" pour insérer un token JWT et exécuter des requêtes interactives.
