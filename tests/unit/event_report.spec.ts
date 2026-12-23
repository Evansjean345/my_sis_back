import { test } from '@japa/runner'
import ExcelJS from 'exceljs'
import type { AuditLogger, ExecutionContext } from '#application/ports'
import type { EventReportReader } from '#application/report/ports'
import {
  ExportEventReport,
  PreviewEventReport,
} from '#application/report/use_cases/event_report_use_cases'
import { EVENT_REPORT_MAX_ROWS } from '#domain/report/code_legacy/report/event_report'
import { EVENT_REPORT_DEFAULT_COLUMNS } from '#domain/report/event_report_columns'
import {
  emptyEventReportTotals,
  eventReportCell,
  eventReportFileName,
  eventReportOptions,
  resolveEventReport,
  type EventReportCriteria,
  type EventReportRequest,
  type EventReportRow,
} from '#domain/report/event_report_policy'
import { ExcelEventReportRenderer } from '#infrastructure/reports/excel_event_report_renderer'
import { PdfEventReportRenderer } from '#infrastructure/reports/pdf_event_report_renderer'

const ORG = '11111111-1111-4111-8111-111111111111'
const AUTRE_ORG = '22222222-2222-4222-8222-222222222222'
const V1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const V_AUTRE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NOW = new Date('2026-12-15T12:00:00.000Z')

const jour = (d: string, fin = false) => new Date(`${d}T${fin ? '23:59:59.999' : '00:00:00.000'}Z`)

const demande = (over: Partial<EventReportRequest> = {}): EventReportRequest => ({
  kind: 'standard',
  template: 'all',
  from: jour('2026-12-01'),
  to: jour('2026-12-15', true),
  format: 'xlsx',
  ...over,
})

const ligne = (over: Partial<EventReportRow> = {}): EventReportRow => ({
  occurredAt: '2026-12-14T08:05:09.000Z',
  receivedAt: '2026-12-14T08:05:10.000Z',
  organizationName: 'Transports Koné',
  registration: '1002 KN 01',
  family: 'driving',
  type: 'overspeed',
  severity: 'warning',
  detail: 'Autoroute du Nord',
  address: 'Boulevard Latrille, Cocody, Abidjan',
  latitude: 5.33641,
  longitude: -4.02672,
  speedKph: 112.5,
  thresholdValue: 90,
  actualValue: 112.5,
  ...over,
})

