import db from '@adonisjs/lucid/services/db'
import {
  today,
  yesterday,
} from '#infrastructure/persistence/repositories/driver_assignment_repository'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { IN_FLIGHT_STATUSES } from '#domain/security/code_legacy/code_base'

/**
 * =========================================================================
 *  TRANSFERT D'UN VÉHICULE VERS UNE AUTRE ORGANISATION
 * =========================================================================
 *
 * Même principe que le changement d'organisation d'un conducteur : le
 * véhicule change de client, et tout ce qui appartient au client QUITTÉ est
 * détaché ; l'historique reste au client quitté.
 *
 * Suit le véhicule :
 *   - le tracker monté (devices.organization_id) : les positions suivantes
 *     arrivent chez le nouveau client ;
 *   - son état courant (vehicle_last_positions, device_event_states).
 *
 * Reste au client quitté (lignes portant leur propre organization_id) :
 *   positions, trajets, événements, alertes, incidents, commandes, exécutions
 *   de règles. Le nouveau client ne voit que ce qui arrive après le transfert.
 *
 * Détaché (appartient au client quitté) :
 *   - conducteurs rattachés au véhicule ;
 *   - groupes de véhicules (dont ceux des souscriptions) et groupes du tracker ;
 *   - zones, contrôles de vitesse, plages horaires, cibles de règles ;
 *   - coupures du moteur de règles en attente (annulées) ;
 *   - trajet en cours (fermé : la suite démarre un nouveau trajet).
 *
 * Refusé (409) tant qu'une commande est en vol sur le véhicule ou son tracker,
 * ou si l'immatriculation existe déjà chez le client d'arrivée.
 */

export interface VehicleTransferEffects {
  /** Tracker monté, transféré avec le véhicule. */
  device: {
    id: string
    /** Facultatif (migration 055). */
    imei: string | null
    flespiIdent: string | null
    flespiDeviceId: number | null
  } | null
  driversDetached: number
  vehicleGroupsLeft: number
  /** Souscriptions (du client quitté) dont le véhicule sort, via leur groupe. */
  subscriptionsLeft: number
  deviceGroupsLeft: number
  geofencesLeft: number
  speedPoliciesLeft: number
  schedulesLeft: number
  ruleTargetsLeft: number
  /** Règles du client quitté dont une condition visait CE véhicule : à revoir. */
  rulesReferencing: { id: string; name: string }[]
  pendingCutsCancelled: number
  openTripClosed: boolean
}

export interface VehicleTransferPreview extends VehicleTransferEffects {
  /** Raisons qui empêchent le transfert (vide : possible). */
  blockers: ('command_in_flight' | 'registration_taken')[]
  target: { vehicleCount: number }
}

interface VehiculeLigne {
  id: string
  organization_id: string
  registration: string
}

type Executeur = TransactionClientContract | typeof db

export class LucidVehicleOrganizationTransfer {
  /** Effets d'un transfert, sans rien modifier. */
  async preview(
    vehicle: VehiculeLigne,
    targetOrganizationId: string
  ): Promise<VehicleTransferPreview> {
    const [effets, blocages, compte] = await Promise.all([
      this.effets(db, vehicle),
      this.blocages(db, vehicle, targetOrganizationId),
      db
        .from('vehicles')
        .where('organization_id', targetOrganizationId)
        .whereNull('deleted_at')
        .count('* as total')
        .first(),
    ])
    return { ...effets, blockers: blocages, target: { vehicleCount: Number(compte?.total ?? 0) } }
  }

  /**
   * Transfert, dans UNE transaction. Renvoie `blocked` sans rien modifier si
   * une condition l'empêche (vérifiée de nouveau sous verrou).
   */
  async transfer(
    vehicle: VehiculeLigne,
    targetOrganizationId: string,
    now: Date
  ): Promise<
    | { ok: true; effects: VehicleTransferEffects }
    | { ok: false; blockers: VehicleTransferPreview['blockers'] }
  > {
    return db.transaction(async (trx) => {
      // Verrou sur le véhicule : deux transferts simultanés ne se croisent pas.
      await trx.rawQuery('SELECT id FROM vehicles WHERE id = ? FOR UPDATE', [vehicle.id])

      const blocages = await this.blocages(trx, vehicle, targetOrganizationId)
      if (blocages.length > 0) return { ok: false as const, blockers: blocages }

      const effets = await this.effets(trx, vehicle)
      const v = vehicle.id
      const ancienne = vehicle.organization_id

      // ---- le véhicule et son tracker changent de client
      await trx.from('vehicles').where('id', v).update({ organization_id: targetOrganizationId })
      if (effets.device) {
        await trx
          .from('devices')
          .where('id', effets.device.id)
          .update({ organization_id: targetOrganizationId })
        await trx.from('device_group_members').where('device_id', effets.device.id).delete()
      }

      // ---- état courant : suit le véhicule
      await trx
        .from('vehicle_last_positions')
        .where('vehicle_id', v)
        .update({ organization_id: targetOrganizationId })
      if (effets.device) {
        await trx
          .from('device_event_states')
          .where('device_id', effets.device.id)
          .update({ organization_id: targetOrganizationId })
      }

      // ---- détaché : appartient au client quitté
      // Affectations du véhicule (migration 052) : celles à venir disparaissent,
      // celles en cours se terminent la veille — elles visent l'ancienne
      // organisation. `drivers.vehicle_id` (cache) suit par trigger ; seules
      // les affectations de CE véhicule sont touchées.
      await trx
        .from('driver_assignments')
        .where('vehicle_id', v)
        .where('starts_on', '>=', today())
        .delete()
      await trx
        .from('driver_assignments')
        .where('vehicle_id', v)
        .where('starts_on', '<', today())
        .where((q) => q.whereNull('ends_on').orWhere('ends_on', '>=', today()))
        .update({ ends_on: yesterday() })
      await trx.from('vehicle_group_members').where('vehicle_id', v).delete()
      await trx.from('geofence_assignments').where('vehicle_id', v).delete()
      await trx.from('geofence_states').where('vehicle_id', v).delete()
      await trx.from('speed_policy_vehicles').where('vehicle_id', v).delete()
      await trx.from('vehicle_schedules').where('vehicle_id', v).delete()
      await trx.from('vehicle_schedule_states').where('vehicle_id', v).delete()
      await trx.from('policy_targets').where('vehicle_id', v).delete()
      await trx
        .from('policy_engine_cuts')
        .where('vehicle_id', v)
        .where('organization_id', ancienne)
        .where('status', 'waiting')
        .update({
          status: 'cancelled',
          resolved_at: now,
          note: 'Véhicule transféré vers une autre organisation',
        })

      // ---- trajet en cours : fermé chez le client quitté
      await trx
        .from('trips')
        .where('vehicle_id', v)
        .where('status', 'open')
        .update({
          status: 'closed',
          ended_at: trx.raw('GREATEST(started_at, COALESCE(last_point_at, ?::timestamptz))', [
            now.toISOString(),
          ]),
          close_reason: 'manual',
        })

      return { ok: true as const, effects: effets }
    })
  }

