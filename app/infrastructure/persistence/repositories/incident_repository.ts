import db from '@adonisjs/lucid/services/db'
import { writeOutbox } from '#infrastructure/persistence/outbox_writer'
import { NOTIFICATION_TOPICS } from '#domain/notification/code_legacy/email/email_rules'
import type { IncidentRepository } from '#application/incident/ports'
import type { IncidentCategory } from '#domain/incident/code_legacy/incident/incident_categories'
import type { IncidentDeclarationNature } from '#domain/incident/code_legacy/incident/incident_declarations'
import {
  INCIDENT_PANEL_STATUSES,
  INCIDENT_SOURCES,
  type IncidentSource,
} from '#domain/incident/code_legacy/incident/incident_sources'
import { incidentSource } from '#domain/incident/incident_policy'
import type { IncidentSeverity } from '#domain/incident/code_legacy/incident/incident_severities'
import {
  INCIDENT_STATUSES,
  type IncidentStatus,
} from '#domain/incident/code_legacy/incident/incident_statuses'
import type {
  IncidentDraft,
  IncidentListPage,
  IncidentListQuery,
  IncidentStatusChange,
  IncidentView,
} from '#domain/incident/code_legacy/incident/incident_types'
import { incidentReference } from '#domain/incident/incident_policy'
import type {
  IncidentTimelineDraft,
  IncidentTimelineEntry,
} from '#domain/incident/code_legacy/incident/incident_timeline'

const COLONNES = `
  i.id, i.organization_id, i.reference, i.vehicle_id, v.registration,
  i.category, i.severity, i.status, i.title, i.description,
  i.occurred_at, i.opened_at, i.opened_by, u.full_name AS opened_by_name,
  i.acknowledged_at, i.resolved_at, i.closed_at, i.resolution,
  i.declaration_nature, i.reporter_name, i.reporter_contact`

/** Origine d'un dossier en SQL — même règle que `incidentSource` (incident_policy). */
const ORIGINE = `CASE
  WHEN i.declaration_nature IS NOT NULL THEN 'client_report'
  WHEN i.opened_by IS NOT NULL THEN 'sisbm_report'
  ELSE 'alert_center'
END`

const JOINTURES = `
  FROM incidents i
  LEFT JOIN vehicles v ON v.id = i.vehicle_id
  LEFT JOIN users u    ON u.id = i.opened_by`

const iso = (v: unknown): string => new Date(v as string).toISOString()
const isoOrNull = (v: unknown): string | null => (v ? iso(v) : null)

function toView(r: Record<string, unknown>): IncidentView {
  const dossier = champsDuDossier(r)
  return { ...dossier, source: incidentSource(dossier) }
}

function champsDuDossier(r: Record<string, unknown>): Omit<IncidentView, 'source'> {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    reference: String(r.reference),
    vehicle: r.vehicle_id
      ? { id: String(r.vehicle_id), registration: String(r.registration ?? '') }
      : null,
    category: r.category as IncidentCategory,
    severity: r.severity as IncidentSeverity,
    status: r.status as IncidentStatus,
    title: String(r.title),
    description: (r.description as string | null) ?? null,
    occurredAt: iso(r.occurred_at),
    openedAt: iso(r.opened_at),
    openedBy: r.opened_by
      ? { id: String(r.opened_by), fullName: String(r.opened_by_name ?? '') }
      : null,
    acknowledgedAt: isoOrNull(r.acknowledged_at),
    resolvedAt: isoOrNull(r.resolved_at),
    closedAt: isoOrNull(r.closed_at),
    resolution: (r.resolution as string | null) ?? null,
    declaration: r.declaration_nature
      ? {
          nature: r.declaration_nature as IncidentDeclarationNature,
          reporterName: String(r.reporter_name ?? ''),
          reporterContact: String(r.reporter_contact ?? ''),
        }
      : null,
  }
}

/**
 * Dossiers d'incidents (table `incidents`, migration 007).
 *
 * Liste : filtres du périmètre et compteurs par statut en deux requêtes
 * (les compteurs ignorent le filtre de statut : ils alimentent les onglets).
 * Références : séquence `incidents_reference_seq`, format du domaine.
 */
