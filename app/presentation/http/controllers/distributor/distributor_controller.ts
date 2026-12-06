import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import OrganizationModel from '#infrastructure/persistence/models/organization_model'
import SubscriptionModel from '#infrastructure/persistence/models/subscription_model'
import { LucidAuditLogger } from '#infrastructure/persistence/audit_logger'
import {
  keysByOffer,
  loadCatalogue,
  restrictCatalogue,
} from '#infrastructure/persistence/feature_catalogue'
import {
  activeFeatureKeysOf,
  clientIdsOfDistributor,
  subscribableOffers,
  subscriptionCountsByStatus,
  vehicleGroupsOf,
} from '#infrastructure/persistence/subscription_reads'
import { CreateOrganization } from '#application/identity/use_cases/create_organization'
import { keysOutsideOffer } from '#domain/billing/subscription_policy'
import { createDistributorClientValidator } from '#presentation/http/validators/identity/organization_validators'
import {
  changeOfferValidator,
  createDistributorSubscriptionValidator,
  listDistributorClientsValidator,
  listDistributorSubscriptionsValidator,
  subscriptionStatusValidator,
  updateSubscriptionValidator,
} from '#presentation/http/validators/billing/subscription_validators'
import { authorize, permissionsOf } from '#presentation/http/support/authorize'
import { toExecutionContext } from '#presentation/http/support/execution_context'
import { SubscriptionBase } from '#presentation/http/controllers/billing/subscription_base'

/**
 * =========================================================================
 *  ESPACE DISTRIBUTEUR — routes `/api/v1/distributor/*` (migration 040)
 * =========================================================================
 *
 * Le distributeur (rôle `distributor`, organisation de type `distributor`)
 * souscrit lui-même une offre auprès de SISBM — la souscription de son
 * COMPTE — et revend aux clients finaux qu'il rattache :
 *
 *   - il crée ses clients finaux (organisation + premier compte `end_client`) ;
 *   - il crée et gère les souscriptions de leurs flottes ;
 *   - il ne vend QUE des offres contenues dans la sienne, et seulement tant
 *     que la sienne est active (`offreHorsDistributeur`, socle commun) ;
 *   - ses clients ne voient que les pages de leur offre ∩ celle du distributeur.
 *
 * Tout est cloisonné aux clients DU distributeur connecté : un identifiant
 * d'un autre client donne 404.
 */
@inject()
export default class DistributorController extends SubscriptionBase {
  constructor(
    audit: LucidAuditLogger,
    private readonly createOrganization: CreateOrganization
  ) {
    super(audit)
  }

