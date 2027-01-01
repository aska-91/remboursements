# Audit 3 — « Mes dépenses » (main au 31/12/2026, après les PR 1 à 17)

Relecteur indépendant (lecture seule, scripts jetables) + vérifications propres. **[V]** vérifié en exécutant, **[L]** par lecture du code, **[LV]** relu par moi dans le code après le rapport.
*English summary: no critical issue; 3 high (amount typed with a comma can be saved ×100 in an English browser, "Resume" can mask an unreadable file, merging two devices can drop a received payment); 14 medium; fixes proposed in priority order below.*

## Résumé
- **0 critique, 3 élevés, 14 moyens, 20 faibles, 6 améliorations.**
- Socle sain : tsc propre, 375 tests unitaires, 300 tests navigateur verts, aucune requête externe, aucune faille dans ce qui est livré (11 alertes `npm audit`, toutes dans les outils de construction ; `cross-spawn` critique surtout sous Windows).
- Rendu : 6 écrans × FR/EN × clair/sombre × 390/1280 px sans violation axe ni débordement horizontal (vérifié par moi).
- Les corrections de l'audit 2 tiennent, sauf deux trous (E2 « Reprendre », M1 bornes incomplètes).

## Corrigé (branche `fix/audit-3-a`)
| Constat | Correction | Tests |
|---|---|---|
| **U1** montant ×100 | champ texte `AmountField` + `parseTypedAmount` dans le formulaire, les lignes et la réception | `e2e/amounts.spec.ts` (EN et FR) |
| **Suppression** d'une dépense saisie par erreur (signalé par l'utilisateur, confirmé : seulement possible depuis les archives) | bouton « Supprimer » sur chaque carte, confirmation, suppression suivie | `actions.test.ts`, `e2e/app.spec.ts` |
| **D1** « Reprendre » masque un fichier illisible | l'état reste « erreur » et le fichier intact | `integrity.test.ts` |
| **D2** la fusion perd des actions | `mergeClaims.ts` : ligne par ligne, journaux réunis | `merge.test.ts` (dont 1 500 tirages) |
| **D3, D4, D7** | écran prévenu des ajouts lus dans le fichier ; rappel éteint seulement si tout est dans le fichier importé ; copie dans un fichier aussi sans IndexedDB | `integrity.test.ts`, `e2e/autosave.spec.ts`, `e2e/reminder-copy.spec.ts` |
| **U2** menu Sauvegarde inaccessible | feuille en bas de l'écran, défilante | `e2e/menu.spec.ts` |
| **S1, S2** verrouillage bloqué | verrouille aussi avec une fenêtre ouverte ; attente de l'enregistrement bornée | `lock.test.ts`, `e2e/lock.spec.ts`, `integrity.test.ts` |
| **R1, R2, R4** | terminé sans ligne ; état « montant à renseigner » ; sortie automatique des archives | `status.test.ts`, `actions.test.ts`, `e2e/rules.spec.ts` |
| **R3** reste à charge différent selon l'écran | une seule fonction `outOfPocket`, part « à venir » affichée | `outOfPocket.test.ts` (tous les écrans, exemple de l'audit) |
| **U3** saisie rapide invisible | dépenses courantes des 7 derniers jours dans « En cours » | `list.test.ts`, `e2e/live.spec.ts` |
| **R5, R6** | anneau sans `NaN` ; campagne reprise par le pré-remplissage | `e2e/rules.spec.ts`, `e2e/reminder-copy.spec.ts` |
| **U6, U7, U8, S6** | zone de message toujours présente ; Guide aligné sur l'interface ; espaces insécables à l'écran ; titre de page neutre à l'impression | `e2e/rules.spec.ts`, `guide.test.ts`, `i18n.test.ts`, `e2e/history.spec.ts` |

