# Mes dépenses (suivi des dépenses et des remboursements attendus)

## Objectif
Application personnelle pour **noter chaque dépense dès qu'elle est faite** (date, note, catégorie, montant, à qui elle est destinée), **suivre le remboursement attendu quand il y en a un** (facultatif, total ou partiel) et **suivre une catégorie en direct** (sommes, évolution, budget) sans attendre le relevé bancaire. Elle ne lit aucun compte bancaire. La classification saisie ici sert ensuite à classer les dépenses dans l'outil précédent (analyse du relevé bancaire) : d'où l'export de la liste classée. Historique complet. Cas de remboursement principaux :
- **Santé** : consultation (généraliste, spécialiste), pharmacie, dentiste/optique, examens. Remboursement par la Sécurité sociale et/ou la mutuelle.
- **Shopping** : article acheté puis retourné, remboursement par l'enseigne (carte, avoir ou bon d'achat).

**Familles** (six) : Santé (types fixes : médecin généraliste, médecin spécialiste, pharmacie, dentiste / optique, examens / analyses, kinésithérapie, mutuelle (cotisation) ; praticien facultatif), Achats (« Achat » gardé ou « Achat à retourner » avec les étapes de retour ; classés par **enseigne**, obligatoire seulement pour un retour), Voyages (subventions attendues : source « Subvention », à 30 jours), Famille, Courses, Autre. Toutes sauf Santé ont une **sous-catégorie libre facultative** avec des suggestions prêtes (voyage : transport, hébergement, restauration sur place, déménagement, location de véhicule, carburant, péages…) ; toutes ont un champ **« Pour »** (bénéficiaire, libre, regroupé sans casse ni accents). Le choix se fait à la saisie d'une dépense.

**Remboursement facultatif** : seules les dépenses de santé (sauf la cotisation de mutuelle) et les retours démarrent avec des lignes ; les autres n'en ont aucune. Une dépense sans ligne ni demande à envoyer a l'état **« sans remboursement »** (`no_refund`) : terminée côté remboursement (vue « Terminées », archivable), jamais « en cours ». C'est la seule différence assumée avec le prototype.

Usage pour une seule personne pour l'instant (pas de partage). Doit fonctionner aussi bien sur Android que sur ordinateur (mise en page adaptative, tactile et clavier/souris).

**Langues** : interface **bilingue anglais / français**, au choix de l'utilisateur (sélecteur dans l'en-tête, choix mémorisé ; par défaut la langue de l'appareil). Tous les textes sont dans `src/ui/strings.en.ts` et `src/ui/strings.fr.ts` (mêmes clés, vérifiées par TypeScript) ; lire `strings.x` au moment du rendu, jamais dans une constante de module. Les nouvelles entrées du journal sont écrites dans la langue active (`src/domain/messages.ts`). Code, noms et messages de commit en anglais. Les échanges avec l'utilisateur restent en **français**.

**Formats** : dates JJ/MM/AAAA ; montants `€12.50` en anglais, `12,50 €` en français ; « Sécurité sociale » et « Mutuelle » gardent leur nom français ; export CSV avec séparateur `;`.

## Point de départ
`prototype/index.html` est un prototype fonctionnel en un seul fichier (HTML, CSS, JS sans dépendance). Il sert de référence pour le comportement et le design. Reprendre ses règles métier telles quelles, puis structurer le code proprement.

