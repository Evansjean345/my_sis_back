import { test } from '@japa/runner'
import type { AuditLogger, ExecutionContext } from '#application/ports'
import type { IncidentRepository } from '#application/incident/ports'
import type { TripReader } from '#application/telemetry/ports'
import { OpenIncident } from '#application/incident/use_cases/open_incident'
import { ChangeIncidentStatus } from '#application/incident/use_cases/change_incident_status'
import { ListIncidents } from '#application/incident/use_cases/list_incidents'
import { AddIncidentNote } from '#application/incident/use_cases/add_incident_note'
import { DeclareIncident } from '#application/incident/use_cases/declare_incident'
import { BuildTripReport } from '#application/telemetry/use_cases/build_trip_report'
import {
  INCIDENT_STATUSES,
  INCIDENT_TRANSITIONS,
  type IncidentStatus,
} from '#domain/incident/code_legacy/incident/incident_statuses'
import { INCIDENT_LIST_MAX_PER_PAGE } from '#domain/incident/code_legacy/incident/incident_limits'
import type {
  IncidentDraft,
  IncidentListQuery,
  IncidentStatusChange,
  IncidentView,
} from '#domain/incident/code_legacy/incident/incident_types'
import {
  checkTransition,
  declarationDraft,
  incidentReference,
  incidentSource,
  noteProblem,
  statusChangeNote,
} from '#domain/incident/incident_policy'
import type {
  IncidentTimelineDraft,
  IncidentTimelineEntry,
} from '#domain/incident/code_legacy/incident/incident_timeline'
import type { VehicleTripStats } from '#domain/telemetry/code_legacy/trip/trip_report_types'
import { tripReportRange, tripReportTotals } from '#domain/telemetry/trip_reading_policy'