export class LucidIncidentRepository implements IncidentRepository {
  async list(q: IncidentListQuery): Promise<IncidentListPage> {
    const perimetre: string[] = ['TRUE']
    const params: Record<string, unknown> = {}
    if (q.organizationId) {
      perimetre.push('i.organization_id = :org')
      params.org = q.organizationId
    }
    if (q.severity) {
      perimetre.push('i.severity = :severity')
      params.severity = q.severity
    }
    if (q.category) {
      perimetre.push('i.category = :category')
      params.category = q.category
    }
    if (q.search) {
      perimetre.push(
        '(i.title ILIKE :search OR i.reference ILIKE :search OR v.registration ILIKE :search)'
      )
      params.search = `%${q.search}%`
    }
    if (q.declared !== undefined) {
      perimetre.push(
        q.declared ? 'i.declaration_nature IS NOT NULL' : 'i.declaration_nature IS NULL'
      )
    }
    if (q.vehicleId) {
      perimetre.push('i.vehicle_id = :vehicle')
      params.vehicle = q.vehicleId
    }
    if (q.from) {
      perimetre.push('i.opened_at >= CAST(:from AS date)')
      params.from = q.from
    }
    if (q.to) {
      perimetre.push("i.opened_at < CAST(:to AS date) + interval '1 day'")
      params.to = q.to
    }
    // Compteurs par origine : sans les filtres d'origine ni de statut.
    const sansOrigine = [...perimetre]
    if (q.source) {
      perimetre.push(`${ORIGINE} = :source`)
      params.source = q.source
    }
    const filtres = [...perimetre]
    if (q.status) filtres.push('i.status = :status')
    if (q.panel) {
      filtres.push(
        `i.status IN (${INCIDENT_PANEL_STATUSES[q.panel].map((st) => `'${st}'`).join(', ')})`
      )
    }

    const [lignes, compteurs, origines] = await Promise.all([
      db.rawQuery(
        `SELECT ${COLONNES}, count(*) OVER () AS total ${JOINTURES}
          WHERE ${filtres.join(' AND ')}
          ORDER BY i.opened_at DESC, i.id
          LIMIT :limit OFFSET :offset`,
        {
          ...params,
          ...(q.status ? { status: q.status } : {}),
          limit: q.perPage,
          offset: (q.page - 1) * q.perPage,
        }
      ),
      db.rawQuery(
        `SELECT i.status, count(*) AS n ${JOINTURES}
          WHERE ${perimetre.join(' AND ')}
          GROUP BY i.status`,
        params
      ),
      db.rawQuery(
        `SELECT ${ORIGINE} AS source, count(*) AS n ${JOINTURES}
          WHERE ${sansOrigine.join(' AND ')}
          GROUP BY 1`,
        params
      ),
    ])

    const rows = (lignes.rows ?? []) as Record<string, unknown>[]
    const counts = Object.fromEntries(INCIDENT_STATUSES.map((s) => [s, 0])) as Record<
      IncidentStatus,
      number
    >
    for (const c of (compteurs.rows ?? []) as Record<string, unknown>[]) {
      counts[c.status as IncidentStatus] = Number(c.n)
    }
    const sources = Object.fromEntries(INCIDENT_SOURCES.map((o) => [o, 0])) as Record<
      IncidentSource,
      number
    >
    for (const o of (origines.rows ?? []) as Record<string, unknown>[]) {
      sources[o.source as IncidentSource] = Number(o.n)
    }
    return {
      data: rows.map(toView),
      meta: {
        total: Number(rows[0]?.total ?? 0),
        page: q.page,
        perPage: q.perPage,
        counts,
        sources,
      },
    }
  }

  async find(incidentId: string): Promise<IncidentView | null> {
    const r = await db.rawQuery(`SELECT ${COLONNES} ${JOINTURES} WHERE i.id = :id`, {
      id: incidentId,
    })
    const l = (r.rows ?? [])[0] as Record<string, unknown> | undefined
    return l ? toView(l) : null
  }

  async organizationExists(organizationId: string): Promise<boolean> {
    const l = await db
      .from('organizations')
      .where('id', organizationId)
      .whereNull('deleted_at')
      .select('id')
      .first()
    return Boolean(l)
  }

  async vehicleBelongsTo(vehicleId: string, organizationId: string): Promise<boolean> {
    const l = await db
      .from('vehicles')
      .where('id', vehicleId)
      .where('organization_id', organizationId)
      .whereNull('deleted_at')
      .select('id')
      .first()
    return Boolean(l)
  }

