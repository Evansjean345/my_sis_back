import PDFDocument from 'pdfkit'
import type { EventReportDocument, EventReportRenderer } from '#application/report/ports'
import { EVENT_FAMILIES } from '#domain/event/code_legacy/event/event_families'
import { EVENT_SEVERITIES } from '#domain/event/code_legacy/event/event_severities'
import {
  EVENT_FAMILY_SHORT_LABELS,
  EVENT_SEVERITY_LABELS,
} from '#domain/report/code_legacy/report/event_report'
import { type EventReportColumn } from '#domain/report/event_report_columns'
import {
  eventReportCell,
  eventReportHeaders,
  formatReportDateTime,
} from '#domain/report/event_report_policy'

const BLEU = '#0b3d63'
const GRIS = '#f1f5f9'
const TEXTE = '#0f172a'
const DISCRET = '#475569'
const ROUGE = '#b91c1c'
const ORANGE = '#b45309'

/** Poids relatif des colonnes : la largeur de la page est répartie selon ces poids. */
const POIDS: Readonly<Record<EventReportColumn, number>> = {
  occurredAt: 1.25,
  organization: 1.4,
  vehicle: 1,
  family: 0.95,
  event: 2,
  severity: 1,
  detail: 2,
  speed: 0.75,
  threshold: 0.7,
  actual: 0.8,
  address: 2.2,
  location: 1.45,
  receivedAt: 1.25,
}

const MARGE = 30
const TAILLE = 7.5
const PADDING = 3

/**
 * Rapport d'événements au format PDF (A4 paysage) : bandeau SISBM CORE,
 * filtres, synthèse (total, gravités, familles), tableau paginé avec en-tête
 * répété et numéros de page.
 */
export class PdfEventReportRenderer implements EventReportRenderer {
  readonly format = 'pdf' as const