### Après la relecture de la PR 18
| Constat | Correction | Tests |
|---|---|---|
| Une note ou un envoi plus récent annulait une correction de montant, une annulation ou un retour | dates par partie (`stamps.ts`), reprises du journal pour les anciennes données | `merge.test.ts` |
| Réception corrigée à la baisse, réception annulée, ligne supprimée : l'ancienne valeur revenait | la dernière action sur la ligne gagne ; versements distincts additionnés ; dépense à vérifier nommée à l'import | `merge.test.ts`, `e2e/two-devices.spec.ts` |
| « 12€50 » et « 12 50 » lus 1 250 € | 12,50 € pour le premier, refus du second | `budget.test.ts`, `e2e/amounts.spec.ts` |
| Un disque muet bloquait la copie, même après changement de fichier | erreur signalée après 3 s, fichier précédent abandonné, « actif » seulement après écriture | `integrity.test.ts` |
| Focus perdu après suppression, tri lent, formulaire fermé sans explication, montants à renseigner oubliés | `focusNext.ts`, `list.ts`, `App.tsx`, `Overview.tsx` | `e2e/two-devices.spec.ts`, `e2e/rules.spec.ts` (tri : mesuré, sans test) |

### Après la deuxième relecture
| Constat | Correction | Tests |
|---|---|---|
| Données sans dates : une réception ou un refus marquait toutes les lignes, celui de l'autre appareil était perdu | la ligne de la source nommée dans le journal est datée (si plusieurs lignes ont cette source : celles qui montrent encore l'effet, sinon toutes) | `merge.test.ts` (nouvelles données, anciennes, mélange, 1 500 tirages au total exact) |
| Le même versement saisi à deux dates était compté deux fois | un même montant compte une fois ; pas de somme au-delà de l'attendu (le plus grand total reste) ; « à vérifier » | `merge.test.ts` |
| Un disque lent relançait la lecture ou l'écriture sans fin | rien n'est relancé : l'étape lente continue, l'état redevient « actif » à la fin | `integrity.test.ts` (lecture, ouverture, écriture, fermeture) |
| « 12,500 » lu 12 500 € sans rien dire | refusé en français (« 12.500 » en anglais) ; montant compris affiché sous le champ | `budget.test.ts`, `e2e/amounts.spec.ts` |
| Champs d'une version plus récente perdus à la fusion ; même fichier rechoisi pendant une fermeture | champs et dates inconnus gardés ; contenu plus récent réécrit | `merge.test.ts`, `integrity.test.ts` |

### Après la troisième relecture
| Constat | Correction | Tests |
|---|---|---|
| Une somme faite par une première fusion était perdue à l'import suivant (12 → 7 ou 10) | l'argent d'une ligne se décide d'après les versements prouvés par les journaux | `merge.test.ts` (deux imports de suite, trois appareils, données nouvelles et anciennes, 1 500 tirages) |
| 5 puis 7 d'un côté, 7 de l'autre : 7 | montants communs retirés un par un : 12 | `merge.test.ts` |
| Montant attendu à 0 : pas d'addition | 0 = inconnu, pas de plafond | `merge.test.ts` |
| Espaces insécables dans les montants du journal | acceptés à la lecture | `merge.test.ts` |
| Arrêt de la copie automatique pendant une écriture lente : derniers changements absents, sans le dire | ils sont écrits aussi (10 s au plus) ; sinon le message le dit | `integrity.test.ts` |

**Limites connues de la fusion** (les annulations et les versements répétés ont été repris ensuite, voir `fix/audit-3-d`) : deux lignes de la même source modifiées des deux côtés : le changement le plus récent gagne, et dans des données anciennes une « Réception annulée » peut dater les deux lignes (dépense signalée) ; deux versements réellement distincts mais de même montant, saisis chacun sur un appareil, n'en font qu'un (dépense signalée) ; la même partie modifiée sur deux appareils ne garde qu'une valeur (l'historique garde les deux actions ; la dépense est signalée à l'import, mais pas lors de la fusion silencieuse du fichier automatique). Avec trois appareils, le résultat intermédiaire peut dépendre de l'ordre des échanges ; tous se rejoignent une fois que chacun a reçu le résultat des autres.

