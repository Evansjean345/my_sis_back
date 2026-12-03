import { BusinessRuleViolation, Err, Ok, type DomainError, type Result } from '#domain/kernel'
import {
  INCIDENT_DECLARATION_FUTURE_TOLERANCE_MS,
  INCIDENT_DECLARATION_NATURE_LABELS,
  INCIDENT_DECLARATION_PROFILES,
  INCIDENT_DECLARATION_REPORTER_CONTACT_MAX_LENGTH,
  INCIDENT_DECLARATION_REPORTER_NAME_MAX_LENGTH,
  type IncidentDeclaration,
  type IncidentDeclarationInput,
} from '#domain/incident/code_legacy/incident/incident_declarations'
import type { IncidentDraft } from '#domain/incident/code_legacy/incident/incident_types'
import type { IncidentSource } from '#domain/incident/code_legacy/incident/incident_sources'
import {
  INCIDENT_DESCRIPTION_MAX_LENGTH,
  INCIDENT_NOTE_MAX_LENGTH,
  INCIDENT_NOTE_MIN_LENGTH,
  INCIDENT_REFERENCE_DIGITS,
  INCIDENT_REFERENCE_PREFIX,
  INCIDENT_RESOLUTION_MIN_LENGTH,
} from '#domain/incident/code_legacy/incident/incident_limits'
import {
  INCIDENT_STATUSES_REQUIRING_RESOLUTION,
  INCIDENT_TRANSITIONS,
  type IncidentStatus,
} from '#domain/incident/code_legacy/incident/incident_statuses'
import {
  IncidentResolutionRequiredError,
  InvalidIncidentTransitionError,
} from '#domain/incident/errors'

/**
 * =========================================================================
 *  INCIDENTS — règles pures
 * =========================================================================
 *
 * Fonctions seulement : statuts, catégories, gravités et limites vivent dans
 * `code_legacy/incident`.
 */

/** Référence lisible d'un dossier : `INC-2026-000123`. */
export function incidentReference(year: number, sequence: number): string {
  return `${INCIDENT_REFERENCE_PREFIX}-${year}-${String(sequence).padStart(INCIDENT_REFERENCE_DIGITS, '0')}`
}

export function allowedTransitions(from: IncidentStatus): readonly IncidentStatus[] {
  return INCIDENT_TRANSITIONS[from]
}

/**
 * Vérifie un changement de statut et rend la résolution à enregistrer.
 *
 *   - la transition doit figurer dans `INCIDENT_TRANSITIONS` ;
 *   - résoudre ou classer exige une résolution, sauf si le dossier en a déjà une
 *     (clôture d'un dossier résolu) ;
 *   - rouvrir (`resolved → in_progress`) efface la résolution précédente.
 */
export function checkTransition(input: {
  from: IncidentStatus
  to: IncidentStatus
  resolution: string | null
  currentResolution: string | null
}): Result<{ resolution: string | null }> {
  const permis = INCIDENT_TRANSITIONS[input.from]
  if (!permis.includes(input.to)) {
    return Err(new InvalidIncidentTransitionError(input.from, input.to, permis))
  }

  const saisie = input.resolution?.trim() || null
  const exige = (INCIDENT_STATUSES_REQUIRING_RESOLUTION as readonly IncidentStatus[]).includes(
    input.to
  )
  if (!exige) return Ok({ resolution: null })

  const resolution = saisie ?? input.currentResolution
  if (!resolution || resolution.length < INCIDENT_RESOLUTION_MIN_LENGTH) {
    return Err(new IncidentResolutionRequiredError(input.to, INCIDENT_RESOLUTION_MIN_LENGTH))
  }
  return Ok({ resolution })
}

// ------------------------------------------------------------------ suivi

/*
libellés des statuts dans le suivi d'un incident
*/
const LIBELLES_STATUT: Readonly<Record<IncidentStatus, string>> = {
  open: 'Ouvert',
  in_progress: 'En cours',
  resolved: 'Résolu',
  closed: 'Clos',
}

/** Ligne de suivi d'un changement de statut. */
export function statusChangeNote(
  from: IncidentStatus,
  to: IncidentStatus,
  resolution: string | null
): string {
  const base =
    from === 'resolved' && to === 'in_progress'
      ? `Dossier rouvert : ${LIBELLES_STATUT[from]} → ${LIBELLES_STATUT[to]}.`
      : `Statut : ${LIBELLES_STATUT[from]} → ${LIBELLES_STATUT[to]}.`
  return resolution && (to === 'resolved' || to === 'closed') ? `${base} ${resolution}` : base
}

