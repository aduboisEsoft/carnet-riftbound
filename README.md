# Carnet Riftbound

Petite application web installable (PWA) pour progresser à Riftbound :

- **Journal** des parties : deck, légende adverse, résultat, ordre de jeu, cause de défaite, cartes mortes, leçon.
- **Statistiques** : taux de victoire global, sur 20 parties, en 1er/2e, par matchup, causes de défaite.
- **Compétence du moment** et **règles de jeu** personnelles.
- **Probabilités** de pioche (loi hypergéométrique).
- **Checklists** : mulligan, après-partie, bilans, tournoi.

## Données et synchro

Les données sont stockées dans le navigateur (`localStorage`). La synchro entre appareils est optionnelle :
connexion par e-mail (lien ou code, sans mot de passe) à un compte [Supabase](https://supabase.com).

- Schéma : [`supabase/schema.sql`](supabase/schema.sql), à exécuter dans le SQL Editor du projet.
  Une ligne par entrée (`entries`), protégée par RLS : chaque utilisateur ne voit que ses lignes.
- Fusion entrée par entrée : la modification la plus récente gagne (`updated_at` côté client),
  les suppressions sont conservées comme marqueurs. La fonction `push_entries` n'écrase jamais une version plus récente.
- Synchro incrémentale sur `synced_at` (horodatage serveur), envoi des seules entrées modifiées localement.
- La clé `sb_publishable_…` dans `app.js` est publique par conception ; la sécurité repose sur les règles RLS.

## Lancer en local

Aucun build : servir le dossier avec n'importe quel serveur statique, par exemple

```powershell
npx http-server . -p 8765
```

Le service worker (mode hors ligne) ne fonctionne qu'en `http://localhost` ou en HTTPS.