## Corrigé (branche `fix/audit-3-b`)
| Constat | Correction | Tests |
|---|---|---|
| **D5** montée de version de la base | une étape par version, qui ne crée que ce qui manque ; messages quand une autre fenêtre bloque ou quand la base vient d'une version plus récente | `upgrade.test.ts`, `e2e/upgrade.spec.ts` |
| **D6** horloge fausse | rien n'est enregistré tant que la date est impossible (avant la version de l'application, plus de 5 ans après la dernière date connue) ; les dates de plus d'un an en avance sont remplacées à la lecture (`src/domain/clock.ts` ; règle corrigée ensuite, voir `fix/audit-3-c`) | `clock.test.ts`, `e2e/clock.spec.ts` |
| **D8** suppressions sans limite | gardées quel que soit leur âge (une vieille sauvegarde ne doit rien ressusciter) ; 20 000 au plus, les plus anciennes partent d'abord, jamais celles des récurrences existantes | `clock.test.ts` |
| **D9, D10, D14** | budgets et récurrences comptés à l'import ; fichier d'une version plus récente expliqué ; dates de 1950 à 2100, celles d'un fichier corrigées et signalées | `clock.test.ts`, `e2e/clock.spec.ts`, `e2e/autosave.spec.ts` |
| **D13** effacement | code et langue oubliés aussi ; continue si la copie automatique ne s'arrête pas, et le dit | `e2e/autosave.spec.ts` |
| **D15** récurrence terminée | reprend à partir d'aujourd'hui | `recurring.test.ts` |
| **P1** grandes listes | 50 dépenses, « Afficher 50 de plus », cartes redessinées seulement si elles changent, mois lointains de l'historique non mis en page | `e2e/list.spec.ts`, mesures ci-dessous |
| **P2, P3** | la nouvelle version attend le bouton « Recharger » ; le menu dit si le navigateur s'est engagé à garder les données | `e2e/update.spec.ts` |
| **U4, U5** | seul le nombre de dépenses est annoncé ; bords des champs et barres de famille à 3:1 au moins, clair et sombre | `e2e/list.spec.ts`, `contrast.test.ts` |
| **S3** politique de sécurité | seuls les fichiers de l'application, aucun script en ligne, aucune connexion depuis la page | `e2e/csp.spec.ts` (tous les autres tests navigateur échouent aussi à la moindre infraction) |
| **S4** | 600 000 tours pour les nouveaux codes, anciens renforcés au déverrouillage suivant | `lock.test.ts`, `e2e/lock.spec.ts` |
| **S5** | la notification ne ramène qu'une fenêtre de cette application | `notifySw.test.ts` (simulé) |
| **C2, C3, C4** | publication après tous les tests ; actions épinglées ; Dependabot ; plus d'attente fixe dans les tests ; campagne dans les CSV, en dernière colonne pour ne pas décaler les autres | `export.test.ts` |

**Mesures P1** (ordinateur, processeur ralenti 4 fois, en ms ; `PERF=1 npx playwright test perf --workers=1 --project=desktop`) :

| Action | 1 000 avant | 1 000 après | 5 000 avant | 5 000 après |
|---|---|---|---|---|
| Ouvrir l'application | 1 439 | 635 | 4 930 | 1 218 |
| Vue « Tous » | 2 467 | 30 | 11 349 | 67 |
| Rechercher | 240 | 73 | 929 | 116 |
| Enregistrer une note | 1 178 | 108 | 4 159 | 238 |
| Ouvrir le formulaire | 411 | 56 | 1 492 | 115 |
| Ouvrir l'historique | 1 465 | 495 | 7 555 | 1 488 |
| Filtrer l'historique | 241 | 135 | 754 | 250 |

**Mesure S4** : 34 ms à 200 000 tours, 103 ms à 600 000 sur la machine de test. Le ralentissement simulé ne s'applique pas à ce calcul (fait hors du fil principal) : pour un téléphone 4 fois plus lent, environ 0,4 s est une estimation, non une mesure.

**Reste** : voir « Reste à faire, point par point » dans la partie `fix/audit-3-d`.
**À vérifier par l'utilisateur** : les montants déjà enregistrés avec U1 ne peuvent pas être corrigés automatiquement ; relire les dépenses anormalement élevées (×100).

