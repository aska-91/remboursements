# Audit complet / Full audit — « Mes dépenses » / "My expenses"

Date : 2026-12-29 · Base : `main` après la PR #9 · Branche : `audit/full-review`

Périmètre / Scope : application réelle **et mode démonstration**, textes **français et anglais**, code et règles métier, accessibilité, confidentialité, sécurité. Méthode : relecture intégrale du code, 229→232 tests unitaires, 216 tests navigateur (téléphone 390 px et ordinateur 1280 px), captures d'écran FR/EN clair/sombre, vérifications automatiques d'accessibilité (axe) en français, et une relecture indépendante par un second modèle (Opus), dont les constats ont été **vérifiés dans le code avant correction**.

---

## 1. Ce qui est bon / What is fine

| FR | EN |
|---|---|
| Aucun appel réseau, aucune statistique, aucune police ou CDN externe : les données de santé ne quittent pas l'appareil. | No network call, analytics, external font or CDN: health data never leaves the device. |
| Mêmes clés de texte en FR et EN (vérifié par TypeScript) ; aucun texte visible en dur dans les écrans. | Same text keys in FR and EN (enforced by TypeScript); no hard-coded visible text in screens. |
| Démo : base séparée, pas d'enregistrement automatique, pas d'effacement, pas de verrou ; exports marqués « démo » et refusés à l'import normal ; 10 statuts et 12 alertes présents dans les deux langues. | Demo: separate database, no auto-save, erase or lock; exports are marked "demo" and refused by the normal import; all 10 statuses and 12 alerts in both languages. |
| Exports CSV : les cellules commençant par `= + - @` sont neutralisées (injection de formule). | CSV exports neutralise cells starting with `= + - @` (formula injection). |
| Statuts, totaux, reste à charge, annulations, fusion/suppressions, dates Europe/Paris : cohérents. | Statuses, totals, out-of-pocket, cancellations, merge/deletions, Paris dates: consistent. |
| Contrastes ≥ 4,8:1 (clair et sombre) ; aucune violation axe sur la liste, l'historique, les formulaires et le verrou. | Contrast ≥ 4.8:1 (light and dark); no axe violation on list, history, forms and lock screen. |
| Verrou : seule une empreinte salée est conservée ; l'interface dit honnêtement qu'il ne chiffre pas. | Lock: only a salted hash is kept; the UI honestly says it does not encrypt. |

## 2. Corrigé dans cette PR / Fixed in this PR

### Textes / Wording
| FR | EN |
|---|---|
| Slogan réécrit ; « Défaire » (annuler une réception) ≠ « Annuler » (fermer) ; « Payé » à la place de « Avancé » pour les dépenses sans remboursement ; filtre « Toutes ». | Tagline rewritten; "Défaire" (undo a receipt) vs "Annuler" (close); "Payé" instead of "Avancé" for no-refund expenses; filter "Toutes". |
| Typographie française : espaces insécables avant `: ; ? !` et dans « … » (garde-fou par test). | French typography: non-breaking spaces before `: ; ? !` and inside « … » (guarded by a test). |
| Mentions « soins / mutuelle » seulement pour la Santé ; texte neutre pour Voyages/Autre. | "Care / mutuelle" hints only for Health; neutral text for Travel/Other. |
| Singulier correct : « Afficher l'autre », « Fusionner la dépense », « modifiez-le ». | Correct singular: "Show the other one", "edit it". |
| Noms de fichiers : `my-expenses-…` / `mes-depenses-…` ; description de l'application ; texte d'effacement honnête sur la copie automatique. | File names `my-expenses-…` / `mes-depenses-…`; app description; honest erase text about the automatic copy. |

