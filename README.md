# authentication-service

Connexion des utilisateurs (Better Auth, Google) et émission du JWT de 5 minutes (EdDSA) que l'api-gateway vérifie via `/api/auth/jwks`. Le JWT porte `sub`, `email` et `role` (`direction`, `finance`, `tech`, `dpo`, `collaborateur` par défaut). Joignable uniquement via la gateway sous `/api/auth/*`.

## Lancer

```bash
npm ci
npm run build && npm run db:migrate && npm run db:seed   # schéma + comptes de démo
npm run dev
npm test
```

## Variables

| Variable | Rôle | Défaut |
|---|---|---|
| `DATABASE_URL` | PostgreSQL (utilisateurs, sessions, clés JWKS chiffrées) | requis |
| `BETTER_AUTH_SECRET` | Secret de signature et de chiffrement (32 car. min.) | requis |
| `BETTER_AUTH_URL` / `FRONTEND_URL` | Origine publique (émetteur du JWT) et origine du front | requis |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | OAuth Google | requis |
| `JWT_AUDIENCE` | Audience du JWT | `cortex-api` |

## Comptes de démo

`npm run db:seed` crée Alexandre (direction), Claire (finance), Thomas et Marc (tech), Camille (dpo).

Chemins Better Auth désactivés : `/get-access-token`, `/refresh-token`, `/account-info`.