## Corrigé (branche `fix/audit-3-c`, après la relecture de la PR 19)
| Constat | Correction | Tests |
|---|---|---|
| **M1** (régression) une date de plus d'un an en avance devenait « demain » à chaque lecture : un budget modifié gardait son ancienne valeur, une récurrence supprimée revenait | valeur fixe, indépendante du moment de la lecture, antérieure à toute modification possible ; réécrite sur l'appareil à l'ouverture. Même défaut, plus rare, corrigé pour une dépense entièrement saisie avec une horloge fausse (elle pouvait revenir d'un vieux fichier un an après sa suppression) | `movingClock.test.ts` (horloge qui avance ; 8 des 10 tests échouent sur l'ancien code), `clock.test.ts` |
| **F1** horloge devenue fausse pendant une saisie : la fenêtre se fermait | note, réception, relance, budget, récurrence… restent ouverts avec ce qui est tapé et disent pourquoi | `e2e/clock.spec.ts` |
| **F2** saisie rapide : « montant supérieur à zéro » au lieu de l'horloge | le vrai motif | `e2e/clock.spec.ts` |
| **F3** saisie rapide perdue au rechargement | comptée comme une saisie en cours : aucun rechargement automatique, le bouton « Recharger » demande d'abord, le verrouillage automatique attend un peu plus | `e2e/upgrade.spec.ts`, `e2e/update.spec.ts` |
| **F5** plus de 5 ans sans mise à jour ni saisie : plus rien ne s'enregistrait | « Mon horloge est juste, continuer », avec confirmation de la date, jusqu'à la fermeture ; la première saisie d'une dépense suffit ensuite | `clock.test.ts`, `e2e/clock.spec.ts` |
| **F6** dépense ajoutée au-delà des 50 premières : invisible | la liste va jusqu'à elle, l'amène à l'écran et y place le focus ; un ajout masqué par un filtre ou une recherche les remet à zéro | `e2e/list.spec.ts` |

### Après la relecture de la PR 21
| Constat | Correction | Tests |
|---|---|---|
| **M1** horloge corrigée sans quitter la page : au premier appui, une récurrence hebdomadaire créait 400 fausses dépenses jusqu'en 2045 | date, état de l'horloge et données mis à jour ensemble ; création, enregistrement, reprise et confirmation « plus de 12 » lisent la date du moment | `e2e/clock.spec.ts` |
| **M2** horloge corrigée fenêtre ouverte : la mémoire gardait les fausses dates, chaque enregistrement répétait le journal, un versement se perdait à la fusion, une fenêtre remettait son ancien budget | les données en mémoire sont corrigées comme celles de l'appareil avant toute action, tout enregistrement et toute fusion (`openDoc.ts`), aussi sans IndexedDB | `movingClock.test.ts` (nombre d'entrées constant, 10 + 5 = 15, deux fenêtres) |
| Horloge acceptée : récurrences créées sans l'annoncer, puis prises pour une preuve | nombre annoncé dans la confirmation ; elles ne comptent plus comme preuve | `e2e/clock.spec.ts`, `recurring.test.ts` |
| Second refus identique non relu par un lecteur d'écran ; filtres remis à zéro sans le dire ; port écrit en dur dans un test | message recréé à chaque refus (tous les formulaires) ; « Filtres effacés pour l'afficher » ; adresse lue dans la configuration | `e2e/clock.spec.ts`, `e2e/list.spec.ts`, `e2e/csp.spec.ts` |

**Limites restantes** : une date en avance de moins d'un an n'est pas touchée ; un vieux fichier gardé tel quel contenant une date en avance redevient crédible quand cette date approche à moins d'un an (l'appareil et le fichier automatique, eux, sont réécrits) ; une suppression faite avec une horloge en avance de plus d'un an l'emporte sur les copies d'avant mi-décembre 2026, mais la dépense, le budget ou la récurrence revient si une copie modifiée plus tard (2027…) existe. À l'inverse, un budget, une récurrence ou une suppression à date fausse, ramené entre le 14 et le 28 décembre 2026, l'emporte sur une modification juste faite avant ces jours-là sur un autre appareil. Les doublons de journal déjà enregistrés par une version précédente ne sont pas retirés. Une date fausse mais acceptée (moins de 5 ans d'avance, ou confirmée à tort) crée les récurrences jusqu'à cette date : à supprimer à la main. Une dépense modifiée qui ne correspond plus au filtre choisi quitte la vue, sans changer le filtre. Changer de vue ou de famille efface toujours ce qui est tapé dans la saisie rapide.