  async create(draft: IncidentDraft, openedBy: string | null, at: Date): Promise<IncidentView> {
    const id = await db.transaction(async (trx) => {
      const seq = await trx.rawQuery(`SELECT nextval('incidents_reference_seq') AS n`)
      const reference = incidentReference(at.getUTCFullYear(), Number(seq.rows[0].n))
      const [ligne] = await trx
        .table('incidents')
        .insert({
          organization_id: draft.organizationId,
          reference,
          vehicle_id: draft.vehicleId,
          category: draft.category,
          severity: draft.severity,
          status: 'open',
          title: draft.title,
          description: draft.description,
          occurred_at: draft.occurredAt.toISOString(),
          opened_at: at.toISOString(),
          opened_by: openedBy,
          declaration_nature: draft.declaration?.nature ?? null,
          reporter_name: draft.declaration?.reporterName ?? null,
          reporter_contact: draft.declaration?.reporterContact ?? null,
        })
        .returning('id')
      const nouveau = String(typeof ligne === 'object' ? ligne.id : ligne)
      // Notification (dossier ouvert → client), après le COMMIT.
      await writeOutbox(trx, NOTIFICATION_TOPICS.incidentOpened, nouveau, {
        incidentId: nouveau,
        organizationId: draft.organizationId,
        source: draft.declaration ? 'client_report' : 'sisbm_report',
      })
      return nouveau
    })
    return (await this.find(id))!
  }

  async changeStatus(incidentId: string, c: IncidentStatusChange): Promise<IncidentView> {
    const at = c.at.toISOString()
    const champs: Record<string, unknown> = {
      status: c.status,
      // Toute avancée vaut prise en charge, si elle n'a pas déjà eu lieu.
      acknowledged_at: db.raw('COALESCE(acknowledged_at, ?)', [at]),
    }
    if (c.status === 'in_progress') {
      // Réouverture d'un dossier résolu : la résolution précédente ne vaut plus.
      Object.assign(champs, { resolved_at: null, resolved_by: null, resolution: null })
    }
    if (c.status === 'resolved') {
      Object.assign(champs, { resolved_at: at, resolved_by: c.actorId, resolution: c.resolution })
    }
    if (c.status === 'closed') {
      Object.assign(champs, { closed_at: at, resolution: c.resolution })
    }
    await db.transaction(async (trx) => {
      await trx.from('incidents').where('id', incidentId).update(champs)
      // Notification (résolu / clos → client), après le COMMIT ; le handler trie.
      await writeOutbox(trx, NOTIFICATION_TOPICS.incidentStatusChanged, incidentId, {
        incidentId,
        status: c.status,
      })
    })
    return (await this.find(incidentId))!
  }

  async timeline(incidentId: string): Promise<IncidentTimelineEntry[]> {
    const lignes = await db
      .from('incident_timeline as t')
      .leftJoin('users as u', 'u.id', 't.author_id')
      .where('t.incident_id', incidentId)
      .orderBy('t.created_at', 'asc')
      .orderBy('t.id', 'asc')
      .select(
        't.id',
        't.kind',
        't.content',
        't.metadata',
        't.created_at',
        't.author_id',
        'u.full_name'
      )
    return lignes.map(timelineEntry)
  }

  async addTimelineEntry(
    incidentId: string,
    entry: IncidentTimelineDraft
  ): Promise<IncidentTimelineEntry> {
    const [ligne] = await db
      .table('incident_timeline')
      .insert({
        incident_id: incidentId,
        author_id: entry.authorId,
        kind: entry.kind,
        content: entry.content,
        metadata: JSON.stringify(entry.metadata ?? {}),
      })
      .returning(['id', 'kind', 'content', 'metadata', 'created_at', 'author_id'])
    const auteur = entry.authorId
      ? await db.from('users').where('id', entry.authorId).select('full_name').first()
      : null
    return timelineEntry({ ...ligne, full_name: auteur?.full_name ?? null })
  }
}

/** Ligne SQL du suivi → vue. */
function timelineEntry(r: any): IncidentTimelineEntry {
  return {
    id: String(r.id),
    kind: r.kind,
    content: r.content ?? null,
    author: r.author_id ? { id: r.author_id, fullName: r.full_name ?? '' } : null,
    metadata: (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata) ?? {},
    createdAt: new Date(r.created_at).toISOString(),
  }
}
