import { BusinessRuleViolation, Err, Ok, type Result } from '#domain/kernel'
import { EVENT_CATALOGUE } from '#domain/event/code_legacy/event/event_catalogue'
import { EVENT_CODES, type EventCode } from '#domain/event/code_legacy/event/event_codes'
import {
  EVENT_FAMILIES,
  EVENT_FAMILY_LABELS,
  type EventFamily,
} from '#domain/event/code_legacy/event/event_families'
import {
  EVENT_SEVERITIES,
  type EventSeverity,
} from '#domain/event/code_legacy/event/event_severities'
import {
  EVENT_FAMILY_SHORT_LABELS,
  EVENT_REPORT_FORMATS,
  EVENT_REPORT_MAX_DAYS,
  EVENT_REPORT_MAX_VEHICLES,
  EVENT_SEVERITY_LABELS,
  STANDARD_EVENT_REPORT_KEYS,
  STANDARD_EVENT_REPORTS,
  type EventReportFormat,
  type StandardEventReportKey,
} from '#domain/report/code_legacy/report/event_report'
import {
  EVENT_REPORT_COLUMN_LABELS,
  EVENT_REPORT_COLUMNS,
  EVENT_REPORT_DEFAULT_COLUMNS,
  type EventReportColumn,
} from '#domain/report/event_report_columns'

/**
 * =========================================================================
 *  RAPPORTS D'ÉVÉNEMENTS — règles (fonctions pures)
 * =========================================================================
 *
 *   - période obligatoire : début ≤ fin, 93 jours au plus ;
 *   - rapport STANDARD : un modèle prédéfini, colonnes par défaut ;
 *   - rapport PERSONNALISÉ : types / familles, gravités, véhicules et colonnes
 *     au choix (vide = tous) ; au moins une colonne ;
 *   - le périmètre (organisation) est fixé par l'appelant, jamais par la demande
 *     d'un client.
 */

/** Critères de lecture des événements (le périmètre est déjà décidé). */
export interface EventReportCriteria {
  /** `null` : toutes les organisations (exploitant). */
  organizationId: string | null
  from: Date
  to: Date
  /** Vide : tous. Types ET familles se cumulent (OU) : un type coché ou une famille entière. */
  types: EventCode[]
  families: EventFamily[]
  severities: EventSeverity[]
  vehicleIds: string[]
}

/** Demande telle que reçue (validée en forme par la présentation). */
export interface EventReportRequest {
  kind: 'standard' | 'custom'
  /** Rapport standard : modèle prédéfini. */
  template?: string
  from: Date
  to: Date
  format?: string
  /** Rapport personnalisé. */
  types?: string[]
  families?: string[]
  severities?: string[]
  vehicleIds?: string[]
  columns?: string[]
}

/** Rapport prêt à lire et à mettre en forme. */
export interface ResolvedEventReport {
  kind: 'standard' | 'custom'
  template: StandardEventReportKey | null
  title: string
  criteria: EventReportCriteria
  columns: EventReportColumn[]
  format: EventReportFormat
}

/** Ligne d'un rapport (lecture de la table `events`). */
export interface EventReportRow {
  occurredAt: string
  receivedAt: string
  organizationName: string | null
  registration: string | null
  family: EventFamily | null
  type: string
  severity: EventSeverity
  detail: string | null
  /** Adresse lisible (géocodage inverse), `null` tant qu'elle n'est pas connue. */
  address: string | null
  latitude: number | null
  longitude: number | null
  speedKph: number | null
  thresholdValue: number | null
  actualValue: number | null
}

/** Volumes du rapport, sur TOUTE la période (pas seulement les lignes exportées). */
export interface EventReportTotals {
  total: number
  byFamily: Record<EventFamily, number>
  bySeverity: Record<EventSeverity, number>
}

const MS_JOUR = 86_400_000
const invalide = (message: string, field: string) =>
  Err(new BusinessRuleViolation('E_INVALID_EVENT_REPORT', message, { field }))

const dedoublonner = <T>(valeurs: readonly T[]): T[] => [...new Set(valeurs)]

function inconnues(valeurs: readonly string[], connues: readonly string[]): string[] {
  return valeurs.filter((v) => !connues.includes(v))
}

/** Vérifie la période : début ≤ fin, 93 jours au plus. */
export function eventReportPeriodProblem(from: Date, to: Date): string | null {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 'Période invalide.'
  if (from.getTime() > to.getTime()) return 'La date de début doit précéder la date de fin.'
  if (to.getTime() - from.getTime() > EVENT_REPORT_MAX_DAYS * MS_JOUR) {
    return `La période d'un rapport est limitée à ${EVENT_REPORT_MAX_DAYS} jours.`
  }
  return null
}