  // -------------------------------------------------------------------------

  private async blocages(
    q: Executeur,
    vehicle: VehiculeLigne,
    cible: string
  ): Promise<VehicleTransferPreview['blockers']> {
    const [enVol, doublon] = await Promise.all([
      q
        .from('device_commands')
        .where((w) =>
          w
            .where('vehicle_id', vehicle.id)
            .orWhereIn(
              'device_id',
              q
                .from('device_assignments')
                .where('vehicle_id', vehicle.id)
                .whereRaw('upper_inf(period)')
                .select('device_id')
            )
        )
        .whereIn('status', [...IN_FLIGHT_STATUSES])
        .select('id')
        .first(),
      q
        .from('vehicles')
        .where('organization_id', cible)
        .where('registration', vehicle.registration)
        .whereNull('deleted_at')
        .whereNot('id', vehicle.id)
        .select('id')
        .first(),
    ])
    const out: VehicleTransferPreview['blockers'] = []
    if (enVol) out.push('command_in_flight')
    if (doublon) out.push('registration_taken')
    return out
  }

  private async effets(q: Executeur, vehicle: VehiculeLigne): Promise<VehicleTransferEffects> {
    const v = vehicle.id
    const compter = async (table: string, extra?: (b: any) => void) => {
      const b = q.from(table).where('vehicle_id', v)
      extra?.(b)
      const r = await b.count('* as total').first()
      return Number(r?.total ?? 0)
    }

    const [
      device,
      driversDetached,
      vehicleGroupsLeft,
      subscriptionsLeft,
      geofencesLeft,
      speedPoliciesLeft,
      schedulesLeft,
      ruleTargetsLeft,
      pendingCutsCancelled,
      openTrip,
      regles,
    ] = await Promise.all([
      q
        .from('device_assignments as da')
        .join('devices as d', 'd.id', 'da.device_id')
        .where('da.vehicle_id', v)
        .whereRaw('upper_inf(da.period)')
        .whereNull('d.deleted_at')
        .select('d.id', 'd.imei', 'd.flespi_ident', 'd.flespi_device_id')
        .first(),
      q
        .from('drivers')
        .where('vehicle_id', v)
        .whereNull('deleted_at')
        .count('* as total')
        .first()
        .then((r) => Number(r?.total ?? 0)),
      compter('vehicle_group_members'),
      q
        .from('subscriptions as s')
        .join('vehicle_group_members as m', 'm.vehicle_group_id', 's.vehicle_group_id')
        .where('m.vehicle_id', v)
        .whereNull('s.deleted_at')
        .whereIn('s.status', ['draft', 'active', 'suspended'])
        .countDistinct('s.id as total')
        .first()
        .then((r) => Number(r?.total ?? 0)),
      compter('geofence_assignments'),
      compter('speed_policy_vehicles'),
      compter('vehicle_schedules'),
      compter('policy_targets'),
      compter('policy_engine_cuts', (b) =>
        b.where('organization_id', vehicle.organization_id).where('status', 'waiting')
      ),
      q.from('trips').where('vehicle_id', v).where('status', 'open').select('id').first(),
      q
        .from('policies')
        .where('organization_id', vehicle.organization_id)
        .whereNull('deleted_at')
        .whereRaw(`conditions @> ?::jsonb`, [
          JSON.stringify([{ target: { type: 'vehicle', id: v } }]),
        ])
        .select('id', 'name')
        .orderBy('name'),
    ])

    let deviceGroupsLeft = 0
    if (device) {
      const groupes = await q
        .from('device_group_members')
        .where('device_id', device.id)
        .count('* as total')
        .first()
      deviceGroupsLeft = Number(groupes?.total ?? 0)
    }

    return {
      device: device
        ? {
            id: String(device.id),
            imei: device.imei ? String(device.imei) : null,
            flespiIdent: device.flespi_ident ?? null,
            flespiDeviceId: device.flespi_device_id ? Number(device.flespi_device_id) : null,
          }
        : null,
      driversDetached,
      vehicleGroupsLeft,
      subscriptionsLeft,
      deviceGroupsLeft,
      geofencesLeft,
      speedPoliciesLeft,
      schedulesLeft,
      ruleTargetsLeft,
      rulesReferencing: regles.map((r: { id: string; name: string }) => ({
        id: r.id,
        name: r.name,
      })),
      pendingCutsCancelled,
      openTripClosed: Boolean(openTrip),
    }
  }
}