### Fonctionnel / Functional
| FR | EN |
|---|---|
| Le formulaire ne se ferme plus (et ne perd plus la saisie) si l'on clique sur sa barre de défilement ou à côté. | The form no longer closes (losing the entry) when its scrollbar or the backdrop is clicked. |
| Menu Sauvegarde : ne déborde plus de l'écran sur téléphone. | Backup menu no longer overflows the screen on phones. |
| Changer le type de soin garde les montants saisis ; changer de famille avec « demande à envoyer » garde une ligne ou retire la case ; un retour redevenu achat perd sa ligne Enseigne non reçue. | Changing the type of care keeps typed amounts; changing family with "claim to send" keeps a line or drops the box; a return turned into a kept purchase loses its unreceived Retailer line. |
| Dates aberrantes (ex. 0026, 9999) refusées ; boucle du graphique bornée. | Absurd dates (e.g. 0026, 9999) refused; chart loop bounded. |
| Recherche insensible aux accents (« lea » trouve « Léa »). | Accent-insensitive search ("lea" finds "Léa"). |
| Une sauvegarde d'une version plus récente est refusée au lieu d'être mal lue. | A backup from a newer version is refused instead of misread. |
| « Effacer toutes mes données » supprime aussi la copie lisible de l'ancien prototype. | "Erase all my data" also removes the prototype's readable copy. |
| Écran d'erreur avec « Réessayer » si le stockage ne s'ouvre pas (au lieu de « Chargement… » sans fin). | Error screen with "Try again" if storage cannot be opened (instead of endless "Loading…"). |
| Un fichier de démonstration choisi pour l'enregistrement automatique n'est plus fusionné dans les vraies données. | A demo file chosen for auto-save is no longer merged into real data. |
| Démo : champ « Pour » réparti (Moi, Léa, Toute la famille) ; le vétérinaire est remboursé par « Autre » ; commentaire d'en-tête corrigé. | Demo: "For" spread (Me, Léa, Whole family); the vet is refunded by "Other"; header comment fixed. |
| Tests ajoutés : typographie FR, dates, recherche, version, scrollbar, saisie conservée, accessibilité du démo FR. | Tests added: FR typography, dates, search, version, scrollbar, kept entries, FR demo accessibility. |

## 3. À traiter ensuite / Still open (not changed here)

**Élevé / High**
- **Enregistrement automatique : choisir un fichier existant peut le vider** (la boîte « Enregistrer sous » tronque le fichier avant que l'application le lise, d'après la spécification et Chromium ; non reproduit avec un vrai sélecteur). Le texte d'effacement ne promet plus un retour automatique ; correction technique prévue (sélecteur « Ouvrir » + permission d'écriture). En attendant : passer par « Importer une sauvegarde ».
  *Auto-save: choosing an existing file may empty it (the save picker truncates the file before the app reads it; not reproduced with a real picker). The erase text no longer promises an automatic comeback; a proper fix (open picker + write permission) is planned. Meanwhile use "Import a backup".*

**Moyen / Medium**
- Réouvrir une dépense archivée (ajout d'une ligne, « Défaire ») la laisse archivée alors qu'elle redevient à suivre. *Reopening an archived expense leaves it archived although it needs follow-up.*
- Une dépense du quotidien (Courses, achat gardé) disparaît de « En cours » après l'enregistrement : voulu, mais déroutant ; envisager d'ouvrir la vue « Tous » après l'ajout. *Everyday expenses vanish from "In progress" after saving: intended but confusing; consider opening "All" after adding.*
- Une ancienne fenêtre de l'application restée ouverte pendant une mise à jour peut effacer les nouveaux champs ; à traiter **avant** les budgets (conserver les champs inconnus, n'écrire que les enregistrements modifiés). *An old window left open during an update can strip new fields; to fix before budgets (keep unknown fields, write only changed records).*
- Le focus se perd après un dialogue ouvert depuis le menu Sauvegarde ; la liste entière est annoncée en direct aux lecteurs d'écran ; le formulaire s'ouvre encore sur Santé. *Focus lost after dialogs opened from the Backup menu; whole list is a live region; the form still opens on Health.*

**Faible / Low** : cibles tactiles de 34–36 px ; bordures de champs ≈ 1,3:1 ; `<legend>` « Remboursements attendus » mal rattachée ; CSV détaillé répétant le montant payé sur chaque ligne (somme double) ; pas de Content-Security-Policy ; stockage partagé avec les autres sites du même `*.github.io` ; l'auto-verrouillage ne se déclenche pas pendant que le formulaire est ouvert (non indiqué).

## 4. Constat sur les tests / Test note
Un test d'auto-verrouillage (`lock.spec.ts`, « locks by itself… ») échoue rarement quand toute la suite tourne en parallèle sous charge, et passe 10 fois sur 10 isolément : instabilité de minuterie du test, pas de l'application.