/** Ligne de suivi de l'ouverture manuelle d'un dossier. */
export function openingNote(reference: string): string {
  return `Incident ${reference} déclaré.`
}

/**
 * Note du super administrateur : premier problème, ou `null`. Un dossier clos est
 * archivé : plus aucune note.
 */
export function noteProblem(status: IncidentStatus, content: string): string | null {
  const texte = content.trim()
  if (status === 'closed') return 'Le dossier est clos : il ne peut plus recevoir de note.'
  if (texte.length < INCIDENT_NOTE_MIN_LENGTH) return 'La note est vide.'
  if (texte.length > INCIDENT_NOTE_MAX_LENGTH) {
    return `La note dépasse ${INCIDENT_NOTE_MAX_LENGTH} caractères.`
  }
  return null
}

// -------------------------------------------------------------- déclaration

/**
 * Déclaration pour le compte d'un client → dossier à ouvrir. Le titre, la
 * catégorie et la gravité viennent de la nature du constat ; le déclarant est
 * conservé avec le dossier.
 */
export function declarationDraft(
  input: IncidentDeclarationInput,
  now: Date
): Result<IncidentDraft, DomainError> {
  const description = input.description.trim()
  const reporterName = input.reporterName.trim()
  const reporterContact = input.reporterContact.trim()
  const refus = (message: string, field: string) =>
    Err(new BusinessRuleViolation('E_INVALID_INCIDENT_DECLARATION', message, { field }))

  if (Number.isNaN(input.occurredAt.getTime())) {
    return refus('La date du constat est invalide.', 'occurredAt')
  }
  if (input.occurredAt.getTime() > now.getTime() + INCIDENT_DECLARATION_FUTURE_TOLERANCE_MS) {
    return refus('La date du constat ne peut pas être dans le futur.', 'occurredAt')
  }
  if (description.length === 0) return refus('Décrivez le problème constaté.', 'description')
  if (description.length > INCIDENT_DESCRIPTION_MAX_LENGTH) {
    return refus(
      `La description dépasse ${INCIDENT_DESCRIPTION_MAX_LENGTH} caractères.`,
      'description'
    )
  }
  if (reporterName.length === 0) return refus('Renseignez le nom du déclarant.', 'reporterName')
  if (reporterName.length > INCIDENT_DECLARATION_REPORTER_NAME_MAX_LENGTH) {
    return refus('Le nom du déclarant est trop long.', 'reporterName')
  }
  if (reporterContact.length === 0) {
    return refus('Renseignez les coordonnées du déclarant.', 'reporterContact')
  }
  if (reporterContact.length > INCIDENT_DECLARATION_REPORTER_CONTACT_MAX_LENGTH) {
    return refus('Les coordonnées du déclarant sont trop longues.', 'reporterContact')
  }

  const profil = INCIDENT_DECLARATION_PROFILES[input.nature]
  return Ok({
    organizationId: input.organizationId,
    vehicleId: input.vehicleId,
    category: profil.category,
    severity: profil.severity,
    title: INCIDENT_DECLARATION_NATURE_LABELS[input.nature],
    description,
    occurredAt: input.occurredAt,
    declaration: { nature: input.nature, reporterName, reporterContact },
  })
}

/** Ligne de suivi de l'ouverture d'un dossier déclaré pour le client. */
export function declarationNote(reference: string, declaration: IncidentDeclaration): string {
  return `Incident ${reference} déclaré pour le compte du client — signalé par ${declaration.reporterName} (${declaration.reporterContact}).`
}

// ------------------------------------------------------------------ origine

/**
 * Origine d'un dossier : une déclaration pour le client l'emporte ; sinon un
 * auteur signifie une ouverture par le super administrateur ; sans auteur,
 * c'est la chaîne événement → alerte → incident (automatique).
 */
export function incidentSource(dossier: {
  readonly declaration: unknown
  readonly openedBy: unknown
}): IncidentSource {
  if (dossier.declaration) return 'client_report'
  if (dossier.openedBy) return 'sisbm_report'
  return 'alert_center'
}