## Modèle de données
**Dépense (claim)** : id, date, libellé, catégorie (gp, specialist, pharmacy, dental_optical, lab_tests, physio, insurance = famille Santé ; purchase, item_return = Achats ; travel, family, groceries, other ; la famille se déduit de la catégorie, `groupOf`), enseigne (achats ; obligatoire seulement pour « achat à retourner », regroupée sans tenir compte de la casse ni des accents), praticien (santé, facultatif, libre, regroupé sans tenir compte de la casse ni des accents), sous-catégorie libre (toutes familles sauf Santé), bénéficiaire (`beneficiary`, toutes familles), montant avancé, référence, notes, archivée (bool), issue (vide ou « annulée »), mod (horodatage de dernière modification), journal.
- Champs shopping : date limite de retour, date de retour effectif, n° de suivi, mode de remboursement (moyen de paiement, avoir/bon d'achat, autre).
- Champs santé : « demande à envoyer moi-même » (bool), date limite pour réclamer (proposée à date + 2 ans, à vérifier selon le contrat), date d'envoi.
- Journal : liste d'événements {horodatage, texte}, jamais supprimés.

**Ligne de remboursement attendu (item)** : source (Sécurité sociale, Mutuelle, Enseigne, Autre), montant attendu, date prévue, montant reçu (cumulé), date de réception, classé en reste à charge (bool), refusé (bool) + motif, date de dernière relance.

## Règles métier
- **État d'une ligne** : refusé ; reçu (reçu >= attendu) ; écart (reçu < attendu, non classé) ; reste à charge (écart classé) ; en retard (non reçu, date prévue passée) ; en attente. Pour un retour d'article non encore retourné, la ligne reste « en attente » et n'est jamais en retard.
- **État d'une dépense** : annulée ; à retourner (shopping non retourné, « en retard » si la date limite est passée) ; en retard (ligne en retard, ou délai de réclamation dépassé) ; écart à relancer ; demande à envoyer ; partiel ; en attente ; reçu (toutes lignes closes sans refus) ; refusé.
- **Reste à recevoir** = lignes en attente ou en retard (montant attendu) + écarts (montant manquant).
- **Reste à charge prévu** = avancé − reçu − reste à recevoir (hors dépenses annulées).
- **Aucune suppression directe** : on archive (seulement une dépense terminée, refusée ou annulée) ou on annule avec une raison. La suppression définitive n'est possible que depuis les archives, avec confirmation.
- Réception partielle : proposer de classer le manque en reste à charge ou de le laisser à relancer. Versements complémentaires cumulés.
- Marquer un article retourné : fixer par défaut la date de remboursement attendue à date de retour + 14 jours (modifiable).
- Chaque action (création, modification, réception, relance, refus, retour, envoi, archivage, annulation, note) ajoute une entrée au journal.

## Écrans et fonctions
1. **Synthèse** : reste à recevoir, nombre d'éléments à traiter, déjà reçu, reste à charge, répartition par source.
2. **À traiter** : retours à expédier (alerte à 7 jours), demandes à envoyer (alerte à 30 jours), lignes en retard, écarts, avec actions directes.
3. **Liste** filtrable : En cours, À relancer, Terminées, Refusées/annulées, Archives, Tous ; recherche libre (y compris dans le journal) ; filtre par catégorie. Tri : urgence d'abord, puis prochaine date prévue.
4. **Carte de dépense** : statut, montants, étapes shopping (à retourner, retourné, remboursement), ligne de demande santé, lignes de remboursement avec actions, historique repliable.
5. **Formulaire** d'ajout et de modification, avec lignes pré-remplies (Sécurité sociale + Mutuelle, ou Enseigne pour un retour).
6. **Bilan par année** : dépenses, avancé, reçu, à recevoir, reste à charge.
7. **Historique** : par famille, type de soin, praticien, enseigne ou sous-catégorie, sur une période (ce mois-ci, mois dernier, cette année, année dernière, depuis toujours, dates libres, selon la date de la dépense). Totaux (avancé, remboursé, à recevoir, reste à charge), répartitions (santé : par type de soin et par praticien ; achats : par enseigne et par sous-catégorie ; autre : par sous-catégorie ; tout : par famille), **graphique mois par mois** (SVG, barres empilées reste à charge / reste à recevoir / remboursé, mois sans dépense inclus, 36 derniers mois, tableau équivalent pour les lecteurs d'écran, `src/ui/MonthlyChart.tsx`) et chronologie datée regroupée par mois. Les dépenses annulées ne sont pas comptées. Impression / PDF (feuille de style d'impression) et export CSV de ce qui est affiché.
8. **Mode démonstration** : base séparée (`refund-tracker-demo`) remplie d'une trentaine de dépenses d'exemple couvrant tous les statuts et toutes les alertes (`src/demo/`), dates relatives à aujourd'hui, textes dans la langue active. Le mode vit dans l'onglet (sessionStorage) : l'adresse `?demo` l'ouvre, « Quitter la démonstration » supprime ses données et revient aux données réelles, qui ne sont jamais touchées. Pas d'enregistrement automatique en fichier ni d'effacement en démo.
9. **Rappel de sauvegarde** (`src/domain/reminder.ts`) : bandeau si les données n'ont jamais été exportées (données vieilles de 7 jours) ou si des modifications de plus de 14 jours ne sont pas dans la dernière sauvegarde complète ; « me le rappeler dans une semaine » ; jamais en démo ni quand l'enregistrement automatique dans un fichier est actif ; seul l'export JSON complet compte (pas le CSV). Les deux dates sont dans localStorage (`src/storage/backupState.ts`) et sont effacées avec « Effacer toutes mes données ».
10. **Dupliquer** une dépense et **pré-remplissage** : quitter le champ libellé d'une nouvelle dépense avec le libellé exact d'une dépense précédente (sans tenir compte de la casse ni des accents) reprend type, enseigne, montant et lignes (rien n'est écrasé si quelque chose est déjà saisi) ; mêmes règles pour le bouton « Dupliquer » (`copyInput` dans `src/domain/actions.ts` : nouvelle date, rien de reçu, envoyé ni retourné).
11. **Sauvegarde** : export de la **liste classée** (une ligne datée par dépense avec famille, type, sous-catégorie, « Pour », montants, statut), export CSV (une ligne par remboursement, journal inclus), export JSON complet, import JSON par fusion sans perte (la version la plus récente gagne, suppressions suivies), **effacer toutes mes données** (confirmation ; arrête l'enregistrement automatique sans modifier le fichier ; les autres fenêtres ouvertes se rechargent ; les données de l'ancien prototype ne sont pas réimportées).
12. **Verrouillage par code** (simple, `src/lock/lock.ts`, `src/ui/{LockScreen,useLock}.ts*`, `src/ui/dialogs/LockDialog.tsx`) : code de 4 à 64 caractères, seule une empreinte salée (PBKDF2-SHA-256) est gardée dans localStorage (`refund-tracker-lock`). Verrouillé = rechargement de la page : au démarrage rien n'est lu dans IndexedDB tant que le code n'est pas saisi ; l'état « déverrouillé » n'existe qu'en mémoire. Délai croissant après 3 essais ratés (5 s, 30 s, 5 min, conservé après rechargement) ; verrouillage automatique après 1/5/15/30 min sans utilisation ou en arrière-plan, ou à la demande (« Verrouiller ») ; « Code oublié ? » = tout effacer (confirmation). Jamais en démo. Ne chiffre pas les données (le dit l'interface) : les sauvegardes et la copie automatique restent lisibles.

## À ajouter ensuite (par ordre de priorité)
Généralisation « Mes dépenses » (décidée avec l'utilisateur), en plusieurs PR :
1. *(fait)* Familles Voyages / Famille / Courses, remboursement facultatif, « Pour » (bénéficiaire), export de la liste classée, renommage.
2. *(fait)* **Budgets et alertes** (`src/domain/budget.ts`, `src/ui/BudgetsView.tsx`) : budget **mensuel par famille** (ou toutes) et budget **par campagne ou voyage** (champ libre « Campagne ou voyage » sur la dépense, `project`, regroupé sans casse ni accents, toutes familles sauf Santé). Ce qui compte est le **reste à charge** (payé − reçu − reste à recevoir, jamais négatif par dépense, annulées ignorées) ; « près de la limite » dès 80 %, « dépassée » au-delà ; panneau d'alerte dans le suivi et onglet **Budgets**. Un budget par famille et par campagne (réenregistrer remplace la limite). Stockés sous leur propre clé (`budgets`, IndexedDB `meta`) pour qu'une ancienne fenêtre ne les efface pas ; fusion par `mod` le plus récent, suppression suivie dans `deleted`, présents dans l'export JSON complet. Pas encore dans les exports CSV.
3. *(fait)* **Dépenses récurrentes** (`src/domain/recurring.ts`, `src/ui/RecurringView.tsx`) : un modèle (description, famille et type, montant, fréquence hebdomadaire / mensuelle / trimestrielle / annuelle, première date, dernière date facultative, pause, « Pour », sous-catégorie, campagne) crée automatiquement des dépenses ordinaires à leurs dates, au démarrage et à chaque changement de jour (`generateDue`). Identifiant fixe `rec:<modèle>:<date>` : deux fenêtres ou appareils ne créent jamais deux fois la même ; jamais recréée si archivée, annulée ou supprimée pour de bon ; `mod` de la dépense créée = sa date (une fenêtre qui n'a pas vu une suppression ne peut pas la ressusciter) ; un champ `from` empêche de rejouer le passé : changer la première date ou la fréquence d'un modèle qui a déjà créé des dépenses, ou reprendre après une pause, ne crée que des dates postérieures ; aucune ligne de remboursement n'est créée (le montant attendu est inconnu) ; supprimer un modèle garde les dépenses créées. Le jour du mois est conservé (raccourci dans les mois courts), les dates passées sont créées tout de suite (en un passage, au plus les 400 plus récentes ; le formulaire annonce le nombre et demande confirmation au-delà de 12). Stockés sous leur propre clé (`recurring`, IndexedDB `meta`), fusion par `mod`, suppression suivie dans `deleted`, dans l'export JSON complet (pas dans les CSV). Jamais de génération tant que l'application est verrouillée.
4. *(fait)* **Vue « En direct »** (`src/domain/live.ts`, `src/ui/LiveView.tsx`) : par famille (ou toutes, Courses par défaut), le mois en cours jusqu'à aujourd'hui — payé, reste à charge, comparaison avec les **mêmes jours du mois dernier** (en %) et le mois dernier entier, budget mensuel de la famille avec sa progression, **cumul jour par jour** (SVG, ce mois-ci contre le mois dernier, tableau équivalent pour les lecteurs d'écran), répartition par sous-catégorie (par type de soin pour la Santé), cinq dernières dépenses. **Saisie rapide** (toutes familles sauf Santé et « toutes ») : montant, puces de sous-catégories (déjà utilisées puis suggestions), description et « Pour » facultatifs, date du jour, aucune ligne de remboursement ; le champ montant se vide et reprend le focus pour la suivante (`quickClaim`). Les dépenses datées après aujourd'hui ne comptent pas dans le mois en cours de cette vue.
5. Rappels (notification ou e-mail hebdomadaire) pour les éléments à traiter.
6. Pièces à fournir par dépense (feuille de soins, ordonnance, facture, preuve de retour), avec case « envoyée » et pièces jointes (photos, PDF).
7. Rapprochement avec un relevé bancaire (import CSV) pour pointer les remboursements reçus.
8. Dépassements d'honoraires : reste à charge prévu comparé au reste à charge réel.

## Contraintes techniques souhaitées
- Application web installable sur téléphone (PWA), qui fonctionne hors ligne.
- Données stockées en local sur l'appareil par défaut (IndexedDB), avec sauvegarde/export simple. Prévoir une couche de stockage remplaçable pour ajouter plus tard une synchronisation entre appareils.
- Pas de compte ni de service tiers au départ. Aucune donnée de santé envoyée à un serveur sans accord explicite.
- Accessible (clavier, contrastes, thème clair et sombre), mobile d'abord.
- Tests unitaires sur les règles métier (états, montants, fusion de données), dates calculées en fuseau Europe/Paris.

## Pile et structure (validées)
TypeScript strict, Vite, Preact, IndexedDB (`idb`), vite-plugin-pwa, Vitest, Playwright pour vérifier les rendus téléphone (390 px) et ordinateur (1280 px).
- `src/domain/` : règles métier pures (aucune dépendance au DOM ni au stockage), couvertes par les tests dans `tests/`. `report.ts` : filtres, totaux, répartition et regroupement par mois de l'historique.
- `src/storage/` : interface de stockage remplaçable + implémentation IndexedDB ; `fileMirror.ts` recopie automatiquement les données dans un fichier choisi par l'utilisateur (File System Access API, Chrome/Edge sur ordinateur), IndexedDB restant la source principale.
- `src/export/` : CSV et JSON.
- `src/ui/` : écrans Preact, `strings.ts`, styles.
- Les tests tournent dans un fuseau éloigné de Paris (`TZ=Pacific/Auckland`) pour détecter toute dépendance au fuseau de la machine.

Déploiement : GitHub Pages via `.github/workflows/deploy.yml` à chaque mise à jour de `main` ; les pull requests lancent les tests (`checks.yml`).

Commandes : `npm run dev`, `npm test` (règles métier, Vitest), `npm run test:e2e` (navigateur, Playwright : téléphone 390 px et ordinateur 1280 px, sur le build de production), `npm run build`.

## Pour démarrer
1. Lire `prototype/index.html` et résumer les règles métier en tests.
2. Proposer une structure de projet et une pile technique simples avant de coder (par défaut : TypeScript, Vite, framework léger, IndexedDB).
3. Migrer le prototype par étapes, en gardant le comportement identique, puis ajouter la liste « À ajouter ensuite ».
