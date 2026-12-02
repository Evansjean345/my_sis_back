/**
 * =========================================================================
 *  ÉVÉNEMENTS — codes (référentiel en dur)
 * =========================================================================
 *
 * Les 36 événements du fichier « LISTE DES ÉVÉNEMENTS SISBM CORE » (MAJ du
 * 29/11), dans l'ordre du fichier. Même liste que la contrainte
 * `ck_events_type` (migration 037).
 *
 * Les événements de conduite reprennent les codes des déclencheurs du moteur
 * de règles (`RULE_TRIGGERS`) : le moteur de règles reste tel quel.
 */
/*
codes de sécurité lié à un évènement , évènement de sécurité , techniques et système
*/
export const EVENT_CODES = [
  // ---- sécurité
  'tracker_disconnected', // déconnexion du tracker GPS
  'power_cut', // coupure de l'alimentation principale
  // ---- conduite
  'overspeed', // excès de vitesse
  'schedule_violation', // conduite hors horaires autorisés
  'geofence_entry', // entrée dans une zone
  'geofence_exit', // sortie d'une zone
  'site_entry', // arriver sur un site (point d'intérêt)
  'site_exit', // quitter un site (point d'intérêt)
  'parking_duration', // stationnement (temps d'arrêt) prolongé
  // ---- moteur
  'ignition_on', // contact (ignition) ON
  'ignition_off', // contact OFF
  'engine_start', // démarrage moteur
  'engine_cut', // coupure moteur
  // ---- techniques
  'vehicle_battery_low', // batterie véhicule faible
  'abnormal_voltage', // tension d'alimentation anormale
  'gps_signal_lost', // perte du signal satellite GPS
  'gps_unavailable', // GPS indisponible / hors ligne
  'gps_antenna_disconnected', // antenne GPS déconnectée
  'gsm_lost', // perte de communication GSM
  'tracker_offline', // tracker hors ligne
  'transmission_error', // erreur de transmission
  'remote_command_failed', // échec d'une commande distante
  // ---- système
  'platform_login', // connexion à la plateforme
  'login_failed', // tentative de connexion échouée
  'platform_logout', // déconnexion de la plateforme
  'account_created', // création d'un compte
  'rights_modified', // modification des droits
  'account_deleted', // suppression d'un compte
  'settings_modified', // modification des paramètres
  'remote_command_requested', // exécution ou demande d'une commande distante
  'report_created', // création d'un rapport
  'incident_declared', // déclaration d'un incident
  'incident_qualified', // qualification d'un incident
  'incident_closed', // clôture du traitement d'un incident
  'invoice_generated', // génération d'une facture
  'subscription_expired', // abonnement expiré
] as const
export type EventCode = (typeof EVENT_CODES)[number]
