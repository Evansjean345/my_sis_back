/**
 * =========================================================================
 *  CYCLE DE VIE DES SOUSCRIPTIONS — constantes (migration 040)
 * =========================================================================
 *
 * Fin d'une souscription, rappels e-mail avant l'échéance, changement d'offre.
 */

/*
motif de fin d'une souscription résiliée (subscriptions.ended_reason)
expired   : date de fin dépassée, fin automatique
replaced  : changement d'offre (Standard → Gold), remplacée par une nouvelle
cancelled : résiliation volontaire
*/
/*
cycle de vies des souscriptions : expired , replaced , cancelled
*/
export const SUBSCRIPTION_END_REASONS = ['expired', 'replaced', 'cancelled'] as const
export type SubscriptionEndReason = (typeof SUBSCRIPTION_END_REASONS)[number]

/*
rappels avant la date de fin, en jours : J-30, J-7 et J-1
*/
/*
date de fin d'une souscription : J-30 , J-7 , J-1
*/
export const SUBSCRIPTION_REMINDER_DAYS = [30, 7, 1] as const

/*
statuts surveillés : seule une souscription en cours arrive à échéance
*/
/*
souscription active ou suspendue 
*/
export const SUBSCRIPTION_WATCHED_STATUSES = ['active', 'suspended'] as const

/*
statuts dont on peut changer l'offre (une résiliée est définitive, un brouillon se modifie)
*/
/*
offre active ou suspendue
*/
export const OFFER_CHANGEABLE_STATUSES = ['active', 'suspended'] as const

/*
cible d'une souscription
fleet   : une flotte d'un client final (vehicle_group_id renseigné)
account : le compte d'un distributeur (vehicle_group_id NULL), une seule vivante
*/
/*
soouscription pour une flotte ou un compte
*/
export const SUBSCRIPTION_TARGETS = ['fleet', 'account'] as const
export type SubscriptionTarget = (typeof SUBSCRIPTION_TARGETS)[number]

/*
données d'un rappel ou d'un avis de fin, pour l'e-mail
*/
export interface SubscriptionNoticeFacts {
  subscriptionId: string
  reference: string
  organizationName: string
  offerName: string
  endDate: string
  /** Flotte couverte ; `null` pour le compte d'un distributeur. */
  vehicleGroupName: string | null
}
