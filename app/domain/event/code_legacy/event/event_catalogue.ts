import type { IncidentCategory } from '#domain/incident/code_legacy/incident/incident_categories'
import type { EventCode } from '#domain/event/code_legacy/event/event_codes'
import type { EventFamily } from '#domain/event/code_legacy/event/event_families'
import type { EventSeverity } from '#domain/event/code_legacy/event/event_severities'

/**
 * =========================================================================
 *  ÉVÉNEMENTS — catalogue (fichier « LISTE DES ÉVÉNEMENTS SISBM CORE »)
 * =========================================================================
 *
 * Une ligne par événement, colonnes du fichier Excel :
 *   alert       « Alerte »                          → alerte créée AUTOMATIQUEMENT
 *   ruleEngine  « Moteur de Règles / Notification » → déclencheur du moteur de règles
 *                (le moteur de règles reste tel quel : simple correspondance)
 *   incident    « Gestion incident (création) »     → incident ouvert AUTOMATIQUEMENT
 *                (seuls ces événements peuvent créer un incident)
 *
 * Aucune validation humaine : tout est automatique.
 *
 * Compléments techniques :
 *   severity          gravité de l'événement, de l'alerte et de l'incident
 *   incidentCategory  catégorie de l'incident ouvert (CHECK `ck_incidents_category`)
 *   autoResolves      l'alerte se résout seule quand la situation redevient normale
 *                     (signal GPS retrouvé, alimentation rétablie…)
 */
export interface EventDefinition {
  readonly family: EventFamily
  /** Intitulé du fichier Excel. */
  readonly label: string
  /** Description du fichier Excel (complétée quand la cellule est vide). */
  readonly description: string
  readonly alert: boolean
  readonly ruleEngine: boolean
  readonly incident: boolean
  readonly severity: EventSeverity
  readonly incidentCategory: IncidentCategory | null
  readonly autoResolves: boolean
}

/*
fonction utilitaire de construction d'une ligne du catalogue
(alerte toujours cochée dans le fichier Excel)
*/
const ligne = (
  family: EventFamily,
  label: string,
  description: string,
  options: {
    ruleEngine?: boolean
    incident?: boolean
    severity: EventSeverity
    autoResolves?: boolean
  }
): EventDefinition => ({
  family,
  label,
  description,
  alert: true,
  ruleEngine: options.ruleEngine ?? false,
  incident: options.incident ?? false,
  severity: options.severity,
  incidentCategory: options.incident ? (family === 'system' ? 'other' : 'device_issue') : null,
  autoResolves: options.autoResolves ?? false,
})