  render(doc: EventReportDocument): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const pdf = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: MARGE,
        bufferPages: true,
        info: { Title: `SISBM CORE — ${doc.report.title}`, Author: 'SISBM CORE' },
      })
      const morceaux: Buffer[] = []
      pdf.on('data', (b: Buffer) => morceaux.push(b))
      pdf.on('end', () => resolve(Buffer.concat(morceaux)))
      pdf.on('error', reject)
      try {
        this.dessiner(pdf, doc)
        pdf.end()
      } catch (err) {
        reject(err)
      }
    })
  }

  private dessiner(pdf: PDFKit.PDFDocument, doc: EventReportDocument) {
    const largeur = pdf.page.width - 2 * MARGE
    const bas = pdf.page.height - MARGE - 14

    // Bandeau
    pdf.rect(0, 0, pdf.page.width, 48).fill(BLEU)
    pdf
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(15)
      .text('SISBM CORE', MARGE, 16, { lineBreak: false })
    pdf
      .font('Helvetica')
      .fontSize(11)
      .text(doc.report.title, MARGE, 18, { width: largeur, align: 'right' })

    // Filtres
    let y = 60
    pdf.fillColor(DISCRET).font('Helvetica').fontSize(8.5)
    for (const ligne of [
      ...doc.filterLines,
      `Généré le ${formatReportDateTime(doc.generatedAt.toISOString())}`,
    ]) {
      pdf.text(ligne, MARGE, y, { width: largeur })
      y = pdf.y + 1
    }

    // Synthèse
    y += 6
    const cases: Array<{ label: string; valeur: number; couleur: string }> = [
      { label: 'Total', valeur: doc.totals.total, couleur: BLEU },
      ...EVENT_SEVERITIES.map((s) => ({
        label: EVENT_SEVERITY_LABELS[s],
        valeur: doc.totals.bySeverity[s],
        couleur: s === 'critical' ? ROUGE : s === 'warning' ? ORANGE : DISCRET,
      })),
      ...EVENT_FAMILIES.filter((f) => doc.totals.byFamily[f] > 0).map((f) => ({
        label: EVENT_FAMILY_SHORT_LABELS[f],
        valeur: doc.totals.byFamily[f],
        couleur: DISCRET,
      })),
    ]
    const largeurCase = Math.min(96, (largeur - (cases.length - 1) * 6) / cases.length)
    cases.forEach((c, i) => {
      const x = MARGE + i * (largeurCase + 6)
      pdf.roundedRect(x, y, largeurCase, 34, 4).lineWidth(0.6).strokeColor('#cbd5e1').stroke()
      pdf
        .fillColor(c.couleur)
        .font('Helvetica-Bold')
        .fontSize(12)
        .text(c.valeur.toLocaleString('fr-FR'), x + 6, y + 5, {
          width: largeurCase - 12,
          lineBreak: false,
        })
      pdf
        .fillColor(DISCRET)
        .font('Helvetica')
        .fontSize(7)
        .text(c.label, x + 6, y + 21, { width: largeurCase - 12, lineBreak: false, ellipsis: true })
    })
    y += 44

    if (doc.truncated) {
      pdf
        .fillColor(ORANGE)
        .font('Helvetica-Bold')
        .fontSize(8)
        .text(
          `Les ${doc.rows.length.toLocaleString('fr-FR')} événements les plus récents sur ${doc.totals.total.toLocaleString('fr-FR')} (limite du PDF). Utilisez Excel ou réduisez la période pour tout exporter.`,
          MARGE,
          y,
          { width: largeur }
        )
      y = pdf.y + 6
    }

    // Tableau
    const colonnes = doc.report.columns
    const total = colonnes.reduce((s, c) => s + POIDS[c], 0)
    const largeurs = colonnes.map((c) => (POIDS[c] / total) * largeur)
    const entetes = eventReportHeaders(colonnes)

    const hauteurLigne = (textes: string[], police: string) => {
      pdf.font(police).fontSize(TAILLE)
      return (
        Math.max(
          ...textes.map((t, k) =>
            pdf.heightOfString(t || ' ', { width: largeurs[k] - 2 * PADDING })
          )
        ) +
        2 * PADDING
      )
    }

    const dessinerLigne = (
      textes: string[],
      yLigne: number,
      h: number,
      opts: { entete?: boolean; fond?: string; critique?: boolean }
    ) => {
      if (opts.fond) pdf.rect(MARGE, yLigne, largeur, h).fill(opts.fond)
      let x = MARGE
      textes.forEach((t, k) => {
        const gravite = colonnes[k] === 'severity' && opts.critique
        pdf
          .fillColor(opts.entete ? '#ffffff' : gravite ? ROUGE : TEXTE)
          .font(opts.entete || gravite ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(TAILLE)
          .text(t, x + PADDING, yLigne + PADDING, { width: largeurs[k] - 2 * PADDING })
        x += largeurs[k]
      })
    }

    const dessinerEntete = (yEntete: number) => {
      const h = hauteurLigne(entetes, 'Helvetica-Bold')
      dessinerLigne(entetes, yEntete, h, { entete: true, fond: BLEU })
      return yEntete + h
    }

    y = dessinerEntete(y)
    if (doc.rows.length === 0) {
      pdf
        .fillColor(DISCRET)
        .font('Helvetica')
        .fontSize(9)
        .text('Aucun événement sur cette période.', MARGE, y + 8, {
          width: largeur,
          align: 'center',
        })
    }
    doc.rows.forEach((row, i) => {
      const textes = colonnes.map((c) => eventReportCell(row, c).texte)
      const h = hauteurLigne(textes, 'Helvetica')
      if (y + h > bas) {
        pdf.addPage()
        y = dessinerEntete(MARGE)
      }
      dessinerLigne(textes, y, h, {
        fond: i % 2 === 1 ? GRIS : undefined,
        critique: row.severity === 'critical',
      })
      y += h
    })

    // Pied de page : numérotation
    const pages = pdf.bufferedPageRange()
    for (let p = 0; p < pages.count; p++) {
      pdf.switchToPage(pages.start + p)
      // Texte dans la marge du bas : sans cela, pdfkit ouvrirait une page vide.
      pdf.page.margins.bottom = 0
      pdf
        .fillColor(DISCRET)
        .font('Helvetica')
        .fontSize(7)
        .text(
          `SISBM CORE — ${doc.report.title} — page ${p + 1} / ${pages.count}`,
          MARGE,
          pdf.page.height - MARGE - 4,
          { width: largeur, align: 'right', lineBreak: false }
        )
    }
  }
}
