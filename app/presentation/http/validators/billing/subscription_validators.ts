import vine from '@vinejs/vine'
import {
  INITIAL_SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_REFERENCE_PATTERN,
  SUBSCRIPTION_STATUSES,
} from '#domain/billing/subscription_policy'

/**
 * Schémas des souscriptions (migrations 027, 028 et 031).
 *
 * Une souscription vise UNE flotte (`vehicleGroupId`) d'un client final, ou
 * le compte d'un distributeur (sans flotte, migration 040). Existence,
 * appartenance à l'organisation et unicité : contrôleur.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/
const reference = () => vine.string().trim().regex(SUBSCRIPTION_REFERENCE_PATTERN)
/** Montants par période de l'offre (forfait, indépendant des véhicules). */
const amount = () => vine.number().min(0).max(999_999_999_999)
const page = () => vine.number().withoutDecimals().min(1)

/** Champs communs à toute création (Super Admin et client). */
const commonCreate = {
  /** Absente : `SUB-AAAA-00001`. */
  reference: reference().optional(),
  offerId: vine.string().uuid(),
  /** Prix de l'offre figé dans la souscription. Absent : prix actuel de l'offre. */
  offerPrice: amount().optional(),
  /** Remise en montant. Absente : 0. Jamais supérieure au prix. */
  discount: amount().optional(),
  status: vine.enum(INITIAL_SUBSCRIPTION_STATUSES).optional(),
  /** Absente : aujourd'hui. */
  startDate: vine.string().trim().regex(DATE).optional(),
  endDate: vine.string().trim().regex(DATE).optional(),
  notes: vine.string().trim().maxLength(2000).optional(),
}

/** Champs communs à toute modification. `null` efface (date de fin, notes). */
const commonUpdate = {
  reference: reference().optional(),
  offerId: vine.string().uuid().optional(),
  offerPrice: amount().optional(),
  discount: amount().optional(),
  startDate: vine.string().trim().regex(DATE).optional(),
  endDate: vine.string().trim().regex(DATE).nullable().optional(),
  notes: vine.string().trim().maxLength(2000).nullable().optional(),
}

// ------------------------------------------------------------ Super Admin

/**
 * POST /admin/subscriptions — une flotte d'un client final, ou (sans
 * `vehicleGroupId`) le compte d'un distributeur.
 */
export const createSubscriptionValidator = vine.compile(
  vine.object({
    ...commonCreate,
    organizationId: vine.string().uuid(),
    vehicleGroupId: vine.string().uuid().optional(),
  })
)

/**
 * PATCH [/admin]/subscriptions/:id — l'organisation ne change pas. Changer
 * d'offre sans `offerPrice` reprend le prix de la nouvelle offre.
 */
export const updateSubscriptionValidator = vine.compile(
  vine.object({ ...commonUpdate, vehicleGroupId: vine.string().uuid().optional() })
)

/** GET /admin/subscriptions */
export const listSubscriptionsValidator = vine.compile(
  vine.object({
    /** Référence ou client. */
    search: vine.string().trim().maxLength(80).optional(),
    organizationId: vine.string().uuid().optional(),
    offerId: vine.string().uuid().optional(),
    vehicleGroupId: vine.string().uuid().optional(),
    status: vine.enum(SUBSCRIPTION_STATUSES).optional(),
    page: page().optional(),
    perPage: page().max(100).optional(),
  })
)

// ------------------------------------------------------- client (admin)

/**
 * POST /subscriptions — pour une flotte de MON organisation (client final),
 * ou pour mon compte (distributeur, sans `vehicleGroupId`).
 */
export const createClientSubscriptionValidator = vine.compile(
  vine.object({ ...commonCreate, vehicleGroupId: vine.string().uuid().optional() })
)

/** GET /subscriptions */
export const listClientSubscriptionsValidator = vine.compile(
  vine.object({
    /** Référence ou nom de la flotte. */
    search: vine.string().trim().maxLength(80).optional(),
    vehicleGroupId: vine.string().uuid().optional(),
    offerId: vine.string().uuid().optional(),
    status: vine.enum(SUBSCRIPTION_STATUSES).optional(),
    page: page().optional(),
    perPage: page().max(100).optional(),
  })
)

/** POST [/admin]/subscriptions/:id/status */
export const subscriptionStatusValidator = vine.compile(
  vine.object({
    status: vine.enum(SUBSCRIPTION_STATUSES),
    reason: vine.string().trim().maxLength(500).optional(),
  })
)

/**
 * POST [/admin|/distributor]/subscriptions/:id/change-offer — Standard → Gold :
 * la souscription en cours se termine aujourd'hui, une nouvelle la remplace.
 */
export const changeOfferValidator = vine.compile(
  vine.object({
    offerId: vine.string().uuid(),
    /** Absent : prix actuel de la nouvelle offre. */
    offerPrice: amount().optional(),
    /** Absente : 0. */
    discount: amount().optional(),
    /** Absente : une période de la nouvelle offre. */
    endDate: vine.string().trim().regex(DATE).optional(),
    notes: vine.string().trim().maxLength(2000).optional(),
    reason: vine.string().trim().maxLength(500).optional(),
  })
)

// ------------------------------------------------------------ distributeur

/** POST /distributor/subscriptions — pour une flotte d'un de MES clients finaux. */
export const createDistributorSubscriptionValidator = vine.compile(
  vine.object({
    ...commonCreate,
    organizationId: vine.string().uuid(),
    vehicleGroupId: vine.string().uuid(),
  })
)

/** GET /distributor/subscriptions */
export const listDistributorSubscriptionsValidator = vine.compile(
  vine.object({
    /** Référence, client ou flotte. */
    search: vine.string().trim().maxLength(80).optional(),
    organizationId: vine.string().uuid().optional(),
    offerId: vine.string().uuid().optional(),
    status: vine.enum(SUBSCRIPTION_STATUSES).optional(),
    page: page().optional(),
    perPage: page().max(100).optional(),
  })
)

/** GET /distributor/clients */
export const listDistributorClientsValidator = vine.compile(
  vine.object({
    search: vine.string().trim().maxLength(80).optional(),
    page: page().optional(),
    perPage: page().max(100).optional(),
  })
)
