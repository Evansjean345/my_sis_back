import type { EventCode } from '#domain/event/code_legacy/event/event_codes'
import type { EventFamily } from '#domain/event/code_legacy/event/event_families'
import type { EventSeverity } from '#domain/event/code_legacy/event/event_severities'

/**
 * =========================================================================
 *  RAPPORTS D'ÉVÉNEMENTS — référentiel en dur
 * =========================================================================
 *
 * Export des événements survenus sur la plateforme (table `events`, chaîne
 * événement → alerte → incident) :
 *
 *   rapport STANDARD       un modèle prédéfini (tous, une famille, critiques)
 *                          + période (+ client pour l'exploitant)
 *   rapport PERSONNALISÉ   événements (types / familles), gravité, véhicules
 *                          et colonnes choisis
 *
 * Formats : Excel (.xlsx) et PDF. Modules de l'offre : « rapports »
 * (`reports_standard`, `reports_custom`).
 */

/*
formats d'export d'un rapport d'événements
*/
export const EVENT_REPORT_FORMATS = ['xlsx', 'pdf'] as const
export type EventReportFormat = (typeof EVENT_REPORT_FORMATS)[number]

export const EVENT_REPORT_CONTENT_TYPES: Readonly<Record<EventReportFormat, string>> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
}

/*
colonnes exportables, dans l'ordre d'affichage
*/
export const EVENT_REPORT_COLUMNS = [
  'occurredAt', // date et heure de l'événement
  'organization', // client
  'vehicle', // immatriculation
  'family', // famille d'événement
  'event', // intitulé de l'événement (catalogue)
  'severity', // gravité
  'detail', // précision : zone, motif, acteur…
  'speed', // vitesse (km/h)
  'threshold', // seuil franchi
  'actual', // valeur mesurée
  'location', // position (lat, lng)
  'receivedAt', // date de réception par la plateforme
] as const
export type EventReportColumn = (typeof EVENT_REPORT_COLUMNS)[number]

export const EVENT_REPORT_COLUMN_LABELS: Readonly<Record<EventReportColumn, string>> = {
  occurredAt: 'Date et heure',
  organization: 'Client',
  vehicle: 'Véhicule',
  family: 'Famille',
  event: 'Événement',
  severity: 'Gravité',
  detail: 'Détail',
  speed: 'Vitesse (km/h)',
  threshold: 'Seuil',
  actual: 'Valeur mesurée',
  location: 'Position',
  receivedAt: 'Reçu le',
}

/** Colonnes des rapports standards (et par défaut d'un rapport personnalisé). */
export const EVENT_REPORT_DEFAULT_COLUMNS: readonly EventReportColumn[] = [
  'occurredAt',
  'organization',
  'vehicle',
  'family',
  'event',
  'severity',
  'detail',
  'location',
]

/** Famille, en abrégé (colonne « Famille », synthèse du PDF). */
export const EVENT_FAMILY_SHORT_LABELS: Readonly<Record<EventFamily, string>> = {
  security: 'Sécurité',
  driving: 'Conduite',
  engine: 'Moteur',
  technical: 'Technique',
  system: 'Système',
}

export const EVENT_SEVERITY_LABELS: Readonly<Record<EventSeverity, string>> = {
  info: 'Information',
  warning: 'Avertissement',
  critical: 'Critique',
}

/*
modèles de rapports standards
*/
export const STANDARD_EVENT_REPORT_KEYS = [
  'all', // tous les événements
  'security', // sécurité
  'driving', // conduite
  'engine', // moteur
  'technical', // technique
  'system', // système
  'critical', // événements critiques
] as const
export type StandardEventReportKey = (typeof STANDARD_EVENT_REPORT_KEYS)[number]

export interface StandardEventReport {
  readonly key: StandardEventReportKey
  readonly label: string
  readonly description: string
  /** Familles retenues (vide : toutes). */
  readonly families: readonly EventFamily[]
  /** Gravités retenues (vide : toutes). */
  readonly severities: readonly EventSeverity[]
  /** Types retenus (vide : tous). */
  readonly types: readonly EventCode[]
}

export const STANDARD_EVENT_REPORTS: Readonly<Record<StandardEventReportKey, StandardEventReport>> =
  {
    all: {
      key: 'all',
      label: 'Tous les événements',
      description: 'Journal complet des événements de la période, toutes familles confondues.',
      families: [],
      severities: [],
      types: [],
    },
    security: {
      key: 'security',
      label: 'Événements de sécurité',
      description: 'Déconnexions du traceur, coupures d’alimentation.',
      families: ['security'],
      severities: [],
      types: [],
    },
    driving: {
      key: 'driving',
      label: 'Événements de conduite',
      description: 'Excès de vitesse, zones, sites, hors horaire, stationnements.',
      families: ['driving'],
      severities: [],
      types: [],
    },
    engine: {
      key: 'engine',
      label: 'Événements moteur',
      description: 'Contact ON / OFF, démarrages et coupures moteur.',
      families: ['engine'],
      severities: [],
      types: [],
    },
    technical: {
      key: 'technical',
      label: 'Événements techniques',
      description:
        'Batterie, tension, signal GPS / GSM, traceur hors ligne, transmissions et commandes en échec.',
      families: ['technical'],
      severities: [],
      types: [],
    },
    system: {
      key: 'system',
      label: 'Événements système',
      description:
        'Connexions, comptes et droits, paramètres, commandes, rapports, incidents, factures, abonnements.',
      families: ['system'],
      severities: [],
      types: [],
    },
    critical: {
      key: 'critical',
      label: 'Événements critiques',
      description: 'Tous les événements de gravité critique de la période.',
      families: [],
      severities: ['critical'],
      types: [],
    },
  }

/** Période maximale d'un rapport (jours) : au-delà, la requête et le fichier deviennent trop lourds. */
export const EVENT_REPORT_MAX_DAYS = 93

/** Lignes maximales par format : un PDF au-delà n'est plus lisible. */
export const EVENT_REPORT_MAX_ROWS: Readonly<Record<EventReportFormat, number>> = {
  xlsx: 50_000,
  pdf: 5_000,
}

/** Lignes de l'aperçu affiché avant l'export. */
export const EVENT_REPORT_PREVIEW_ROWS = 20

/** Véhicules maximum dans un rapport personnalisé. */
export const EVENT_REPORT_MAX_VEHICLES = 200