  /** GET /distributor/overview — mon offre, mes clients, leurs souscriptions. */
  async overview(ctx: HttpContext) {
    await authorize(ctx, 'viewDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)

    const [compte, cles, catalogue, clients] = await Promise.all([
      SubscriptionModel.query()
        .where('organization_id', moi.id)
        .whereNull('vehicle_group_id')
        .whereNull('deleted_at')
        .orderBy('created_at', 'desc'),
      activeFeatureKeysOf(moi.id),
      loadCatalogue(),
      clientIdsOfDistributor(moi.id),
    ])
    const parStatut = await subscriptionCountsByStatus(clients)
    const joints = await this.joindre(compte)

    return ctx.response.ok({
      data: {
        organization: { id: moi.id, code: moi.code, name: moi.name, kind: moi.kind },
        /** Souscription(s) de mon compte, la plus récente d'abord (une seule vivante). */
        accountSubscriptions: compte.map((s) => this.exposer(s, joints)),
        /** Pages couvertes par mon offre active : le plafond de mes clients. */
        featureKeys: cles,
        features: restrictCatalogue(catalogue, cles),
        clients: clients.length,
        clientSubscriptions: parStatut,
      },
    })
  }

  /** GET /distributor/offers — offres que je peux vendre : contenues dans la mienne. */
  async offers(ctx: HttpContext) {
    await authorize(ctx, 'viewDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)

    const permises = await activeFeatureKeysOf(moi.id)
    if (permises.length === 0) return ctx.response.ok({ data: [] })
    const offres = await subscribableOffers()
    const parOffre = await keysByOffer(offres.map((o) => o.id))
    return ctx.response.ok({
      data: offres.filter((o) => keysOutsideOffer(parOffre.get(o.id) ?? [], permises).length === 0),
    })
  }

  // =========================================================================
  //  Clients finaux
  // =========================================================================

  /** GET /distributor/clients ?search=&page=&perPage= */
  async clients(ctx: HttpContext) {
    await authorize(ctx, 'viewDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const f = await ctx.request.validateUsing(listDistributorClientsValidator)

    const query = OrganizationModel.query()
      .where('distributor_id', moi.id)
      .whereNull('deleted_at')
      .orderBy('name')
    if (f.search) {
      const motif = `%${f.search}%`
      query.where((q) => q.whereILike('name', motif).orWhereILike('code', motif))
    }
    const page = await query.paginate(f.page ?? 1, Math.min(f.perPage ?? 25, 100))
    return ctx.response.ok(page.toJSON())
  }

  /** GET /distributor/clients/:id — le client, ses flottes et ses souscriptions. */
  async client(ctx: HttpContext) {
    await authorize(ctx, 'viewDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const client = await this.monClient(moi.id, ctx.params.id)
    if (!client) return this.introuvable(ctx, 'Client')

    const [flottes, souscriptions] = await Promise.all([
      vehicleGroupsOf(client.id),
      SubscriptionModel.query()
        .where('organization_id', client.id)
        .whereNull('deleted_at')
        .orderBy('created_at', 'desc'),
    ])
    const joints = await this.joindre(souscriptions)
    return ctx.response.ok({
      data: {
        ...client.serialize(),
        vehicleGroups: flottes,
        subscriptions: souscriptions.map((s) => this.exposer(s, joints)),
      },
    })
  }

  /**
   * POST /distributor/clients — crée un client final rattaché à MOI et, si le
   * bloc `admin` est fourni, son premier compte `end_client` (une transaction).
   */
  async storeClient(ctx: HttpContext) {
    await authorize(ctx, 'manageDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const { admin, ...organization } = await ctx.request.validateUsing(
      createDistributorClientValidator
    )

    const result = await this.createOrganization.execute({
      context: toExecutionContext(ctx),
      actorPermissions: await permissionsOf(ctx),
      organization,
      admin,
      // Le rattachement vient du contexte de l'acteur, jamais du corps.
      byDistributor: { distributorOrganizationId: moi.id },
    })
    if (!result.ok) {
      return ctx.response.status(result.error.httpStatus).send({ error: result.error.toJSON() })
    }
    return ctx.response.created({ data: result.value })
  }

  // =========================================================================
  //  Souscriptions de mes clients
  // =========================================================================

  /** GET /distributor/subscriptions ?search=&organizationId=&offerId=&status= */
  async subscriptions(ctx: HttpContext) {
    await authorize(ctx, 'viewDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const f = await ctx.request.validateUsing(listDistributorSubscriptionsValidator)

    const query = this.portee(await clientIdsOfDistributor(moi.id)).orderBy(
      'subscriptions.created_at',
      'desc'
    )
    if (f.organizationId) query.where('subscriptions.organization_id', f.organizationId)
    if (f.offerId) query.where('subscriptions.offer_id', f.offerId)
    if (f.status) query.where('subscriptions.status', f.status)
    if (f.search) {
      const motif = `%${f.search}%`
      query.where((q) =>
        q
          .whereILike('subscriptions.reference', motif)
          .orWhereExists((sub) =>
            sub
              .from('organizations')
              .whereColumn('organizations.id', 'subscriptions.organization_id')
              .whereILike('organizations.name', motif)
          )
          .orWhereExists((sub) =>
            sub
              .from('vehicle_groups')
              .whereColumn('vehicle_groups.id', 'subscriptions.vehicle_group_id')
              .whereILike('vehicle_groups.name', motif)
          )
      )
    }
    const page = await query.paginate(f.page ?? 1, Math.min(f.perPage ?? 25, 100))
    const lignes = page.all()
    const joints = await this.joindre(lignes)
    return ctx.response.ok({
      meta: page.getMeta(),
      data: lignes.map((s) => this.exposer(s, joints)),
    })
  }

  /** GET /distributor/subscriptions/:id */
  async subscription(ctx: HttpContext) {
    await authorize(ctx, 'viewDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const souscription = await this.trouver(moi.id, ctx.params.id)
    if (!souscription) return this.introuvable(ctx, 'Souscription')
    return ctx.response.ok({ data: await this.detailler(souscription) })
  }

  /** POST /distributor/subscriptions — pour une flotte d'un de MES clients. */
  async storeSubscription(ctx: HttpContext) {
    await authorize(ctx, 'manageDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const champs = await ctx.request.validateUsing(createDistributorSubscriptionValidator)
    if (!(await this.monClient(moi.id, champs.organizationId))) {
      return this.introuvable(ctx, 'Client')
    }
    return this.creer(ctx, champs, this.offreCommercialisee)
  }

  /** PATCH /distributor/subscriptions/:id */
  async updateSubscription(ctx: HttpContext) {
    await authorize(ctx, 'manageDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const champs = await ctx.request.validateUsing(updateSubscriptionValidator)
    const souscription = await this.trouver(moi.id, ctx.params.id)
    if (!souscription) return this.introuvable(ctx, 'Souscription')
    return this.modifier(ctx, souscription, champs, this.offreCommercialisee)
  }

  /** POST /distributor/subscriptions/:id/status */
  async changeSubscriptionStatus(ctx: HttpContext) {
    await authorize(ctx, 'manageDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const { status, reason } = await ctx.request.validateUsing(subscriptionStatusValidator)
    const souscription = await this.trouver(moi.id, ctx.params.id)
    if (!souscription) return this.introuvable(ctx, 'Souscription')
    return this.changerStatut(ctx, souscription, status, reason)
  }

  /** POST /distributor/subscriptions/:id/change-offer */
  async changeSubscriptionOffer(ctx: HttpContext) {
    await authorize(ctx, 'manageDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const champs = await ctx.request.validateUsing(changeOfferValidator)
    const souscription = await this.trouver(moi.id, ctx.params.id)
    if (!souscription) return this.introuvable(ctx, 'Souscription')
    return this.changerOffre(ctx, souscription, champs, this.offreCommercialisee)
  }

  /** DELETE /distributor/subscriptions/:id */
  async destroySubscription(ctx: HttpContext) {
    await authorize(ctx, 'manageDistributorClients')
    const moi = await this.distributeur(ctx)
    if (!moi) return this.pasDistributeur(ctx)
    const souscription = await this.trouver(moi.id, ctx.params.id)
    if (!souscription) return this.introuvable(ctx, 'Souscription')
    return this.supprimer(ctx, souscription)
  }

  // -------------------------------------------------------------------------

  /** Organisation de l'acteur, si c'est un distributeur actif. */
  private async distributeur(ctx: HttpContext): Promise<OrganizationModel | null> {
    const moi = await OrganizationModel.query()
      .where('id', toExecutionContext(ctx).organizationId)
      .whereNull('deleted_at')
      .first()
    return moi && moi.kind === 'distributor' && moi.isActive ? moi : null
  }

  private pasDistributeur(ctx: HttpContext) {
    return ctx.response.forbidden({
      error: {
        code: 'E_NOT_A_DISTRIBUTOR',
        message: 'Espace réservé aux comptes d’une organisation distributrice active',
        details: {},
      },
    })
  }

  private monClient(distributorId: string, id: string): Promise<OrganizationModel | null> {
    return OrganizationModel.query()
      .where('id', id)
      .where('distributor_id', distributorId)
      .whereNull('deleted_at')
      .first()
  }

  /** Souscriptions des clients DU distributeur (`clients` : `clientIdsOfDistributor`). */
  private portee(clients: string[]) {
    return SubscriptionModel.query()
      .whereNull('subscriptions.deleted_at')
      .whereIn('subscriptions.organization_id', clients)
  }

  private async trouver(distributorId: string, id: string): Promise<SubscriptionModel | null> {
    const clients = await clientIdsOfDistributor(distributorId)
    return this.portee(clients).where('subscriptions.id', id).first()
  }
}