/*
Catalague d'évènements 
*/
export const EVENT_CATALOGUE: Readonly<Record<EventCode, EventDefinition>> = {
  // ------------------------------------------------------------ sécurité
  /*
  évènements sécurité deconnexion du tracker ou coupure de l'alimentation principale
  */
  tracker_disconnected: ligne(
    'security',
    'Déconnexion du tracker GPS',
    'Événement physique ou électrique détecté sur le dispositif.',
    { incident: true, severity: 'critical', autoResolves: true }
  ),
  power_cut: ligne(
    'security',
    "Coupure de l'alimentation principale",
    "L'alimentation principale du boîtier (batterie du véhicule) est coupée.",
    { incident: true, severity: 'critical', autoResolves: true }
  ),

  // ------------------------------------------------------------ conduite
  /*
  évènements de conduite overspeed 
  // schedule_violation 
  // geofence_entry - geofence_exit
  // site_entry - site_exit
  //évènement de stationnement
  */
  overspeed: ligne('driving', 'Excès de vitesse', 'Le véhicule dépasse la vitesse autorisée.', {
    ruleEngine: true,
    severity: 'warning',
    autoResolves: true,
  }),
  schedule_violation: ligne(
    'driving',
    'Conduite hors horaires autorisés',
    "Le véhicule roule en dehors des plages horaires de son calendrier d'utilisation.",
    { ruleEngine: true, severity: 'warning' }
  ),
  geofence_entry: ligne('driving', 'Entrée dans une zone', 'Le véhicule entre dans une zone.', {
    ruleEngine: true,
    severity: 'info',
  }),
  geofence_exit: ligne('driving', "Sortir d'une zone", 'Le véhicule sort d’une zone.', {
    ruleEngine: true,
    severity: 'info',
  }),
  site_entry: ligne(
    'driving',
    "Arriver sur un site (point d'intérêt)",
    "Le véhicule arrive sur un point d'intérêt.",
    { ruleEngine: true, severity: 'info' }
  ),
  site_exit: ligne(
    'driving',
    "Quitter un site (point d'intérêt)",
    "Le véhicule quitte un point d'intérêt.",
    { ruleEngine: true, severity: 'info' }
  ),
  parking_duration: ligne(
    'driving',
    "Stationnement (temps d'arrêt) prolongé",
    "Le véhicule est à l'arrêt depuis plus longtemps que la durée autorisée.",
    { ruleEngine: true, severity: 'warning', autoResolves: true }
  ),

  // ------------------------------------------------------------ moteur
  /*
  //évènement moteur 
  // le contact du véhciule en marche
  //le contact est en marche 
  //le contact en eteint
  //le moteur est en marche 
  //coupure de moteur 

  */
  ignition_on: ligne('engine', 'Contact (Ignition) ON', 'Le contact du véhicule est mis.', {
    severity: 'info',
  }),
  ignition_off: ligne('engine', 'Contact OFF', 'Le contact du véhicule est coupé.', {
    severity: 'info',
  }),
  engine_start: ligne(
    'engine',
    'Démarrage moteur',
    'Contact mis et véhicule en mouvement : le moteur tourne.',
    { severity: 'info' }
  ),
  engine_cut: ligne(
    'engine',
    'Coupure moteur',
    'Le relais de coupure du boîtier immobilise le moteur.',
    { severity: 'warning' }
  ),

  // ------------------------------------------------------------ techniques
  /*
  //évènement technique 
  //battery faible
  //tension anormale 
  //signal GPS perdu
  //signal GPS invalide
  //le boitier signale que son antenne est deconnecté
  //signal GSM perdu
  //tracker hors ligne 
  //erreur de transmission
  //commande à distance echoué
  */
  vehicle_battery_low: ligne(
    'technical',
    'Batterie véhicule faible',
    'La tension de la batterie du véhicule (ou le niveau de batterie du boîtier) est faible.',
    { severity: 'warning', autoResolves: true }
  ),
  abnormal_voltage: ligne(
    'technical',
    "Tension d'alimentation anormale",
    "La tension d'alimentation du boîtier sort de la plage normale.",
    { incident: true, severity: 'warning', autoResolves: true }
  ),
  gps_signal_lost: ligne(
    'technical',
    'Perte du signal satellite GPS',
    'Le tracker communique toujours, mais ne reçoit plus correctement le positionnement GPS.',
    { incident: true, severity: 'warning', autoResolves: true }
  ),
  gps_unavailable: ligne(
    'technical',
    'GPS indisponible / hors ligne',
    'Aucune position GPS valide depuis une durée prolongée.',
    { incident: true, severity: 'critical', autoResolves: true }
  ),
  gps_antenna_disconnected: ligne(
    'technical',
    'Antenne GPS déconnectée',
    'Le boîtier signale que son antenne GPS est débranchée ou coupée.',
    { incident: true, severity: 'critical', autoResolves: true }
  ),
  gsm_lost: ligne(
    'technical',
    'Perte de communication GSM',
    'Le tracker ne peut plus communiquer avec le réseau mobile.',
    { incident: true, severity: 'warning', autoResolves: true }
  ),
  tracker_offline: ligne(
    'technical',
    'Tracker hors ligne',
    'Absence de communication avec le serveur pendant une durée définie.',
    { incident: true, severity: 'critical', autoResolves: true }
  ),
  transmission_error: ligne(
    'technical',
    'Erreur de transmission',
    'Trame reçue inexploitable (coordonnées hors limites, horodatage dans le futur…).',
    { incident: true, severity: 'warning' }
  ),
  remote_command_failed: ligne(
    'technical',
    "Échec d'une commande distante",
    'Une commande envoyée au boîtier (coupure, rétablissement…) a échoué.',
    { incident: true, severity: 'warning' }
  ),

  // ------------------------------------------------------------ système
  /*
  évènements système
  //connexion de la plateforme
  //erreur de connexion
  //deconnexion de la plateforme
  //compte crée
  //modifications des droits 
  //compte supprimée
  //paramètres modifié(évéènements)
  //coupure ou retablisssement moteur demandée
  //creation d'un rapport
  //incident declaré par un utilisateur 
  //incident qualifié
  //cloture ou traitement d'un incident
  //génération d'une facture
  //abonnement expiré
  */
  platform_login: ligne('system', 'Connexion à la plateforme', 'Un utilisateur se connecte.', {
    incident: true,
    severity: 'info',
  }),
  login_failed: ligne(
    'system',
    'Tentative de connexion échouée',
    'Mot de passe erroné pour un compte existant.',
    { incident: true, severity: 'warning' }
  ),
  platform_logout: ligne(
    'system',
    'Déconnexion de la plateforme',
    'Un utilisateur se déconnecte.',
    {
      incident: true,
      severity: 'info',
    }
  ),
  account_created: ligne(
    'system',
    "Création d'un compte",
    'Un compte utilisateur ou un compte client est créé.',
    { incident: true, severity: 'info' }
  ),
  rights_modified: ligne(
    'system',
    'Modification des droits',
    "Le rôle (et donc les droits) d'un utilisateur change.",
    { incident: true, severity: 'warning' }
  ),
  account_deleted: ligne(
    'system',
    "Suppression d'un compte",
    'Un compte utilisateur est supprimé.',
    {
      incident: true,
      severity: 'warning',
    }
  ),
  settings_modified: ligne(
    'system',
    'Modification des paramètres',
    'Un paramètre est modifié (zones, sites, vitesse, règles, calendriers…).',
    { incident: true, severity: 'info' }
  ),
  remote_command_requested: ligne(
    'system',
    "Exécution ou demande d'une commande distante",
    'Une coupure ou un rétablissement moteur est demandé.',
    { incident: true, severity: 'info' }
  ),
  report_created: ligne('system', "Création d'un rapport", 'Un rapport est généré.', {
    incident: true,
    severity: 'info',
  }),
  incident_declared: ligne(
    'system',
    "Déclaration d'un incident",
    'Un incident est déclaré par un utilisateur.',
    { incident: true, severity: 'info' }
  ),
  incident_qualified: ligne(
    'system',
    "Qualification d'un incident",
    'Un incident est pris en charge (qualifié).',
    { incident: true, severity: 'info' }
  ),
  incident_closed: ligne(
    'system',
    "Clôture du traitement d'un incident",
    'Un incident est résolu ou clos.',
    { incident: true, severity: 'info' }
  ),
  invoice_generated: ligne('system', "Génération d'une facture", 'Une facture est générée.', {
    incident: true,
    severity: 'info',
  }),
  subscription_expired: ligne(
    'system',
    'Abonnement expiré',
    "La date de fin d'un abonnement actif est dépassée.",
    { incident: true, severity: 'warning' }
  ),
}
