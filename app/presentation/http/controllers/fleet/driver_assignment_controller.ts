import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import {
  DRIVER_SCORE_CRITERION_LABELS,
  DRIVER_SCORE_GROUPS,
} from '#domain/fleet/code_legacy/driver_scoring'
import {
  computeDriverScore,
  EMPTY_DRIVER_ACTIVITY,
  rankByScore,
  validateAssignmentPeriod,
  validateScorePoints,
} from '#domain/fleet/driver_score_policy'
import DriverModel from '#infrastructure/persistence/models/driver_model'
import { LucidAuditLogger } from '#infrastructure/persistence/audit_logger'
import {
  LucidDriverAssignmentRepository,
  LucidDriverScoreRules,
  type DriverAssignmentRow,
} from '#infrastructure/persistence/repositories/driver_assignment_repository'
import { LucidDriverActivityReader } from '#infrastructure/persistence/readers/driver_activity_reader'
import {
  createDriverAssignmentValidator,
  driverMonthlyValidator,
  driverPeriodValidator,
  listDriverAssignmentsValidator,
  updateDriverAssignmentValidator,
  updateDriverScoreRulesValidator,
} from '#presentation/http/validators/fleet/driver_assignment_validators'
import { authorize } from '#presentation/http/support/authorize'
import { organizationScope } from '#presentation/http/support/organization_scope'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { authorizePlatform, organizationsOf } from '#presentation/http/support/platform_scope'
import { notFoundInScope, vehicleInScope } from '#presentation/http/support/tenant_resources'

/** Période d'analyse la plus longue (jours). */
const PERIODE_MAX_JOURS = 366
const JOUR = 86_400_000

/**
 * =========================================================================
 *  CONDUCTEURS — affectations datées, activité et score de conduite
 * =========================================================================
 *
 * Style PRAGMATIQUE comme `DriverController` (contrôleur → infrastructure),
 * règles pures dans `#domain/fleet/driver_score_policy`.
 *
 *   Affectations   GET/POST [/admin]/driver-assignments, PATCH/DELETE …/:id
 *   Activité       GET [/admin]/drivers/:id/activity ?from=&to=
 *   Évolution      GET [/admin]/drivers/:id/performance ?months=
 *   Classement     GET [/admin]/driver-performance ?from=&to=[&organizationId=]
 *   Barème         GET [/admin]/driver-score-rules · PUT /admin/driver-score-rules
 *
 * Cloisonnement : une affectation, un trajet ou un événement appartient à
 * l'organisation du VÉHICULE. Habilitations : `vehicle:read` / `vehicle:write`
 * (comme les conducteurs) ; le barème, global, n'est modifiable que par
 * l'administration de la plateforme.
 */
@inject()
export default class DriverAssignmentController {
  constructor(
    private readonly audit: LucidAuditLogger,
    private readonly affectations: LucidDriverAssignmentRepository,
    private readonly activite: LucidDriverActivityReader,
    private readonly bareme: LucidDriverScoreRules
  ) {}

  // =========================================================================
  //  AFFECTATIONS
  // =========================================================================

  /** GET /driver-assignments ?driverId=&vehicleId=&state=&page=&perPage= */
  async index(ctx: HttpContext) {
    await authorize(ctx, 'viewVehicles')
    const f = await ctx.request.validateUsing(listDriverAssignmentsValidator)
    const scope = await organizationScope(ctx, f.organizationId)
    return this.lister(ctx, f, scope.organizationId, false)
  }

