import {
  EVENT_REPORT_COLUMN_LABELS as COLONNES_HISTORIQUES_LIBELLES,
  EVENT_REPORT_COLUMNS as COLONNES_HISTORIQUES,
  EVENT_REPORT_DEFAULT_COLUMNS as COLONNES_HISTORIQUES_DEFAUT,
} from '#domain/report/code_legacy/report/event_report'

/**
 * =========================================================================
 *  RAPPORTS D'ÉVÉNEMENTS — colonnes (référentiel en vigueur)
 * =========================================================================
 *
 * Colonnes du référentiel historique (`code_legacy/report/event_report.ts`,
 * non modifié) + « Adresse » : adresse lisible du lieu de l'événement,
 * remplie par le géocodage inverse (`events.address`, worker
 * `sisbm:geocode:addresses`). Placée juste avant la position GPS.
 *
 * Mêmes noms que le référentiel historique : importer d'ICI, jamais du
 * fichier historique, pour avoir la colonne « Adresse ».
 */

type ColonneHistorique = (typeof COLONNES_HISTORIQUES)[number]

const avant = (colonnes: readonly ColonneHistorique[], repere: ColonneHistorique) => {
  const i = colonnes.indexOf(repere)
  return i < 0
    ? ([...colonnes, 'address'] as const)
    : ([...colonnes.slice(0, i), 'address', ...colonnes.slice(i)] as const)
}

/** Toutes les colonnes, dans l'ordre d'affichage. */
export const EVENT_REPORT_COLUMNS = avant(COLONNES_HISTORIQUES, 'location') as readonly (
  ColonneHistorique | 'address'
)[]
export type EventReportColumn = ColonneHistorique | 'address'

export const EVENT_REPORT_COLUMN_LABELS: Readonly<Record<EventReportColumn, string>> = {
  ...COLONNES_HISTORIQUES_LIBELLES,
  address: 'Adresse',
}

/** Colonnes des rapports standards (et par défaut d'un rapport personnalisé). */
export const EVENT_REPORT_DEFAULT_COLUMNS: readonly EventReportColumn[] = avant(
  COLONNES_HISTORIQUES_DEFAUT,
  'location'
)