/** Résout une demande de rapport (standard ou personnalisé) dans le périmètre donné. */
export function resolveEventReport(
  request: EventReportRequest,
  organizationId: string | null
): Result<ResolvedEventReport, BusinessRuleViolation> {
  const periode = eventReportPeriodProblem(request.from, request.to)
  if (periode) return invalide(periode, 'from')

  const format = (request.format ?? 'xlsx') as EventReportFormat
  if (!EVENT_REPORT_FORMATS.includes(format)) return invalide('Format inconnu.', 'format')

  const base = { organizationId, from: request.from, to: request.to }

  if (request.kind === 'standard') {
    const key = request.template as StandardEventReportKey
    if (!STANDARD_EVENT_REPORT_KEYS.includes(key)) {
      return invalide('Modèle de rapport inconnu.', 'template')
    }
    const modele = STANDARD_EVENT_REPORTS[key]
    return Ok({
      kind: 'standard',
      template: key,
      title: modele.label,
      criteria: {
        ...base,
        types: [...modele.types],
        families: [...modele.families],
        severities: [...modele.severities],
        vehicleIds: [],
      },
      columns: [...EVENT_REPORT_DEFAULT_COLUMNS],
      format,
    })
  }

  const types = dedoublonner(request.types ?? [])
  if (inconnues(types, EVENT_CODES).length) return invalide('Événement inconnu.', 'types')
  const families = dedoublonner(request.families ?? [])
  if (inconnues(families, EVENT_FAMILIES).length) {
    return invalide("Famille d'événements inconnue.", 'families')
  }
  const severities = dedoublonner(request.severities ?? [])
  if (inconnues(severities, EVENT_SEVERITIES).length)
    return invalide('Gravité inconnue.', 'severities')
  const vehicleIds = dedoublonner(request.vehicleIds ?? [])
  if (vehicleIds.length > EVENT_REPORT_MAX_VEHICLES) {
    return invalide(
      `Un rapport porte sur ${EVENT_REPORT_MAX_VEHICLES} véhicules au plus.`,
      'vehicleIds'
    )
  }
  const demandees = request.columns?.length ? request.columns : EVENT_REPORT_DEFAULT_COLUMNS
  if (inconnues(demandees, EVENT_REPORT_COLUMNS).length)
    return invalide('Colonne inconnue.', 'columns')
  // Ordre d'affichage du référentiel, quel que soit l'ordre des cases cochées.
  const columns = EVENT_REPORT_COLUMNS.filter((c) => demandees.includes(c))

  return Ok({
    kind: 'custom',
    template: null,
    title: 'Rapport personnalisé',
    criteria: {
      ...base,
      types: types as EventCode[],
      families: families as EventFamily[],
      severities: severities as EventSeverity[],
      vehicleIds,
    },
    columns,
    format,
  })
}

// -------------------------------------------------------------------------
//  Mise en forme
// -------------------------------------------------------------------------

const deux = (n: number) => String(n).padStart(2, '0')