## Corrigé (branche `fix/audit-3-d`)
| Constat | Correction | Tests |
|---|---|---|
| **F1, F2** (relecture de la PR 21) horloge reculée ou un peu en avance sans que rien ne soit saisi : la mémoire et l'appareil n'avaient plus les mêmes dates, et l'enregistrement suivant doublait le journal | les dates ne sont corrigées que par une modification, en mémoire et sur l'appareil à la fois et vues du même instant ; ce qui est lu remplace la mémoire (`src/storage/openDoc.ts`) | `movingClock.test.ts` : cas décrits, et 260 suites au hasard (horloge, saisies, relectures, deux fenêtres) : aucune entrée en double, argent exact |
| **F3** export juste après la correction de l'horloge : ancienne date | date et données du moment pour tous les exports | `e2e/clock.spec.ts` |
| **F4** fichier lu avant la correction de l'horloge | relu quand l'import est confirmé | `e2e/clock.spec.ts` |
| Reprise d'une récurrence après une pause, horloge corrigée | déjà juste ; le test manquait | `e2e/clock.spec.ts` |
| Fusion : 7 saisi sur deux appareils et 5 sur un troisième donnaient 7 ; 10, 10 et 25 contre 25 puis 3 donnaient 45 au lieu de 48 | chaque total est expliqué par les versements du journal avant d'ajouter (`mergePayments.ts`) | `mergePayments.test.ts` |
| Fusion : une réception annulée sur un appareil effaçait un autre versement saisi ailleurs | une annulation n'efface que ce que son auteur voyait | `mergePayments.test.ts`, `merge.test.ts` (deux attentes suivaient l'ancienne règle et ont changé) |
| Fusion : une ligne gardée sans dates (anciennes données) perdait son versement à la fusion suivante, sans le dire | dates reprises du journal ; dépense signalée | `mergePayments.test.ts` |
| Bandeau « nouvelle version » jamais vu | voir ci-dessous | `e2e/new-build.spec.ts` (deux vraies constructions) |

**Relecture de la PR 23** :

| Constat | Correction | Tests |
|---|---|---|
| **M1** 12, 12 et 5 d'un côté, 5 de l'autre, annulé là-bas : 17 au lieu de 29 | laisser de côté le double d'un versement connu des deux explique mieux que laisser son propre second versement | `mergePayments.test.ts`, dans les trois ordres de saisie |
| **M2** 95 saisi par erreur ne laissait pas de place à 8 (100 attendus) ; 95 annulé, 8 restait perdu | un versement écarté par le plafond revient quand l'annulation lui rend la place | `mergePayments.test.ts` (8, puis 17 avec un versement de plus) |
| **M3** limite écrite inexacte | simulation refaite (ci-dessous), limite réécrite | `mergePayments.test.ts` |
| **Durée** : 100 lignes de 12 versements de chaque côté bloquaient l'écran 10 à 44 s | seules les explications les moins coûteuses de chaque reste sont comparées | `mergePayments.test.ts` (« time taken ») : de 15 ms à 1,1 s selon le cas |
| **Recherche de mise à jour** sans réponse du serveur : « Recherche… » sans fin | « Vérification impossible » après 10 s, le bouton remarche, rien n'est relancé tout seul | `e2e/new-build.spec.ts` |

**Simulation de la fusion** : deux, trois et quatre appareils, français et anglais, données nouvelles et anciennes, imports dans un sens ou dans les deux, attendu inconnu ou plafond. Deux versements égaux saisis sur le même appareil, ou l'un en voyant l'autre, doivent compter deux fois ; ceux saisis sans se voir, au moins une fois. Tous les appareils sont d'accord à la fin, dans tous les tirages. Totaux faux sur 1 500 tirages (trop petits / trop grands) :

| | 2 appareils | 3 | 4 |
|---|---|---|---|
| Rien d'annulé, montants répétés, avec ou sans plafond | 0 / 0 | 0 / 0 | 0 / 0 |
| Annulations, montants tous différents, sans plafond | 0 / 0 | 0 / 0 | 0 / 0 |
| Annulations, montants tous différents, plafond | 0 / 0 | 4 / 0 | 9 / 0 |
| Annulations, montants répétés, sans plafond | 0 / 3 | 3 / 2 | 3 / 8 |
| Annulations, montants répétés, plafond | 1 / 2 | 3 / 2 | 0 / 8 |