/**
 * =========================================================================
 *  ESPACE CLIENT — incidents et rapport de trajets (sans base)
 * =========================================================================
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const AUTRE = '22222222-2222-4222-8222-222222222222'
const VEHICULE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const NOW = new Date('2026-11-27T09:00:00.000Z')
const CONTEXTE: ExecutionContext = {
  actorId: '99999999-9999-4999-8999-999999999999',
  actorType: 'user',
  organizationId: AUTRE,
  requestId: 'test',
}

function dossier(over: Partial<IncidentView> = {}): IncidentView {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    organizationId: ORG,
    reference: 'INC-2026-000001',
    vehicle: null,
    category: 'breakdown',
    severity: 'warning',
    status: 'open',
    title: 'Panne moteur',
    description: null,
    occurredAt: NOW.toISOString(),
    openedAt: NOW.toISOString(),
    openedBy: null,
    acknowledgedAt: null,
    resolvedAt: null,
    closedAt: null,
    resolution: null,
    declaration: null,
    source: 'sisbm_report',
    ...over,
  }
}

class FakeIncidents implements IncidentRepository {
  readonly listes: IncidentListQuery[] = []
  readonly crees: IncidentDraft[] = []
  readonly changements: IncidentStatusChange[] = []
  readonly suivi: IncidentTimelineDraft[] = []
  constructor(private actuel: IncidentView | null = dossier()) {}
  async list(q: IncidentListQuery) {
    this.listes.push(q)
    const counts = Object.fromEntries(INCIDENT_STATUSES.map((s) => [s, 0])) as Record<
      IncidentStatus,
      number
    >
    const sources = { client_report: 0, sisbm_report: 0, alert_center: 0 }
    return { data: [], meta: { total: 0, page: q.page, perPage: q.perPage, counts, sources } }
  }
  async find() {
    return this.actuel
  }
  async organizationExists(id: string) {
    return id === ORG
  }
  async vehicleBelongsTo(vehicleId: string, organizationId: string) {
    return vehicleId === VEHICULE && organizationId === ORG
  }
  async create(draft: IncidentDraft) {
    this.crees.push(draft)
    return dossier({ title: draft.title, declaration: draft.declaration ?? null })
  }
  async changeStatus(_id: string, c: IncidentStatusChange) {
    this.changements.push(c)
    this.actuel = dossier({ ...this.actuel!, status: c.status, resolution: c.resolution })
    return this.actuel
  }
  async timeline(): Promise<IncidentTimelineEntry[]> {
    return this.suivi.map((e, i) => ligneDeSuivi(e, i))
  }
  async addTimelineEntry(_id: string, e: IncidentTimelineDraft) {
    this.suivi.push(e)
    return ligneDeSuivi(e, this.suivi.length - 1)
  }
}

function ligneDeSuivi(e: IncidentTimelineDraft, i: number): IncidentTimelineEntry {
  return {
    id: String(i + 1),
    kind: e.kind,
    content: e.content,
    author: e.authorId ? { id: e.authorId, fullName: 'Agent' } : null,
    metadata: e.metadata ?? {},
    createdAt: NOW.toISOString(),
  }
}

function audit() {
  const actions: string[] = []
  const logger: AuditLogger = { record: async (e) => void actions.push(e.action) }
  return { logger, actions }
}

const brouillon = (over: Partial<IncidentDraft> = {}): IncidentDraft => ({
  organizationId: ORG,
  vehicleId: null,
  category: 'breakdown',
  severity: 'warning',
  title: 'Panne moteur',
  description: null,
  occurredAt: NOW,
  ...over,
})

// =========================================================================

test.group('incidents · règles', () => {
  test('référence lisible INC-AAAA-000123', ({ assert }) => {
    assert.equal(incidentReference(2026, 123), 'INC-2026-000123')
    assert.equal(incidentReference(2027, 1_234_567), 'INC-2027-1234567')
  })

  test('machine à états : un dossier clos ne bouge plus', ({ assert }) => {
    assert.deepEqual([...INCIDENT_TRANSITIONS.closed], [])
    const r = checkTransition({
      from: 'closed',
      to: 'open',
      resolution: null,
      currentResolution: 'x',
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_INVALID_INCIDENT_TRANSITION')
  })

  test('résoudre ou classer exige une résolution', ({ assert }) => {
    for (const to of ['resolved', 'closed'] as const) {
      const r = checkTransition({ from: 'open', to, resolution: '  ', currentResolution: null })
      assert.isFalse(r.ok, to)
      if (!r.ok) assert.equal(r.error.code, 'E_INCIDENT_RESOLUTION_REQUIRED')
    }
    const ok = checkTransition({
      from: 'in_progress',
      to: 'resolved',
      resolution: ' Remorqué au garage ',
      currentResolution: null,
    })
    assert.isTrue(ok.ok)
    if (ok.ok) assert.equal(ok.value.resolution, 'Remorqué au garage')
  })

  test('clore un dossier résolu garde sa résolution ; rouvrir l’efface', ({ assert }) => {
    const cloture = checkTransition({
      from: 'resolved',
      to: 'closed',
      resolution: null,
      currentResolution: 'Pièce changée',
    })
    if (cloture.ok) assert.equal(cloture.value.resolution, 'Pièce changée')
    const reouverture = checkTransition({
      from: 'resolved',
      to: 'in_progress',
      resolution: null,
      currentResolution: 'Pièce changée',
    })
    assert.isTrue(reouverture.ok)
    if (reouverture.ok) assert.isNull(reouverture.value.resolution)
  })
})

test.group('incidents · cas d’usage', () => {
  test('ouverture : véhicule d’un autre client refusé', async ({ assert }) => {
    const repo = new FakeIncidents()
    const r = await new OpenIncident(repo, { now: () => NOW }, audit().logger).execute({
      context: CONTEXTE,
      draft: brouillon({ vehicleId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }),
    })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_INCIDENT_VEHICLE_OUT_OF_SCOPE')
    assert.lengthOf(repo.crees, 0)
  })

  test('ouverture : dossier créé et tracé dans l’organisation du dossier', async ({ assert }) => {
    const repo = new FakeIncidents()
    const traces: Array<{ action: string; org: string | null }> = []
    const r = await new OpenIncident(
      repo,
      { now: () => NOW },
      { record: async (e) => void traces.push({ action: e.action, org: e.context.organizationId }) }
    ).execute({ context: CONTEXTE, draft: brouillon({ vehicleId: VEHICULE }) })
    assert.isTrue(r.ok)
    assert.deepEqual(traces, [{ action: 'incident.opened', org: ORG }])
  })

  test('ouverture : organisation inconnue', async ({ assert }) => {
    const r = await new OpenIncident(
      new FakeIncidents(),
      { now: () => NOW },
      audit().logger
    ).execute({ context: CONTEXTE, draft: brouillon({ organizationId: AUTRE }) })
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.code, 'E_NOT_FOUND')
  })

  test('changement de statut : hors périmètre = introuvable', async ({ assert }) => {
    const repo = new FakeIncidents()
    const r = await new ChangeIncidentStatus(repo, { now: () => NOW }, audit().logger).execute({
      context: CONTEXTE,
      scopeOrganizationId: AUTRE,
      incidentId: dossier().id,
      status: 'in_progress',
    })
    assert.isFalse(r.ok)
    assert.lengthOf(repo.changements, 0)
  })

  test('prise en charge puis résolution, tracées', async ({ assert }) => {
    const repo = new FakeIncidents()
    const { logger, actions } = audit()
    const use = new ChangeIncidentStatus(repo, { now: () => NOW }, logger)
    await use.execute({
      context: CONTEXTE,
      scopeOrganizationId: null,
      incidentId: dossier().id,
      status: 'in_progress',
    })
    const r = await use.execute({
      context: CONTEXTE,
      scopeOrganizationId: null,
      incidentId: dossier().id,
      status: 'resolved',
      resolution: 'Batterie remplacée',
    })
    assert.isTrue(r.ok)
    assert.deepEqual(actions, ['incident.in_progress', 'incident.resolved'])
    assert.equal(repo.changements[1].resolution, 'Batterie remplacée')
    assert.equal(repo.changements[1].at.getTime(), NOW.getTime())
  })

  test('liste : bornes de pagination', async ({ assert }) => {
    const repo = new FakeIncidents()
    await new ListIncidents(repo).execute({ organizationId: ORG, perPage: 10_000, page: 0 })
    assert.equal(repo.listes[0].perPage, INCIDENT_LIST_MAX_PER_PAGE)
    assert.equal(repo.listes[0].page, 1)
  })
})

// =========================================================================

const ligne = (over: Partial<VehicleTripStats>): VehicleTripStats => ({
  vehicleId: VEHICULE,
  registration: '1001 KN 01',
  trips: 0,
  distanceKm: 0,
  drivingSeconds: 0,
  idleSeconds: 0,
  maxSpeedKph: null,
  avgSpeedKph: null,
  lastTripAt: null,
  ...over,
})

test.group('incidents · suivi du dossier', () => {
  test('ouverture et changements de statut écrits dans le suivi', async ({ assert }) => {
    const repo = new FakeIncidents(dossier({ status: 'open' }))
    const { logger } = audit()
    await new OpenIncident(repo, { now: () => NOW }, logger).execute({
      context: CONTEXTE,
      draft: brouillon(),
    })
    const change = new ChangeIncidentStatus(repo, { now: () => NOW }, logger)
    await change.execute({
      context: CONTEXTE,
      scopeOrganizationId: null,
      incidentId: dossier().id,
      status: 'in_progress',
    })
    await change.execute({
      context: CONTEXTE,
      scopeOrganizationId: null,
      incidentId: dossier().id,
      status: 'resolved',
      resolution: 'Boîtier remplacé.',
    })
    assert.deepEqual(
      repo.suivi.map((e) => e.kind),
      ['system', 'status_change', 'status_change']
    )
    assert.equal(repo.suivi[1].content, 'Statut : Ouvert → En cours.')
    assert.equal(repo.suivi[2].content, 'Statut : En cours → Résolu. Boîtier remplacé.')
    assert.deepEqual(repo.suivi[2].metadata, { from: 'in_progress', to: 'resolved' })
  })

  test('réouverture signalée dans le suivi', ({ assert }) => {
    assert.equal(
      statusChangeNote('resolved', 'in_progress', null),
      'Dossier rouvert : Résolu → En cours.'
    )
  })

  test('note : vide, trop longue ou dossier clos refusés', async ({ assert }) => {
    assert.isNull(noteProblem('open', 'Client rappelé, véhicule au garage.'))
    assert.match(noteProblem('open', '  ')!, /vide/)
    assert.match(noteProblem('in_progress', 'x'.repeat(2001))!, /2000/)
    assert.match(noteProblem('closed', 'Trop tard')!, /clos/)

    const repo = new FakeIncidents(dossier({ status: 'in_progress' }))
    const { logger, actions } = audit()
    const r = await new AddIncidentNote(repo, logger).execute({
      context: CONTEXTE,
      scopeOrganizationId: null,
      incidentId: dossier().id,
      content: '  Technicien envoyé sur place.  ',
    })
    assert.isTrue(r.ok)
    assert.equal(repo.suivi[0].content, 'Technicien envoyé sur place.')
    assert.equal(repo.suivi[0].kind, 'comment')
    assert.deepEqual(actions, ['incident.note_added'])

    const clos = await new AddIncidentNote(
      new FakeIncidents(dossier({ status: 'closed' })),
      logger
    ).execute({
      context: CONTEXTE,
      scopeOrganizationId: null,
      incidentId: dossier().id,
      content: 'Note',
    })
    assert.isFalse(clos.ok)
  })
})

test.group('incidents · déclaration pour le compte du client', () => {
  const declaration = (over = {}) => ({
    organizationId: ORG,
    vehicleId: VEHICULE,
    occurredAt: new Date(NOW.getTime() - 3_600_000),
    nature: 'starting_difficulty' as const,
    description: '  Le moteur ne redémarre plus après le déblocage.  ',
    reporterName: ' Awa Koné ',
    reporterContact: '07 07 07 07 07',
    ...over,
  })

  test('la nature du constat donne le titre, la catégorie et la gravité', ({ assert }) => {
    const r = declarationDraft(declaration(), NOW)
    assert.isTrue(r.ok)
    if (!r.ok) return
    assert.equal(r.value.title, 'Difficulté de démarrage après une commande')
    assert.equal(r.value.category, 'breakdown')
    assert.equal(r.value.severity, 'critical')
    assert.equal(r.value.description, 'Le moteur ne redémarre plus après le déblocage.')
    assert.deepEqual(r.value.declaration, {
      nature: 'starting_difficulty',
      reporterName: 'Awa Koné',
      reporterContact: '07 07 07 07 07',
    })
  })

  test('refus : date future, description ou déclarant manquant', ({ assert }) => {
    const champ = (over: object) => {
      const r = declarationDraft(declaration(over), NOW)
      return r.ok ? null : (r.error.details as { field: string }).field
    }
    assert.equal(champ({ occurredAt: new Date(NOW.getTime() + 3_600_000) }), 'occurredAt')
    assert.isNull(champ({ occurredAt: new Date(NOW.getTime() + 60_000) })) // tolérance d'horloge
    assert.equal(champ({ description: '   ' }), 'description')
    assert.equal(champ({ reporterName: '' }), 'reporterName')
    assert.equal(champ({ reporterContact: ' ' }), 'reporterContact')
  })

  test('cas d’usage : dossier ouvert avec le déclarant, suivi et audit', async ({ assert }) => {
    const repo = new FakeIncidents()
    const { logger, actions } = audit()
    const open = new OpenIncident(repo, { now: () => NOW }, logger)
    const r = await new DeclareIncident(open, { now: () => NOW }).execute({
      context: CONTEXTE,
      declaration: declaration(),
    })
    assert.isTrue(r.ok)
    assert.equal(repo.crees[0].declaration?.reporterName, 'Awa Koné')
    assert.match(repo.suivi[0].content, /pour le compte du client — signalé par Awa Koné/)
    assert.deepEqual(actions, ['incident.opened'])
  })

  test('cas d’usage : véhicule d’un autre client refusé', async ({ assert }) => {
    const repo = new FakeIncidents()
    const open = new OpenIncident(repo, { now: () => NOW }, audit().logger)
    const r = await new DeclareIncident(open, { now: () => NOW }).execute({
      context: CONTEXTE,
      declaration: declaration({ vehicleId: '33333333-3333-4333-8333-333333333333' }),
    })
    assert.isFalse(r.ok)
    assert.lengthOf(repo.crees, 0)
  })
})

test.group('incidents · origine du dossier', () => {
  test('déclaration client, super administrateur ou alerte automatique', ({ assert }) => {
    const declaration = { nature: 'other', reporterName: 'Awa', reporterContact: '07' }
    const auteur = { id: 'u1', fullName: 'Exploitant' }
    assert.equal(incidentSource({ declaration, openedBy: auteur }), 'client_report')
    assert.equal(incidentSource({ declaration: null, openedBy: auteur }), 'sisbm_report')
    assert.equal(incidentSource({ declaration: null, openedBy: null }), 'alert_center')
  })
})

test.group('rapport de trajets', () => {
  test('période : un trimestre au plus', ({ assert }) => {
    assert.isTrue(tripReportRange(new Date('2026-09-01'), new Date('2026-11-30')).ok)
    const r = tripReportRange(new Date('2026-06-01'), new Date('2026-11-30'))
    assert.isFalse(r.ok)
    if (!r.ok) assert.equal(r.error.details.maxDays, 93)
  })

  test('totaux : véhicules actifs, kilomètres, vitesse maximale', ({ assert }) => {
    const t = tripReportTotals([
      ligne({ trips: 3, distanceKm: 12.34, drivingSeconds: 1800, maxSpeedKph: 80 }),
      ligne({ trips: 1, distanceKm: 4.5, drivingSeconds: 600, maxSpeedKph: 95 }),
      ligne({}),
    ])
    assert.deepEqual(
      { ...t },
      {
        trips: 4,
        distanceKm: 16.8,
        drivingSeconds: 2400,
        idleSeconds: 0,
        maxSpeedKph: 95,
        activeVehicles: 2,
        vehicles: 3,
      }
    )
  })

  test('cas d’usage : période refusée avant toute lecture', async ({ assert }) => {
    let lu = false
    const reader = {
      organizationExists: async () => true,
      vehicleStats: async () => {
        lu = true
        return []
      },
    } as unknown as TripReader
    const r = await new BuildTripReport(reader).execute({
      organizationId: ORG,
      from: new Date('2026-01-01'),
      to: new Date('2026-11-30'),
    })
    assert.isFalse(r.ok)
    assert.isFalse(lu)
  })
})
