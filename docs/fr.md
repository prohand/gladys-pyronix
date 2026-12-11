# Pyronix

Armez, désarmez et surveillez une centrale d'alarme intrusion **Pyronix** (Euro 46, Enforcer) depuis Gladys. L'intégration dialogue avec la centrale via **Pyronix Cloud**, le même relais chiffré de bout en bout que l'application HomeControl 2.0 : aucun matériel supplémentaire, aucune modification de la centrale.

> Intégration non officielle, sans lien avec Pyronix ou Hikvision. Elle ne remplace pas une télésurveillance : ne faites jamais dépendre une scène de sécurité d'elle seule.

## Prérequis

- Une centrale qui fonctionne déjà dans l'application **HomeControl 2.0**, reliée à Pyronix Cloud (module DIGI-WiFi, DIGI-LAN, GPRS…) avec un **abonnement Pyronix Cloud** actif.
- Les informations demandées par l'application :
  - l'**identifiant système** (8 caractères, « Panel ID » dans l'application) ;
  - le **mot de passe de l'application**, défini sur la centrale par votre installateur (ce n'est pas votre code clavier) ;
  - votre **code utilisateur**, celui que vous tapez sur le clavier. Gladys arme et désarme avec les droits de cet utilisateur.

La centrale n'a pas d'interface réseau locale : tout passe par le cloud, une connexion Internet est donc nécessaire.

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **Pyronix** et cliquez sur **Installer**.
3. Attendez que le conteneur démarre : l'intégration apparaît dans la liste.

## Configuration

Ouvrez l'onglet **Configuration** de l'intégration :

| Champ                              | À renseigner                                                                                                                                                            |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identifiant système                | Le Panel ID de 8 caractères de l'application.                                                                                                                           |
| Mot de passe de l'application      | Le mot de passe d'application fourni par votre installateur.                                                                                                            |
| Code utilisateur                   | Votre code clavier (chiffres).                                                                                                                                          |
| Nom de l'appareil                  | Le nom sous lequel Pyronix Cloud liste Gladys parmi les clients de la centrale (`Gladys` par défaut). Si votre installateur valide les nouveaux appareils, prévenez-le. |
| Mode de connexion                  | **À la demande** (par défaut) ou **Permanente**, voir ci-dessous.                                                                                                       |
| Intervalle de rafraîchissement (s) | Mode à la demande : secondes entre deux lectures de la centrale (60 à 3600, 120 par défaut).                                                                            |
| Toujours forcer l'armement         | Armer même si une entrée est ouverte, en l'isolant, comme le fait l'application. Désactivé par défaut : la centrale refuse alors d'armer si une porte est ouverte.      |

Enregistrez, puis cliquez sur **Tester la connexion** : Gladys affiche le nom de la centrale, son firmware et le nombre de secteurs, d'entrées et de sorties trouvés.

### Modes de connexion

La centrale n'accepte **qu'une session à distance à la fois** : tant que Gladys est connecté, l'application HomeControl ne peut pas se connecter.

- **À la demande** (recommandé) : Gladys ouvre une courte session à chaque rafraîchissement et à chaque commande, lit la centrale puis la ferme. L'application reste utilisable entre deux sessions ; les changements apparaissent au rafraîchissement suivant.
- **Permanente** : Gladys garde une session ouverte et reçoit chaque changement en moins d'une seconde (alarme, porte ouverte…). L'application ne peut pas se connecter tant qu'elle est ouverte. Gladys se reconnecte seul après une coupure.

Juste après la fin d'une session, Pyronix Cloud signale parfois la centrale « hors ligne » pendant environ 35 secondes : Gladys retente alors la connexion (jamais une commande).

## Appareils

Allez dans l'onglet **Appareils** de l'intégration, puis **Découvrir**, et ajoutez les appareils voulus :

- **Centrale** : un texte `Faults` (coupure secteur, batterie faible… ou `None`).
- **Un appareil par secteur** que le code utilisateur peut armer ou désarmer (sur une centrale par niveaux, les niveaux) :
  - `Armed` : un interrupteur. Allumé, il arme le secteur ; éteint, il le désarme. Gladys attend la confirmation de la centrale : si une entrée est ouverte, la centrale refuse et l'interrupteur reprend son état réel ;
  - `Status` : `Disarmed` (désarmé), `Arming` (temporisation de sortie), `Armed` (armé), `Alarm` (alarme), `Not ready` (pas prêt), `Cannot arm` (armement impossible), `Arming cancelled` (armement annulé).
