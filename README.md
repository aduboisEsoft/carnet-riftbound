# Carnet Riftbound

Petite application web installable (PWA) pour progresser à Riftbound :

- **Journal** des parties : deck, légende adverse, résultat, ordre de jeu, cause de défaite, cartes mortes, leçon.
- **Statistiques** : taux de victoire global, sur 20 parties, en 1er/2e, par matchup, causes de défaite.
- **Compétence du moment** et **règles de jeu** personnelles.
- **Probabilités** de pioche (loi hypergéométrique).
- **Checklists** : mulligan, après-partie, bilans, tournoi.

## Données et synchro

Les données sont stockées dans le navigateur (`localStorage`). La synchro entre appareils est optionnelle :
un jeton GitHub *classic* avec le seul droit `gist`, saisi dans l'onglet Réglages de chaque appareil.
L'application crée (ou retrouve) un Gist privé contenant `carnet-riftbound.json` et fusionne les données
entrée par entrée (la modification la plus récente gagne, les suppressions sont conservées comme marqueurs).

## Lancer en local

Aucun build : servir le dossier avec n'importe quel serveur statique, par exemple

```powershell
npx http-server . -p 8765
```

Le service worker (mode hors ligne) ne fonctionne qu'en `http://localhost` ou en HTTPS.