test.group('rapports d’événements · règles', () => {
  test('rapport standard : modèle prédéfini, colonnes par défaut, périmètre de l’appelant', ({
    assert,
  }) => {
    const r = resolveEventReport(demande({ template: 'security' }), ORG)
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.title, 'Événements de sécurité')
    assert.deepEqual(r.value.criteria.families, ['security'])
    assert.equal(r.value.criteria.organizationId, ORG)
    assert.deepEqual(r.value.columns, [...EVENT_REPORT_DEFAULT_COLUMNS])
    // Les filtres d'un rapport personnalisé sont ignorés pour un rapport standard.
    const ignore = resolveEventReport(
      demande({ template: 'critical', types: ['overspeed'], vehicleIds: [V1] }),
      ORG
    )
    assert.deepEqual(ignore.ok ? ignore.value.criteria : null, {
      organizationId: ORG,
      from: jour('2026-12-01'),
      to: jour('2026-12-15', true),
      types: [],
      families: [],
      severities: ['critical'],
      vehicleIds: [],
    })
  })

  test('rapport personnalisé : événements, gravité, véhicules et colonnes choisis', ({
    assert,
  }) => {
    const r = resolveEventReport(
      demande({
        kind: 'custom',
        template: undefined,
        format: 'pdf',
        types: ['overspeed', 'overspeed', 'geofence_entry'],
        families: ['security'],
        severities: ['critical', 'warning'],
        vehicleIds: [V1],
        columns: ['severity', 'occurredAt', 'vehicle'],
      }),
      ORG
    )
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.title, 'Rapport personnalisé')
    assert.deepEqual(r.value.criteria.types, ['overspeed', 'geofence_entry'])
    assert.deepEqual(r.value.criteria.families, ['security'])
    assert.deepEqual(r.value.criteria.severities, ['critical', 'warning'])
    assert.deepEqual(r.value.criteria.vehicleIds, [V1])
    // Colonnes dans l'ordre du référentiel, pas dans l'ordre coché.
    assert.deepEqual(r.value.columns, ['occurredAt', 'vehicle', 'severity'])
    assert.equal(r.value.format, 'pdf')
  })

  test('période : début ≤ fin, 93 jours au plus', ({ assert }) => {
    const inverse = resolveEventReport(
      demande({ from: jour('2026-12-15'), to: jour('2026-12-01', true) }),
      ORG
    )
    assert.isFalse(inverse.ok)
    const longue = resolveEventReport(
      demande({ from: jour('2026-01-01'), to: jour('2026-12-15', true) }),
      ORG
    )
    assert.match(longue.ok ? '' : longue.error.message, /93 jours/)
    const limite = resolveEventReport(
      demande({ from: jour('2026-09-13'), to: jour('2026-12-14', true) }),
      ORG
    )
    assert.isTrue(limite.ok)
  })

  test('valeurs inconnues refusées', ({ assert }) => {
    for (const over of [
      { template: 'inconnu' },
      { format: 'csv' },
      { kind: 'custom' as const, types: ['inconnu'] },
      { kind: 'custom' as const, columns: ['inconnue'] },
      { kind: 'custom' as const, severities: ['grave'] },
    ]) {
      const r = resolveEventReport(demande(over), ORG)
      assert.isFalse(r.ok, JSON.stringify(over))
      if (!r.ok) assert.equal(r.error.code, 'E_INVALID_EVENT_REPORT')
    }
  })

  test('mise en forme des cellules et nom du fichier', ({ assert }) => {
    const l = ligne()
    assert.equal(eventReportCell(l, 'occurredAt').texte, '14/12/2026 08:05:09')
    assert.instanceOf(eventReportCell(l, 'occurredAt').valeur, Date)
    assert.equal(eventReportCell(l, 'event').texte, 'Excès de vitesse')
    assert.equal(eventReportCell(l, 'family').texte, 'Conduite')
    assert.equal(eventReportCell(l, 'severity').texte, 'Avertissement')
    assert.equal(eventReportCell(l, 'location').texte, '5.33641, -4.02672')
    assert.equal(eventReportCell(l, 'speed').valeur, 112.5)
    assert.equal(eventReportCell(ligne({ latitude: null }), 'location').texte, '')
    assert.equal(eventReportCell(l, 'address').texte, 'Boulevard Latrille, Cocody, Abidjan')
    assert.equal(eventReportCell(ligne({ address: null }), 'address').texte, '')
    const r = resolveEventReport(demande({ template: 'security', format: 'pdf' }), ORG)
    assert.equal(
      r.ok ? eventReportFileName(r.value) : '',
      'rapport-evenements-securite-2026-12-01-2026-12-15.pdf'
    )
  })

  test('options : 7 modèles, 5 familles, 36 événements, Excel et PDF', ({ assert }) => {
    const o = eventReportOptions()
    assert.lengthOf(o.templates, 7)
    assert.lengthOf(o.families, 5)
    assert.equal(
      o.families.reduce((n, f) => n + f.events.length, 0),
      36
    )
    assert.deepEqual(o.formats, ['xlsx', 'pdf'])
    // Colonne « Adresse » (géocodage) : juste avant la position, cochée par défaut.
    const cles = o.columns.map((c) => c.value)
    assert.equal(cles.indexOf('address'), cles.indexOf('location') - 1)
    assert.include(o.defaultColumns, 'address')
    assert.equal(o.columns.find((c) => c.value === 'address')?.label, 'Adresse')
  })
})

// =========================================================================
//  Cas d'usage
// =========================================================================

function lecteur(rows: EventReportRow[], total = rows.length) {
  const lus: Array<{ criteria: EventReportCriteria; limit: number }> = []
  const reader: EventReportReader = {
    totals: async () => {
      const t = emptyEventReportTotals()
      t.total = total
      t.byFamily.driving = total
      t.bySeverity.warning = total
      return t
    },
    rows: async (criteria, limit) => {
      lus.push({ criteria, limit })
      return rows.slice(0, limit)
    },
    vehiclesInScope: async (org, ids) =>
      ids
        .filter((id) => id === V1 || (org === null && id === V_AUTRE))
        .map((id) => ({ id, registration: id === V1 ? '1002 KN 01' : '9999 ZZ 01' })),
    organizationName: async (id) => (id === ORG ? 'Transports Koné' : 'Autre'),
  }
  return { reader, lus }
}

const contexte: ExecutionContext = {
  actorId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  actorType: 'user',
  organizationId: ORG,
}