- **Un appareil par entrée** (zone) : un capteur d'ouverture, de mouvement ou de fumée, deviné d'après le type et le nom donnés par l'installateur, et un capteur `Fault` (entrée en défaut).
- **Un appareil par sortie** que l'installateur autorise à piloter à distance (« commandes automatisées ») : un interrupteur marche/arrêt.

## Scènes et tableaux de bord

**Déclencheurs** (dans une scène, déclencheurs « Pyronix ») :

- **Alarme Pyronix déclenchée** : un secteur est passé en alarme. Filtre : le secteur. Variables : nom et lettre du secteur.
- **État d'un secteur Pyronix modifié** : un secteur a été armé, désarmé, est passé en alarme ou n'est plus prêt. Filtres : le secteur, le nouvel état. Variables : nouvel et ancien état, nom du secteur, utilisateur ayant armé ou désarmé. Un changement commandé depuis Gladys ne le déclenche pas (une scène réagissant à sa propre action bouclerait) ; l'état de l'appareil `Armed` change quand même.
- **Défaut de la centrale Pyronix** : la centrale signale un nouveau défaut. Variables : le défaut, le nombre de défauts.
- **Centrale Pyronix injoignable** : Gladys joignait la centrale et n'y parvient plus. Filtre et variable : la raison (centrale hors ligne, occupée, accès refusé, abonnement expiré, mauvais mot de passe d'application, mauvais code utilisateur, erreur de communication).

**Actions** :

- **Armer un secteur Pyronix** (secteur, forcé ou non) : sorties `armed` (vrai/faux), `status` et `error` (motif du refus, par exemple `set_refused` si une entrée est ouverte). Un refus n'arrête pas la scène : testez `armed` dans une condition.
- **Désarmer un secteur Pyronix** (secteur) : sorties `disarmed`, `status`, `error`.
- **Actualiser la centrale Pyronix** : lit la centrale maintenant ; sorties `armed_areas`, `open_inputs`, `faults`.

**Widget** « Alarme Pyronix » : secteurs armés, entrées ouvertes et défauts, l'état de chaque secteur, la connexion au cloud et un bouton **Actualiser**. Il n'a volontairement pas de bouton d'armement (un tableau de bord peut être affiché au mur) : utilisez les appareils secteurs, dont l'accès suit les permissions de Gladys.

## Sécurité et limites

- Une commande que la centrale ne confirme pas en 25 secondes est signalée en échec, mais elle a pu être appliquée : vérifiez la centrale avant de réessayer. Gladys ne répète jamais une commande de lui-même.
- Toute personne qui peut piloter les appareils secteurs dans Gladys peut armer et désarmer l'alarme avec votre code utilisateur : ne donnez cet accès qu'à des utilisateurs de confiance.
- Le mot de passe de l'application et le code utilisateur sont stockés dans la configuration de Gladys et jamais écrits dans les logs. Pyronix Cloud reçoit le mot de passe de l'application, exactement comme avec l'application officielle.
- Vérifiée contre une centrale simulée. Le protocole provient des intégrations Home Assistant [Pyronix Cloud](https://github.com/fregster/ha-pyronix-integration) et [Pyronix HomeControl](https://github.com/Herbertmt978/HA-Pyronix), testées sur de vraies centrales Euro 46. Les retours sur d'autres centrales sont les bienvenus.

## Dépannage

- **La centrale n'est pas connectée à Pyronix Cloud** : vérifiez la connexion de la centrale dans l'application. Juste après avoir fermé l'application, patientez une minute.
- **La centrale est occupée** : fermez l'application HomeControl (ou passez Gladys en mode à la demande) et réessayez.
- **Accès refusé** : l'appareil doit peut-être être autorisé dans le portail Pyronix Cloud ou par votre installateur.
- **Mauvais mot de passe d'application / code utilisateur** : ressaisissez-les ; le mot de passe d'application n'est pas le code clavier.

## Aide

Une question ou un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-pyronix/issues) (ne collez jamais vos codes ou mots de passe).
