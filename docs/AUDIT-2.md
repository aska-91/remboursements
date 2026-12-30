# Audit 2 / Second audit — « Mes dépenses » (au 30/12/2026)

Réalisé par un relecteur indépendant (lecture de `src/`, scripts jetables, 338 tests) puis vérifié dans le code. / Done by an independent reviewer, then checked in the code.

## Corrigé dans cette version / Fixed in this version
| Constat | Correction |
|---|---|
| M3 — demande remboursée mais jamais « envoyée » redevenait « En retard » (alerte, notification, agenda) | `requestPending` / `allLinesSettled` (`src/domain/status.ts`) : plus d'alerte ni de retard quand toutes les lignes sont réglées |
| M4 — retour refusé par l'enseigne : alerte sans fin, non archivable | un retour dont toutes les lignes sont refusées est « refusé » (archivable), sans alerte ni agenda |
| M7 — une sauvegarde réelle importée dans la démo échappait au verrou et à l'effacement | l'import dans la démo n'accepte que ses propres fichiers |
| M8 — budget et récurrence : un clic à côté perdait la saisie | boîtes de dialogue larges (le fond ne les ferme plus) |
| M9 — messages d'erreur trop brefs (2,8 s) | durée proportionnelle à la longueur (jusqu'à 12 s) |
| `parseAmount("0,125")` = 125 € | refusé |
| Recherche : apostrophe courbe, espaces multiples | normalisés |
| Démo : cas absents (demandes envoyées, versements cumulés, notes, archives refusée/annulée, hebdomadaire, trimestrielle, campagnes, dépenses futures, 15 mois d'historique) | ajoutés (~275 dépenses) |
| Graphiques : lecteurs d'écran (rôles) et débordement horizontal du tableau caché | corrigés, axe vérifié clair/sombre en EN et FR |

## Corrigé ensuite (PR intégrité des données) / Fixed next
1. **E1** les champs inconnus d'une dépense ou d'une ligne sont conservés à la lecture (`unknownFields`) : une ancienne fenêtre ne les efface plus. Le format reste « version 3 » ; à chaque nouveau champ, une ancienne fenêtre déjà déployée avant ce correctif peut encore l'effacer une fois.
2. **E2** l'enregistrement automatique lit et fusionne le fichier avant de l'écraser (démarrage et reprise) ; un fichier illisible n'est pas touché (état « erreur »).
3. **M1** horodatages bornés, montants positifs et bornés, `Object.hasOwn`, clés dangereuses ignorées, écran de secours (`ErrorBoundary`) avec copie brute des données (`src/storage/rescue.ts`).
4. **M2** `onBlocking` sur la base réelle : une fenêtre ancienne se ferme et recharge.

Limites connues de ce correctif (relecture) / Known limits: E1 ne protège que les champs ajoutés aux dépenses et aux lignes ; une **nouvelle catégorie, source, fréquence**, un champ ajouté au journal, aux récurrences ou aux budgets, ou une clé ajoutée à la racine du fichier, est encore ramené à une valeur connue par une ancienne fenêtre : à traiter (ou à faire passer par une montée de `version`) avant d'en ajouter. Si la fenêtre rechargée après une montée de base reçoit encore l'ancien code, l'application démarre en mémoire (bandeau d'avertissement).

## Ouvert, à traiter ensuite / Still open (by priority)
1. M5 archive rouverte ; dépense du quotidien absente de « En cours » ; focus après le menu ; `aria-live` sur toute la liste ; formulaire ouvert sur Santé.
2. Rendu sans limite (50 par 50) ; campagne dans l'historique et les CSV ; CSP ; contrastes des bordures de champs.
3. Finitions : espaces insécables dans `formatMoney` et le journal, « de la Sécurité sociale », vocabulaire.

## Vérifié correct / Checked
Aucun appel réseau tiers, aucun `innerHTML`, calculs en centimes, fuseau Paris 2025-2028, aller-retour JSON identique, formules CSV neutralisées, notification limitée à des nombres, rien lu avant le code, tableau ou liste équivalente pour chaque graphique, performance (5 000 dépenses : ~10 ms par calcul).