test.group('rapports d’événements · cas d’usage', () => {
  test('aperçu : volumes, premières lignes en texte, filtres lisibles', async ({ assert }) => {
    const { reader } = lecteur([ligne(), ligne({ severity: 'critical' })], 57)
    const r = await new PreviewEventReport(reader).execute({
      organizationId: ORG,
      request: demande({ kind: 'custom', vehicleIds: [V1], columns: ['occurredAt', 'severity'] }),
    })
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.totals.total, 57)
    assert.deepEqual(r.value.rows[1], ['14/12/2026 08:05:09', 'Critique'])
    assert.deepEqual(
      r.value.columns.map((c) => c.label),
      ['Date et heure', 'Gravité']
    )
    assert.include(r.value.filterLines.join('\n'), 'Client : Transports Koné')
    assert.include(r.value.filterLines.join('\n'), 'Véhicules : 1002 KN 01')
  })

  test('un client ne vise jamais le véhicule d’une autre organisation', async ({ assert }) => {
    const { reader } = lecteur([ligne()])
    const r = await new PreviewEventReport(reader).execute({
      organizationId: ORG,
      request: demande({ kind: 'custom', vehicleIds: [V1, V_AUTRE] }),
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.match(r.error.message, /n'appartient pas à ce client/)
    // L'exploitant (toutes organisations) le peut.
    const admin = await new PreviewEventReport(reader).execute({
      organizationId: null,
      request: demande({ kind: 'custom', vehicleIds: [V1, V_AUTRE] }),
    })
    assert.isTrue(admin.ok)
  })

  test('export : fichier, limite du format, trace d’audit « report.created »', async ({
    assert,
  }) => {
    const { reader, lus } = lecteur([ligne(), ligne()], 9_000)
    const audits: Array<Record<string, unknown>> = []
    const audit: AuditLogger = { record: async (e) => void audits.push(e) }
    const r = await new ExportEventReport(
      reader,
      [{ format: 'pdf', render: async () => Buffer.from('%PDF-test') }],
      audit,
      { now: () => NOW }
    ).execute({
      organizationId: AUTRE_ORG,
      request: demande({ template: 'driving', format: 'pdf' }),
      context: contexte,
    })
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.contentType, 'application/pdf')
    assert.equal(r.value.fileName, 'rapport-evenements-conduite-2026-12-01-2026-12-15.pdf')
    assert.equal(lus[0].limit, EVENT_REPORT_MAX_ROWS.pdf)
    assert.isTrue(r.value.truncated)
    assert.lengthOf(audits, 1)
    assert.equal(audits[0].action, 'report.created')
    assert.equal((audits[0].context as ExecutionContext).organizationId, AUTRE_ORG)
    assert.equal((audits[0].metadata as Record<string, unknown>).total, 9_000)
  })
})

// =========================================================================
//  Fichiers générés (Excel relu, PDF valide)
// =========================================================================

test.group('rapports d’événements · fichiers', () => {
  const documentDe = (rows: EventReportRow[]) => {
    const r = resolveEventReport(demande({ template: 'all' }), ORG)
    if (!r.ok) throw new Error('rapport invalide')
    const totals = emptyEventReportTotals()
    totals.total = rows.length
    totals.byFamily.driving = rows.length
    totals.bySeverity.warning = rows.length
    return {
      report: r.value,
      filterLines: ['Période : du 01/12/2026 au 15/12/2026', 'Client : Transports Koné'],
      rows,
      totals,
      truncated: false,
      generatedAt: NOW,
    }
  }

  test('Excel : feuilles « Événements » et « Synthèse », en-tête et lignes', async ({ assert }) => {
    const buffer = await new ExcelEventReportRenderer().render(
      documentDe([ligne(), ligne({ type: 'power_cut', family: 'security', severity: 'critical' })])
    )
    const classeur = new ExcelJS.Workbook()
    await classeur.xlsx.load(buffer as any)
    const feuille = classeur.getWorksheet('Événements')!
    assert.exists(classeur.getWorksheet('Synthèse'))
    const valeurs: string[] = []
    feuille.eachRow((row) => valeurs.push(JSON.stringify(row.values)))
    const tout = valeurs.join('\n')
    assert.include(tout, 'Date et heure')
    assert.include(tout, 'Excès de vitesse')
    assert.include(tout, "Coupure de l'alimentation principale")
    assert.include(tout, 'Critique')
  })

  test('PDF : document valide, une page par tranche de lignes', async ({ assert }) => {
    const court = await new PdfEventReportRenderer().render(documentDe([ligne()]))
    assert.equal(court.subarray(0, 5).toString(), '%PDF-')
    const pages = (b: Buffer) => (b.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length
    assert.equal(pages(court), 1)
    const long = await new PdfEventReportRenderer().render(
      documentDe(Array.from({ length: 120 }, (_, i) => ligne({ detail: `Ligne ${i}` })))
    )
    assert.isAbove(pages(long), 2)
    const vide = await new PdfEventReportRenderer().render(documentDe([]))
    assert.equal(pages(vide), 1)
  })
})