/** « 15/12/2026 16:04:05 » — heure d'Abidjan (UTC+0, sans heure d'été). */
export function formatReportDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${deux(d.getUTCDate())}/${deux(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${deux(
    d.getUTCHours()
  )}:${deux(d.getUTCMinutes())}:${deux(d.getUTCSeconds())}`
}

/** Intitulé de l'événement (catalogue), ou son code s'il est inconnu. */
export function eventReportLabel(type: string): string {
  return (EVENT_CATALOGUE as Record<string, { label: string } | undefined>)[type]?.label ?? type
}

const nombre = (n: number | null, decimales = 0): string =>
  n === null || !Number.isFinite(n)
    ? ''
    : n.toLocaleString('fr-FR', { maximumFractionDigits: decimales })

/**
 * Valeur d'une cellule. `texte` : chaîne lisible (PDF) ; `valeur` : valeur
 * typée pour Excel (nombre ou date quand c'est pertinent).
 */
export function eventReportCell(
  row: EventReportRow,
  column: EventReportColumn
): { texte: string; valeur: string | number | Date | null } {
  switch (column) {
    case 'occurredAt':
      return { texte: formatReportDateTime(row.occurredAt), valeur: new Date(row.occurredAt) }
    case 'receivedAt':
      return { texte: formatReportDateTime(row.receivedAt), valeur: new Date(row.receivedAt) }
    case 'organization':
      return { texte: row.organizationName ?? '', valeur: row.organizationName }
    case 'vehicle':
      return { texte: row.registration ?? '', valeur: row.registration }
    case 'family': {
      const texte = row.family ? EVENT_FAMILY_SHORT_LABELS[row.family] : ''
      return { texte, valeur: texte || null }
    }
    case 'event': {
      const label = eventReportLabel(row.type)
      return { texte: label, valeur: label }
    }
    case 'severity':
      return {
        texte: EVENT_SEVERITY_LABELS[row.severity],
        valeur: EVENT_SEVERITY_LABELS[row.severity],
      }
    case 'detail':
      return { texte: row.detail ?? '', valeur: row.detail }
    case 'speed':
      return { texte: nombre(row.speedKph, 1), valeur: row.speedKph }
    case 'threshold':
      return { texte: nombre(row.thresholdValue, 2), valeur: row.thresholdValue }
    case 'actual':
      return { texte: nombre(row.actualValue, 2), valeur: row.actualValue }
    case 'address':
      return { texte: row.address ?? '', valeur: row.address }
    case 'location': {
      if (row.latitude === null || row.longitude === null) return { texte: '', valeur: null }
      const texte = `${row.latitude.toFixed(5)}, ${row.longitude.toFixed(5)}`
      return { texte, valeur: texte }
    }
  }
}

/** En-têtes des colonnes choisies. */
export function eventReportHeaders(columns: readonly EventReportColumn[]): string[] {
  return columns.map((c) => EVENT_REPORT_COLUMN_LABELS[c])
}

/** Description lisible des filtres (en-tête du PDF et de la feuille Excel). */
export function eventReportFilterLines(
  report: ResolvedEventReport,
  context: { organizationName: string | null; vehicleRegistrations: string[] }
): string[] {
  const c = report.criteria
  const lignes = [
    `Période : du ${formatReportDateTime(c.from.toISOString())} au ${formatReportDateTime(
      c.to.toISOString()
    )}`,
    `Client : ${context.organizationName ?? 'tous les clients'}`,
  ]
  if (report.kind === 'custom') {
    const familles = c.families.map((f) => EVENT_FAMILY_LABELS[f])
    const types = c.types.map((t) => eventReportLabel(t))
    lignes.push(
      `Événements : ${[...familles, ...types].join(', ') || 'tous'}`,
      `Gravité : ${c.severities.map((s) => EVENT_SEVERITY_LABELS[s]).join(', ') || 'toutes'}`,
      `Véhicules : ${context.vehicleRegistrations.join(', ') || 'tous'}`
    )
  }
  return lignes
}

/** Nom du fichier : « rapport-evenements-securite-2026-12-01-2026-12-15.xlsx ». */
export function eventReportFileName(report: ResolvedEventReport): string {
  const jour = (d: Date) => d.toISOString().slice(0, 10)
  const sujet = report.template ?? 'personnalise'
  const modele: Record<string, string> = {
    all: 'tous',
    security: 'securite',
    driving: 'conduite',
    engine: 'moteur',
    technical: 'technique',
    system: 'systeme',
    critical: 'critiques',
  }
  return `rapport-evenements-${modele[sujet] ?? sujet}-${jour(report.criteria.from)}-${jour(
    report.criteria.to
  )}.${report.format}`
}

/** Totaux vides (toutes familles et gravités à 0). */
export function emptyEventReportTotals(): EventReportTotals {
  return {
    total: 0,
    byFamily: Object.fromEntries(EVENT_FAMILIES.map((f) => [f, 0])) as Record<EventFamily, number>,
    bySeverity: Object.fromEntries(EVENT_SEVERITIES.map((s) => [s, 0])) as Record<
      EventSeverity,
      number
    >,
  }
}

/**
 * Options d'un rapport, pour l'écran : modèles standards, catalogue des
 * événements par famille, gravités, colonnes, formats et limites.
 */
export function eventReportOptions() {
  return {
    templates: STANDARD_EVENT_REPORT_KEYS.map((key) => {
      const m = STANDARD_EVENT_REPORTS[key]
      return { key, label: m.label, description: m.description }
    }),
    families: EVENT_FAMILIES.map((family) => ({
      family,
      label: EVENT_FAMILY_LABELS[family],
      events: EVENT_CODES.filter((code) => EVENT_CATALOGUE[code].family === family).map((code) => ({
        code,
        label: EVENT_CATALOGUE[code].label,
        severity: EVENT_CATALOGUE[code].severity,
      })),
    })),
    severities: EVENT_SEVERITIES.map((s) => ({ value: s, label: EVENT_SEVERITY_LABELS[s] })),
    columns: EVENT_REPORT_COLUMNS.map((c) => ({ value: c, label: EVENT_REPORT_COLUMN_LABELS[c] })),
    defaultColumns: [...EVENT_REPORT_DEFAULT_COLUMNS],
    formats: [...EVENT_REPORT_FORMATS],
    maxDays: EVENT_REPORT_MAX_DAYS,
    maxVehicles: EVENT_REPORT_MAX_VEHICLES,
  }
}
