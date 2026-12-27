import ExcelJS from 'exceljs'
import type { EventReportDocument, EventReportRenderer } from '#application/report/ports'
import { EVENT_FAMILIES, EVENT_FAMILY_LABELS } from '#domain/event/code_legacy/event/event_families'
import { EVENT_SEVERITIES } from '#domain/event/code_legacy/event/event_severities'
import { EVENT_SEVERITY_LABELS } from '#domain/report/code_legacy/report/event_report'
import { type EventReportColumn } from '#domain/report/event_report_columns'
import {
  eventReportCell,
  eventReportHeaders,
  formatReportDateTime,
} from '#domain/report/event_report_policy'

/** Bleu SISBM CORE (en-têtes). */
const BLEU = 'FF0B3D63'
const GRIS = 'FFF1F5F9'

/** Largeur des colonnes (caractères). */
const LARGEURS: Readonly<Record<EventReportColumn, number>> = {
  occurredAt: 20,
  organization: 26,
  vehicle: 16,
  family: 14,
  event: 36,
  severity: 15,
  detail: 36,
  speed: 14,
  threshold: 12,
  actual: 15,
  address: 40,
  location: 24,
  receivedAt: 20,
}

const DATES: ReadonlySet<EventReportColumn> = new Set(['occurredAt', 'receivedAt'])
const NOMBRES: ReadonlySet<EventReportColumn> = new Set(['speed', 'threshold', 'actual'])

/**
 * Rapport d'événements au format Excel (.xlsx) :
 *   « Événements »  en-tête (titre, filtres), tableau filtrable, en-tête figé ;
 *   « Synthèse »    volumes par famille et par gravité.
 */
export class ExcelEventReportRenderer implements EventReportRenderer {
  readonly format = 'xlsx' as const

  async render(doc: EventReportDocument): Promise<Buffer> {
    const classeur = new ExcelJS.Workbook()
    classeur.creator = 'SISBM CORE'
    classeur.created = doc.generatedAt

    const colonnes = doc.report.columns
    const feuille = classeur.addWorksheet('Événements', {
      views: [{ state: 'frozen', ySplit: 0 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    })
    feuille.columns = colonnes.map((c) => ({ key: c, width: LARGEURS[c] }))

    // En-tête du rapport
    const titre = feuille.addRow([`SISBM CORE — ${doc.report.title}`])
    titre.font = { bold: true, size: 14, color: { argb: BLEU } }
    for (const ligne of doc.filterLines)
      feuille.addRow([ligne]).font = { color: { argb: 'FF475569' } }
    feuille.addRow([`Généré le ${formatReportDateTime(doc.generatedAt.toISOString())}`]).font = {
      color: { argb: 'FF475569' },
    }
    if (doc.truncated) {
      feuille.addRow([
        `Attention : ${doc.rows.length.toLocaleString('fr-FR')} événements les plus récents sur ${doc.totals.total.toLocaleString('fr-FR')} (limite du format). Réduisez la période ou ajoutez des filtres pour tout exporter.`,
      ]).font = { bold: true, color: { argb: 'FFB45309' } }
    }
    feuille.addRow([])

    // Tableau
    const entete = feuille.addRow(eventReportHeaders(colonnes))
    const ligneEntete = entete.number
    entete.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLEU } }
      cell.alignment = { vertical: 'middle' }
    })
    entete.height = 20

    for (const [i, row] of doc.rows.entries()) {
      const ligne = feuille.addRow(colonnes.map((c) => eventReportCell(row, c).valeur))
      if (i % 2 === 1) {
        ligne.eachCell({ includeEmpty: true }, (cell) => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS } }
        })
      }
      if (row.severity === 'critical') {
        const k = colonnes.indexOf('severity')
        if (k >= 0) ligne.getCell(k + 1).font = { bold: true, color: { argb: 'FFB91C1C' } }
      }
    }
    colonnes.forEach((c, k) => {
      const col = feuille.getColumn(k + 1)
      if (DATES.has(c)) col.numFmt = 'dd/mm/yyyy hh:mm:ss'
      if (NOMBRES.has(c)) col.numFmt = '#,##0.##'
      if (c === 'detail' || c === 'event') col.alignment = { wrapText: true, vertical: 'top' }
    })
    if (doc.rows.length === 0) feuille.addRow(['Aucun événement sur cette période.'])

    feuille.views = [{ state: 'frozen', ySplit: ligneEntete }]
    feuille.autoFilter = {
      from: { row: ligneEntete, column: 1 },
      to: { row: ligneEntete + Math.max(doc.rows.length, 1), column: colonnes.length },
    }

    // Synthèse
    const synthese = classeur.addWorksheet('Synthèse')
    synthese.columns = [{ width: 34 }, { width: 14 }]
    synthese.addRow([`SISBM CORE — ${doc.report.title}`]).font = {
      bold: true,
      size: 14,
      color: { argb: BLEU },
    }
    for (const ligne of doc.filterLines) synthese.addRow([ligne])
    synthese.addRow([])
    const total = synthese.addRow(['Total des événements', doc.totals.total])
    total.font = { bold: true }
    synthese.addRow(['Événements exportés', doc.rows.length])
    synthese.addRow([])
    const parFamille = synthese.addRow(['Par famille', 'Nombre'])
    parFamille.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    parFamille.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLEU } }
    })
    for (const f of EVENT_FAMILIES)
      synthese.addRow([EVENT_FAMILY_LABELS[f], doc.totals.byFamily[f]])
    synthese.addRow([])
    const parGravite = synthese.addRow(['Par gravité', 'Nombre'])
    parGravite.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    parGravite.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLEU } }
    })
    for (const s of EVENT_SEVERITIES) {
      synthese.addRow([EVENT_SEVERITY_LABELS[s], doc.totals.bySeverity[s]])
    }

    return Buffer.from(await classeur.xlsx.writeBuffer())
  }
}
