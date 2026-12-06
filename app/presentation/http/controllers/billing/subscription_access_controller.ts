import type { HttpContext } from '@adonisjs/core/http'
import { effectiveFeatureKeys, grantsAccess } from '#domain/billing/subscription_policy'
import {
  keysByOffer,
  loadCatalogue,
  pathsOf,
  restrictCatalogue,
} from '#infrastructure/persistence/feature_catalogue'
import {
  activeFeatureKeysOf,
  organizationProfile,
  subscriptionsOfOrganization,
} from '#infrastructure/persistence/subscription_reads'
import { toExecutionContext } from '#presentation/http/support/execution_context'

/**
 * =========================================================================
 *  ACCÈS PAR SOUSCRIPTION — `GET /api/v1/subscriptions/access` (tout compte)
 * =========================================================================
 *
 * Pages que le compte connecté peut ouvrir : union des sous-fonctionnalités
 * des offres souscrites ACTIVES de son organisation — une par flotte pour un
 * client final, celle de son compte pour un distributeur. Tous les comptes de
 * l'organisation ont le même accès.
 *
 * Un client final rattaché à un distributeur dépend de l'offre de celui-ci
 * (migration 040) : ses pages = les siennes ∩ celles de l'offre ACTIVE du
 * distributeur. Distributeur sans souscription active : aucune page.
 *
 * Les tableaux de bord filtrent leur menu avec `paths` ; une page absente de
 * `catalogPaths` (trackers, utilisateurs…) n'est pas soumise aux offres.
 */
export default class SubscriptionAccessController {
  async access(ctx: HttpContext) {
    const { organizationId } = toExecutionContext(ctx)
    const [catalogue, souscriptions, profil] = await Promise.all([
      loadCatalogue(),
      subscriptionsOfOrganization(organizationId),
      organizationProfile(organizationId),
    ])

    const actives = souscriptions.filter((s) => grantsAccess(s.status))
    const parOffre = await keysByOffer([...new Set(actives.map((s) => s.offer.id))])
    const propres = actives.flatMap((s) => parOffre.get(s.offer.id) ?? [])
    const plafond = profil?.distributorId ? await activeFeatureKeysOf(profil.distributorId) : null
    const cles = new Set(effectiveFeatureKeys(propres, plafond))
    const ordonnees = catalogue
      .flatMap((f) => f.subFeatures.map((s) => s.key))
      .filter((k) => cles.has(k))

    return ctx.response.ok({
      data: {
        organizationKind: profil?.kind ?? null,
        featureKeys: ordonnees,
        features: restrictCatalogue(catalogue, ordonnees),
        paths: pathsOf(catalogue, ordonnees),
        catalogPaths: pathsOf(catalogue),
        subscriptions: souscriptions,
        /** Plafond imposé par le distributeur ; `null` = client direct de SISBM. */
        distributor: profil?.distributorId
          ? { id: profil.distributorId, featureKeys: plafond ?? [] }
          : null,
      },
    })
  }
}
