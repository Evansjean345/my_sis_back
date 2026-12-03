import type { IncidentCategory } from '#domain/incident/code_legacy/incident/incident_categories'
import type { IncidentSeverity } from '#domain/incident/code_legacy/incident/incident_severities'

/**
 * =========================================================================
 *  INCIDENTS — déclaration pour le compte d'un client
 * =========================================================================
 *
 * L'exploitant (super administrateur) déclare un incident AU NOM d'un client,
 * depuis son espace client : le client décrit ce qu'il observe (« véhicule
 * non visible sur la carte »…), pas la cause technique.
 *
 * CHECK `ck_incidents_declaration_nature` (migration 039).
 */
/*
nature d'un constat déclaré par un client (même liste que la maquette sisbm_interne)
véhicule non visible sur la carte
informations du véhicule non actualisées
position affichée incorrecte
commande à distance sans effet
difficulté de démarrage après une commande
véhicule ou équipement apparemment endommagé
autre problème
*/
export const INCIDENT_DECLARATION_NATURES = [
  'vehicle_not_visible', // véhicule non visible sur la carte
  'data_not_updated', // informations du véhicule non actualisées
  'incorrect_position', // position affichée incorrecte
  'remote_command_failed', // commande à distance sans effet
  'starting_difficulty', // difficulté de démarrage après une commande
  'possible_damage', // véhicule ou équipement apparemment endommagé
  'other', // autre problème
] as const
export type IncidentDeclarationNature = (typeof INCIDENT_DECLARATION_NATURES)[number]

/** Intitulé : devient le titre du dossier. */
/*
libellés des natures de constat
libélé de la nature du constat (véhicule non visible sur la carte)
informations du véhicule non actualisées
position affichée incorrecte
commande à distance sans effet
difficulté de démarrage après une commande
véhicule ou équipement apparemment endommagé
autre problème
*/
export const INCIDENT_DECLARATION_NATURE_LABELS: Readonly<
  Record<IncidentDeclarationNature, string>
> = {
  vehicle_not_visible: 'Véhicule non visible sur la carte',
  data_not_updated: 'Informations du véhicule non actualisées',
  incorrect_position: 'Position affichée incorrecte',
  remote_command_failed: 'Commande à distance sans effet',
  starting_difficulty: 'Difficulté de démarrage après une commande',
  possible_damage: 'Véhicule ou équipement apparemment endommagé',
  other: 'Autre problème',
}

/**
 * Catégorie et gravité du dossier ouvert pour chaque nature. Le client ne
 * qualifie pas son constat : c'est cette table qui le fait.
 */
/*
catégorie et gravité du dossier selon la nature du constat
catégorie et sévérité du dossier selon la nature du constat
device_issue ; severity : warning
breakdown ; severity : critical
accident ; severity : warning
other ; severity : warning  
*/
export const INCIDENT_DECLARATION_PROFILES: Readonly<
  Record<IncidentDeclarationNature, { category: IncidentCategory; severity: IncidentSeverity }>
> = {
  vehicle_not_visible: { category: 'device_issue', severity: 'warning' },
  data_not_updated: { category: 'device_issue', severity: 'warning' },
  incorrect_position: { category: 'device_issue', severity: 'warning' },
  remote_command_failed: { category: 'device_issue', severity: 'warning' },
  // Véhicule peut-être immobilisé par une commande : à traiter en priorité.
  starting_difficulty: { category: 'breakdown', severity: 'critical' },
  possible_damage: { category: 'accident', severity: 'warning' },
  other: { category: 'other', severity: 'warning' },
}

/*
limites des champs d'une déclaration
*/
export const INCIDENT_DECLARATION_REPORTER_NAME_MAX_LENGTH = 120
export const INCIDENT_DECLARATION_REPORTER_CONTACT_MAX_LENGTH = 160
/** Tolérance d'horloge entre le poste du super administrateur et le serveur. */
export const INCIDENT_DECLARATION_FUTURE_TOLERANCE_MS = 5 * 60_000

/** Ce que le client a déclaré, conservé dans le dossier. */
/*
interface d'une déclaration (dossier ouvert pour le compte d'un client)
*/
export interface IncidentDeclaration {
  readonly nature: IncidentDeclarationNature
  readonly reporterName: string
  readonly reporterContact: string
}

/** Déclaration reçue, avant vérification par le domaine. */
/*
interface de saisie d'une déclaration
*/
export interface IncidentDeclarationInput {
  readonly organizationId: string
  readonly vehicleId: string
  readonly occurredAt: Date
  readonly nature: IncidentDeclarationNature
  readonly description: string
  readonly reporterName: string
  readonly reporterContact: string
}