Ce sont des tirages au hasard, chargés exprès en cas difficiles : ils mesurent, ils ne prouvent pas. Quand la somme dépasse le plafond, seul est vérifié que le total est compris entre le plus grand versement et la somme.

**Limites de la fusion** : le journal ne nomme pas le versement annulé.
- Quand une réception est annulée **et** que des montants se répètent (ou que la somme dépasse l'attendu), le total peut être faux : trop grand, ou trop petit, jusqu'à la disparition d'un versement.
- L'appareil dont l'import crée l'erreur nomme toujours la dépense « à vérifier ». **Celui qui importe ensuite ce résultat reçoit le mauvais total sans avertissement**, car son journal est contenu dans l'autre. Avant sa correction, l'exemple M1 donnait ainsi 17 au lieu de 29 sur le second appareil, sans rien dire.
- Le journal reste complet dans tous les cas : chaque versement et chaque annulation s'y lisent, ce qui permet de corriger le total à la main.
- Deux versements distincts de même montant, saisis chacun sur un appareil sans se voir, comptent pour un ; la dépense est signalée.
- Au-dessus de l'attendu, le plus grand des deux totaux reste : il dépend de l'ordre des imports et peut baisser à celui d'un autre appareil, même sans annulation.

**Bandeau de nouvelle version** : vérifié avec la version d'avant la PR 19. Elle ne contient pas le bandeau, et la nouvelle version attend que toutes les fenêtres soient fermées ; recharger la page ne suffit pas. Il faut donc, une seule fois, fermer toutes les fenêtres de l'application puis la rouvrir. Ensuite, la recherche se fait à l'ouverture, toutes les heures et au retour dans l'application, et la version installée se lit en bas du menu Sauvegarde. Chaque publication affiche le bandeau, même si seule la documentation a changé : le jour et le commit font partie de l'application (le jour sert à reconnaître une horloge fausse). Non testé : une application réellement installée sur un téléphone, où le système peut geler les fenêtres en arrière-plan, et GitHub Pages lui-même.

**Limite de l'horloge** : si un enregistrement échoue (appareil plein) pendant que l'horloge est fausse, puis que l'horloge est corrigée, des entrées de journal peuvent encore être doublées.

### Reste à faire, point par point
- **D11, D12** : cités dans des demandes, mais décrits nulle part (ni dans ce document, ni dans l'historique). Rien à corriger ; ces numéros sont abandonnés.
- **`npm audit`** : 10 alertes, outils de construction seulement, aucune dans ce qui est livré. `npm audit fix` ne propose que des changements forcés (`--force`) ; à reprendre quand les outils publieront une correction.
- **Historique affiché en entier** : laissé ainsi. L'impression doit contenir toute la période, et les mois hors de l'écran ne sont déjà pas mis en page (495 ms pour 1 000 dépenses avec un processeur ralenti 4 fois).
- **`frame-ancestors`** : impossible depuis la page, il faut un en-tête que GitHub Pages ne permet pas.
- **Doublons de journal déjà enregistrés** : non retirés, car rien ne les distingue de deux actions identiques ; l'argent n'est pas touché.
- **Mises à jour des outils** : TypeScript, Vite, fake-indexeddb et Preact appliquées. Non appliquées : polices 6 (fichiers différents et plus lourds, la version proposée oublie l'espace fine des montants français), types de Node 26 (les tests tournent avec Node 22), Playwright 1.66 (son navigateur n'a pas pu être téléchargé pour essayer), actions GitHub (empreintes non vérifiables d'ici).

## Élevé
1. **U1 — Montant ×100 [V]** (`ClaimForm.tsx:287,340`, `ReceiptDialog.tsx:43`) : `<input type="number">` ; dans un Chromium en anglais, « 12,50 » est enregistré 1 250,00 €. La molette change aussi le montant. Le Guide promet que la virgule marche. Correctif : champ texte `inputMode="decimal"` + `parseAmount`, comme la saisie rapide. **À faire en premier**, et à relire dans vos données si le navigateur est en anglais.
2. **D1 — « Reprendre » masque un fichier illisible [V][LV]** (`fileMirror.ts:151-163`) : l'état passe à « actif » même si la lecture a échoué ; plus de rappel de sauvegarde alors que rien n'est écrit.
3. **D2 — La fusion perd des actions [V][LV]** (`data.ts:206-237`) : la dépense la plus récemment modifiée gagne en entier. A enregistre 20 € reçus, B ajoute une note plus tard : le reçu et son entrée de journal disparaissent, alors que l'import promet de ne rien perdre. Correctif : fusion ligne par ligne et journaux réunis.

## Moyen
- **U2 [V]** Menu Sauvegarde : sur 390×664, « Effacer toutes mes données » sort de l'écran (inaccessible, même en défilant) ; presque tout le menu est hors écran à 320×256.
- **S1 [V][LV]** Verrouillage automatique jamais déclenché tant que le Guide (ou toute fenêtre `modal-wide`) est ouvert (`useLock.ts:61`) : toujours ouvert après 35 min. **S2** un disque cloud bloqué empêche le verrouillage (`flush()` sans délai).
- **D5 [V]** Montée de version d'IndexedDB : les magasins sont recréés sans tester `oldVersion` → `AbortError`. À corriger **avant** tout nouveau magasin (pièces jointes).
- **D3** Les ajouts lus dans le fichier lié n'apparaissent pas tout de suite à l'écran (module OK, écran non prévenu). **D4** Importer le fichier d'un autre appareil éteint le rappel de sauvegarde alors que des modifications locales n'y sont pas. **D6** Une horloge système fausse (2036) date les dépenses suivantes de 2036 ; **D7** si IndexedDB échoue, la copie fichier n'est pas lancée.
- **R1 [V]** Un retour/une demande dont toutes les lignes ont été supprimées reste « En attente » pour toujours, non archivable. **R2 [V]** Une ligne à 0 € attendu devient « En retard (0,00 €) » avec alerte et notification. **R4 [V]** Une archive rouverte compte dans « reste à recevoir » sans alerte ni présence dans « En cours ».
- **R3 [V]** « Reste à charge » différent selon l'écran (remboursement supérieur au payé, dépense datée plus tard dans le mois) : tuiles/bilan/historique 80 €, En direct/Analyses 0 €, budget 100 € dans l'exemple. Correctif : une seule fonction partagée.
- **U3 [V]** Une dépense saisie en saisie rapide n'apparaît pas dans « En cours » (vue par défaut vide).
- **P1 [V]** Liste sans limite ni mémorisation : « Tous » ≈ 1,9 s pour 1 000 dépenses (CPU ÷4), ≈ 1,3 s pour 5 000 ; historique ≈ 1 s. Correctif : 50 par 50, cartes mémorisées.

## Faible (extraits)
D8 `deleted`/`mod` des budgets et récurrences non bornés · D9 import « rien de nouveau » alors que des budgets sont ajoutés · D13 « Effacer » laisse code et langue (le Guide dit tout) et n'a pas lieu si l'arrêt de la copie échoue · D14 date prévue en l'an 0026 acceptée · D15 retirer la date de fin d'une récurrence crée tout le passé · R5 `NaN` dans l'anneau si seulement des dépenses à 0 € · R6 le pré-remplissage par libellé oublie la campagne · U5 bordures de champs 1,2-1,6:1, barre « Voyages » 2,86:1 · U6 toast visible en même temps que son texte · U7 Guide ≠ interface (libellés, bilan annuel situé dans Suivi) · U8 espaces insécables dans `formatMoney` · S3 pas de CSP (une CSP `'self'` a été essayée sans violation) · S4 PBKDF2 200 000 tours (OWASP : 600 000) · S5 clic sur la notification peut activer une autre page de l'origine · S6 titre de page = praticien/personne à l'impression · C2 `deploy.yml` publie sans les tests navigateur, actions non épinglées par SHA, pas de Dependabot · C3 attentes fixes dans 4 tests navigateur.

## Vérifié correct
CSV (BOM, guillemets, formules neutralisées), `.ics`, récurrences (fin de mois, 29 février), démo (déterministe, séparée, hors ligne, tous statuts/alertes sur 5 dates), `parseAmount` (18 écritures), rien lu dans IndexedDB avant le code, notifications limitées à des nombres, champs inconnus conservés, `onBlocking`, permissions CI minimales, aucune licence GPL/AGPL.
**Non vérifié** : Firefox, Safari, vrais téléphones, lecteurs d'écran réels, vrai disque cloud, impression, site publié, mise à jour réelle du service worker.

## Top 10 des tests manquants
1 saisie au clavier de « 12,50 » (navigateur EN/FR) · 2 « Reprendre » sur fichier illisible · 3 fusion de deux modifications de la même dépense · 4 montée de version de la base · 5 menu Sauvegarde atteignable à 390×664 et 320×256 · 6 verrouillage avec Guide/budget/récurrence ouverts · 7 retour/demande sans ligne terminé et archivable · 8 mêmes totaux sur tous les écrans · 9 données du fichier lié visibles sans autre action · 10 import d'un autre appareil : rappel conservé.

## Avant les trois suites de la feuille de route
Préalables : D5 (montée de base), monter `version` avant toute nouvelle catégorie/source/clé racine, D2 (fusion).
- **Pièces jointes** : `attachments[]` sur la dépense + magasin `blobs` séparé (pas de base64 dans le JSON de la copie automatique), taille maximale et compression, retrait EXIF, quota affiché, effacement complet à étendre, dire que le verrou ne chiffre rien.
- **Rapprochement bancaire** : il faut une liste de versements (`payments[]` : date, montant, référence) avec migration du cumul ; relevé traité sur l'appareil, doublons à la réimportation, virement couvrant plusieurs dépenses.
- **Dépassements d'honoraires** : enregistrer le reste à charge prévu à la création (`plannedCost`) ; unifier d'abord R3.

## Ordre de correction proposé
1. U1 (montants) · 2. D1 + D2 + D3 (fichier et fusion) · 3. U2 (menu mobile) + S1/S2 (verrou) · 4. R1-R4 + U3 (règles et totaux, une seule fonction de reste à charge) · 5. D5 (montée de base) + bornes D6/D8 · 6. P1 (liste 50 par 50) · 7. finitions (CSP, Guide, contrastes, CI).

## Documents et fichiers joints (PR 25), relecture indépendante
- **M1 [V], corrigé** : une application plus ancienne acceptait les sauvegardes avec documents ; au retour, un fichier joint était effacé pour de bon sans avertissement. Les fichiers portent maintenant la version 4 dès qu'il y a des documents. Scénario exact rejoué dans `tests/documents.test.ts`.
- **M2 [V], corrigé** : une photo était perdue sans un mot si l'application se verrouillait ou se rechargeait pendant le choix ou l'ajout des fichiers.
- **M3, corrigé** : une sauvegarde sans les fichiers éteignait le rappel, et la copie automatique le masquait.
- **Aussi corrigé** : choisir une sauvegarde avec fichiers comme copie automatique l'aurait remplacée par une copie sans fichiers.
- **Faibles, corrigés** : position du clavier après une suggestion ou un ajout (F1) ; affichage après un import (F2) ; 5 Mo laissés libres à l'import (F3) ; plusieurs sauvegardes au-delà de 150 Mo (F4) ; photos jusqu'à 40 Mo (F5) ; message de « Code oublié ? » (F6) ; « Télécharger » d'abord pour un PDF (F7).
- **Deuxième relecture, corrigé** : la fin d'un message court pouvait effacer celui qui venait de le remplacer (« n'a pas été ajouté » jamais vu) ; un verrouillage pendant la dernière photo, pourtant ajoutée, demandait de la joindre à nouveau.
- **Limites restantes** : une photo est perdue sans un mot si le verrouillage arrive pendant le choix du fichier, après trois fois le délai ; le verrouillage demandé pendant un ajout n'affiche rien pendant 18 s au plus ; l'export avec les fichiers n'indique pas son avancement ; mémoire d'un téléphone modeste pour une partie de 150 Mo ou une très grande photo (des parties d'environ 50 Mo seraient plus sûres) ; « Effacer toutes mes données » pendant un ajout, en répondant « Rester » au navigateur, n'est pas traité ; un téléphone qui ferme lui-même l'application pendant une photo la perd encore (l'application n'en sait rien) ; un fichier importé dans une autre fenêtre ne s'affiche ici qu'à la réouverture de la section. Non vérifié : vrais appareils photo, Safari, Firefox.