  /** GET /admin/driver-assignments ?organizationId=&… */
  async indexAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(listDriverAssignmentsValidator)
    return this.lister(ctx, f, f.organizationId ?? null, true)
  }

  /** POST [/admin]/driver-assignments — { driverId, vehicleId, kind, startsOn, endsOn? } */
  async store(ctx: HttpContext) {
    await authorize(ctx, 'manageVehicles')
    const f = await ctx.request.validateUsing(createDriverAssignmentValidator)
    const conducteur = await this.conducteur(ctx, f.driverId)
    if (!conducteur) return notFoundInScope(ctx, 'Conducteur')
    const vehicule = await vehicleInScope(ctx, f.vehicleId)
    if (!vehicule) return notFoundInScope(ctx, 'Véhicule')
    // Un conducteur d'une organisation ne conduit que ses véhicules ; le vivier, tous.
    if (conducteur.organizationId && conducteur.organizationId !== vehicule.organizationId) {
      return ctx.response.unprocessableEntity({
        error: {
          code: 'E_VEHICLE_OUT_OF_SCOPE',
          message: "Véhicule introuvable dans l'organisation du conducteur",
          details: { vehicleId: f.vehicleId },
        },
      })
    }

    const periode = validateAssignmentPeriod({
      kind: f.kind,
      startsOn: f.startsOn,
      endsOn: f.endsOn ?? null,
    })
    if (!periode.ok) return this.refus(ctx, periode.error)

    // Chevauchement sur le véhicule : refusé par la base → 409 E_DRIVER_ASSIGNMENT_OVERLAP.
    const id = await this.affectations.create({
      driverId: conducteur.id,
      vehicleId: vehicule.id,
      ...periode.value,
    })
    const ligne = (await this.affectations.find(id, null)) as DriverAssignmentRow
    await this.tracer(ctx, vehicule.organizationId, 'assignment_created', conducteur.id, {
      after: this.resume(ligne),
    })
    return ctx.response.created({ data: ligne })
  }

  /** PATCH [/admin]/driver-assignments/:id — { kind?, startsOn?, endsOn? } */
  async update(ctx: HttpContext) {
    await authorize(ctx, 'manageVehicles')
    const f = await ctx.request.validateUsing(updateDriverAssignmentValidator)
    const avant = await this.affectation(ctx)
    if (!avant) return notFoundInScope(ctx, 'Affectation')

    const periode = validateAssignmentPeriod({
      kind: f.kind ?? avant.kind,
      startsOn: f.startsOn ?? avant.startsOn,
      endsOn: f.endsOn !== undefined ? f.endsOn : avant.endsOn,
    })
    if (!periode.ok) return this.refus(ctx, periode.error)

    await this.affectations.update(avant.id, periode.value)
    const apres = (await this.affectations.find(avant.id, null)) as DriverAssignmentRow
    await this.tracer(ctx, apres.vehicle.organizationId, 'assignment_updated', apres.driver.id, {
      before: this.resume(avant),
      after: this.resume(apres),
    })
    return ctx.response.ok({ data: apres })
  }

  /** DELETE [/admin]/driver-assignments/:id */
  async destroy(ctx: HttpContext) {
    await authorize(ctx, 'manageVehicles')
    const avant = await this.affectation(ctx)
    if (!avant) return notFoundInScope(ctx, 'Affectation')
    await this.affectations.delete(avant.id)
    await this.tracer(ctx, avant.vehicle.organizationId, 'assignment_deleted', avant.driver.id, {
      before: this.resume(avant),
    })
    return ctx.response.noContent()
  }

  // =========================================================================
  //  ACTIVITÉ ET SCORE
  // =========================================================================

  /** GET [/admin]/drivers/:id/activity ?from=&to= — mesures, score, trajets, événements. */
  async activity(ctx: HttpContext) {
    await authorize(ctx, 'viewVehicles')
    const conducteur = await this.conducteur(ctx, ctx.params.id)
    if (!conducteur) return notFoundInScope(ctx, 'Conducteur')
    const f = await ctx.request.validateUsing(driverPeriodValidator)
    const periode = this.periode(f.from, f.to)
    if (!periode.ok) return periode.reponse(ctx)

    const portee = {
      organizationId: await this.organisationLue(ctx),
      driverId: conducteur.id,
      ...periode,
    }
    const [mesures, trajets, evenements, { points }] = await Promise.all([
      this.activite.metrics(portee),
      this.activite.trips(portee),
      this.activite.events(portee),
      this.bareme.points(),
    ])
    const m = mesures.get(conducteur.id) ?? EMPTY_DRIVER_ACTIVITY
    return ctx.response.ok({
      data: {
        driverId: conducteur.id,
        from: periode.from.toISOString(),
        to: periode.to.toISOString(),
        metrics: m,
        ...computeDriverScore(m, points),
        trips: trajets,
        events: evenements,
      },
    })
  }

  /** GET [/admin]/drivers/:id/performance ?months=6 — score mois par mois (UTC). */
  async monthly(ctx: HttpContext) {
    await authorize(ctx, 'viewVehicles')
    const conducteur = await this.conducteur(ctx, ctx.params.id)
    if (!conducteur) return notFoundInScope(ctx, 'Conducteur')
    const { months = 6 } = await ctx.request.validateUsing(driverMonthlyValidator)
    const organizationId = await this.organisationLue(ctx)
    const { points } = await this.bareme.points()

    const maintenant = new Date()
    const mois = Array.from({ length: months }, (_, i) => {
      const debut = new Date(
        Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth() - (months - 1 - i), 1)
      )
      const fin = new Date(Date.UTC(debut.getUTCFullYear(), debut.getUTCMonth() + 1, 1) - 1)
      return { debut, fin }
    })
    const series = await Promise.all(
      mois.map(async ({ debut, fin }) => {
        const mesures = await this.activite.metrics({
          organizationId,
          driverId: conducteur.id,
          from: debut,
          to: fin,
        })
        const m = mesures.get(conducteur.id) ?? EMPTY_DRIVER_ACTIVITY
        const { score, pointsTotal } = computeDriverScore(m, points)
        return {
          month: debut.toISOString().slice(0, 7),
          from: debut.toISOString(),
          to: fin.toISOString(),
          score,
          pointsTotal,
          metrics: m,
        }
      })
    )
    return ctx.response.ok({ data: series })
  }

  /** GET /driver-performance ?from=&to= — classement des conducteurs de l'organisation. */
  async ranking(ctx: HttpContext) {
    await authorize(ctx, 'viewVehicles')
    const f = await ctx.request.validateUsing(driverPeriodValidator)
    const scope = await organizationScope(ctx, f.organizationId)
    return this.classer(ctx, f, scope.organizationId, false)
  }

  /** GET /admin/driver-performance ?organizationId=&from=&to= */
  async rankingAll(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const f = await ctx.request.validateUsing(driverPeriodValidator)
    return this.classer(ctx, f, f.organizationId ?? null, true)
  }

  // =========================================================================
  //  BARÈME (global)
  // =========================================================================

  /** GET [/admin]/driver-score-rules — points, libellés et groupes des critères. */
  async rules(ctx: HttpContext) {
    await authorize(ctx, 'viewVehicles')
    return ctx.response.ok({ data: await this.lireBareme() })
  }

  /** PUT /admin/driver-score-rules — { points: { overspeed: -5, … } } (critères omis : inchangés). */
  async updateRules(ctx: HttpContext) {
    await authorizePlatform(ctx)
    const { points } = await ctx.request.validateUsing(updateDriverScoreRulesValidator)
    const valides = validateScorePoints(points as Record<string, number>)
    if (!valides.ok) return this.refus(ctx, valides.error)

    const { points: avant } = await this.bareme.points()
    await this.bareme.save(valides.value)
    const apres = await this.lireBareme()
    const contexte = toExecutionContext(ctx)
    await this.audit.record({
      context: contexte,
      action: 'fleet.driver_score_rules.updated',
      resourceType: 'driver_score_rules',
      before: avant,
      after: apres.points,
    })
    return ctx.response.ok({ data: apres })
  }

  // -------------------------------------------------------------------------

  private async lister(
    ctx: HttpContext,
    f: {
      driverId?: string
      vehicleId?: string
      state?: 'current' | 'upcoming' | 'ended'
      page?: number
      perPage?: number
    },
    organizationId: string | null,
    avecOrganisation: boolean
  ) {
    await this.affectations.refreshCurrentVehicles()
    const page = f.page ?? 1
    const perPage = f.perPage ?? 25
    const [{ rows, total }, resume] = await Promise.all([
      this.affectations.list({
        organizationId,
        driverId: f.driverId,
        vehicleId: f.vehicleId,
        state: f.state,
        page,
        perPage,
      }),
      this.affectations.summary(organizationId),
    ])
    const organisations = avecOrganisation
      ? await organizationsOf(rows.map((r) => r.vehicle.organizationId))
      : {}
    return ctx.response.ok({
      meta: {
        total,
        perPage,
        currentPage: page,
        lastPage: Math.max(1, Math.ceil(total / perPage)),
        summary: resume,
      },
      data: rows.map((r) =>
        avecOrganisation
          ? { ...r, organization: organisations[r.vehicle.organizationId] ?? null }
          : r
      ),
    })
  }

  private async classer(
    ctx: HttpContext,
    f: { from?: string; to?: string },
    organizationId: string | null,
    avecOrganisation: boolean
  ) {
    const periode = this.periode(f.from, f.to)
    if (!periode.ok) return periode.reponse(ctx)
    const [conducteurs, mesures, { points }] = await Promise.all([
      this.activite.drivers(organizationId),
      this.activite.metrics({ organizationId, ...periode }),
      this.bareme.points(),
    ])
    const organisations = avecOrganisation
      ? await organizationsOf(
          conducteurs.map((c) => c.organizationId).filter((o): o is string => !!o)
        )
      : {}
    const lignes = rankByScore(
      conducteurs.map((c) => {
        const m = mesures.get(c.id) ?? EMPTY_DRIVER_ACTIVITY
        const { score, pointsTotal } = computeDriverScore(m, points)
        return {
          driver: {
            ...c,
            ...(avecOrganisation
              ? {
                  organization: c.organizationId ? (organisations[c.organizationId] ?? null) : null,
                }
              : {}),
          },
          name: c.fullName,
          score,
          pointsTotal,
          metrics: m,
        }
      })
    )
    return ctx.response.ok({
      data: {
        from: periode.from.toISOString(),
        to: periode.to.toISOString(),
        drivers: lignes.map(({ name: _name, ...l }) => l),
      },
    })
  }

  private async lireBareme() {
    const { points, updatedAt } = await this.bareme.points()
    return {
      points,
      updatedAt,
      groups: DRIVER_SCORE_GROUPS.map((g) => ({
        key: g.key,
        label: g.label,
        criteria: g.criteria.map((c) => ({ criterion: c, ...DRIVER_SCORE_CRITERION_LABELS[c] })),
      })),
    }
  }

  /** Période AAAA-MM-JJ incluse ; défaut : les 30 derniers jours (UTC). */
  private periode(
    from?: string,
    to?: string
  ):
    | { ok: true; from: Date; to: Date }
    | {
        ok: false
        reponse: (ctx: HttpContext) => ReturnType<HttpContext['response']['unprocessableEntity']>
      } {
    const fin = to ? new Date(`${to}T23:59:59.999Z`) : new Date()
    const debut = from
      ? new Date(`${from}T00:00:00.000Z`)
      : new Date(Date.UTC(fin.getUTCFullYear(), fin.getUTCMonth(), fin.getUTCDate() - 29))
    if (Number.isNaN(debut.getTime()) || Number.isNaN(fin.getTime()) || debut > fin) {
      return {
        ok: false,
        reponse: (ctx) =>
          ctx.response.unprocessableEntity({
            error: {
              code: 'E_PERIOD_INVALID',
              message: 'Période invalide : le début doit précéder la fin',
              details: {},
            },
          }),
      }
    }
    if (fin.getTime() - debut.getTime() > PERIODE_MAX_JOURS * JOUR) {
      return {
        ok: false,
        reponse: (ctx) =>
          ctx.response.unprocessableEntity({
            error: {
              code: 'E_PERIOD_TOO_LONG',
              message: `La période ne peut pas dépasser ${PERIODE_MAX_JOURS} jours`,
              details: { maxDays: PERIODE_MAX_JOURS },
            },
          }),
      }
    }
    return { ok: true, from: debut, to: fin }
  }

  /** Organisation lue par les requêtes d'activité : la sienne, toutes pour la plateforme. */
  private async organisationLue(ctx: HttpContext): Promise<string | null> {
    const scope = await organizationScope(ctx)
    return scope.isPlatform ? null : scope.organizationId
  }

  /** Conducteur vivant dans le périmètre de l'acteur. */
  private async conducteur(ctx: HttpContext, id: string): Promise<DriverModel | null> {
    const scope = await organizationScope(ctx)
    const query = DriverModel.query().where('id', id).whereNull('deleted_at')
    if (!scope.isPlatform) query.where('organization_id', scope.organizationId)
    return query.first()
  }

  /** Affectation `:id` dans le périmètre de l'acteur (organisation du véhicule). */
  private async affectation(ctx: HttpContext): Promise<DriverAssignmentRow | null> {
    return this.affectations.find(ctx.params.id, await this.organisationLue(ctx))
  }

  private refus(ctx: HttpContext, e: { httpStatus: number; toJSON(): unknown }) {
    return ctx.response.status(e.httpStatus).send({ error: e.toJSON() })
  }

  private resume(a: DriverAssignmentRow) {
    return {
      vehicleId: a.vehicle.id,
      registration: a.vehicle.registration,
      kind: a.kind,
      startsOn: a.startsOn,
      endsOn: a.endsOn,
    }
  }

  private tracer(
    ctx: HttpContext,
    organizationId: string,
    action: string,
    driverId: string,
    details: { before?: Record<string, unknown>; after?: Record<string, unknown> }
  ) {
    return this.audit.record({
      context: { ...toExecutionContext(ctx), organizationId },
      action: `fleet.driver.${action}`,
      resourceType: 'driver',
      resourceId: driverId,
      ...details,
    })
  }
}
