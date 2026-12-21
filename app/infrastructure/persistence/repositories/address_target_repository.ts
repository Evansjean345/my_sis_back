import db from '@adonisjs/lucid/services/db'
import type {
  AddressTarget,
  AddressTargetKind,
  AddressTargetRepository,
} from '#application/geocoding/ports'

export interface AddressTargetSettings {
  /** Trajets et événements plus anciens ignorés. */
  backfillDays: number
  /** Dernière position : à géocoder de nouveau au-delà de cette distance. */
  refreshMeters: number
}

/**
 * =========================================================================
 *  CIBLES DU GÉOCODAGE — ce qui attend une adresse
 * =========================================================================
 *
 *   last_position  vehicle_last_positions : jamais géocodée, ou véhicule
 *                  éloigné de plus de `refreshMeters` du point géocodé
 *                  (`address_location`, migration 053)
 *   trip_end       trips terminés sans `end_address`
 *   trip_start     trips sans `start_address`
 *   event          events sans `address` (migration 053)
 *
 * « Géocodée sans résultat » est enregistré comme chaîne vide : la ligne
 * n'est plus retentée, et les lectures la rendent comme `null` (NULLIF).
 */
export class LucidAddressTargetRepository implements AddressTargetRepository {
  constructor(private readonly settings: AddressTargetSettings) {}

  async pending(kind: AddressTargetKind, limit: number): Promise<AddressTarget[]> {
    const b = { limit, days: this.settings.backfillDays, refresh: this.settings.refreshMeters }
    const sql: Record<AddressTargetKind, string> = {
      last_position: `
        SELECT vehicle_id AS id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lon
          FROM vehicle_last_positions
         WHERE address_location IS NULL
            OR NOT ST_DWithin(location, address_location, :refresh)
         ORDER BY recorded_at DESC
         LIMIT :limit`,
      trip_end: `
        SELECT id, ST_Y(end_location::geometry) AS lat, ST_X(end_location::geometry) AS lon
          FROM trips
         WHERE end_address IS NULL AND end_location IS NOT NULL AND status = 'closed'
           AND started_at >= now() - make_interval(days => :days)
         ORDER BY started_at DESC
         LIMIT :limit`,
      trip_start: `
        SELECT id, ST_Y(start_location::geometry) AS lat, ST_X(start_location::geometry) AS lon
          FROM trips
         WHERE start_address IS NULL AND start_location IS NOT NULL
           AND started_at >= now() - make_interval(days => :days)
         ORDER BY started_at DESC
         LIMIT :limit`,
      event: `
        SELECT id, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lon
          FROM events
         WHERE address IS NULL AND location IS NOT NULL
           AND occurred_at >= now() - make_interval(days => :days)
         ORDER BY occurred_at DESC
         LIMIT :limit`,
    }
    const r = await db.rawQuery(sql[kind], b)
    return ((r.rows ?? []) as Array<{ id: string; lat: number; lon: number }>).map((l) => ({
      kind,
      id: String(l.id),
      latitude: Number(l.lat),
      longitude: Number(l.lon),
    }))
  }

  async save(t: AddressTarget, label: string | null): Promise<void> {
    const adresse = label ?? ''
    switch (t.kind) {
      case 'last_position':
        // Le point GÉOCODÉ est mémorisé : la lecture sait si l'adresse vaut
        // encore pour la position actuelle (le véhicule a pu bouger depuis).
        await db.rawQuery(
          `UPDATE vehicle_last_positions
              SET address = :adresse,
                  address_location = ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
            WHERE vehicle_id = :id`,
          { adresse, lon: t.longitude, lat: t.latitude, id: t.id }
        )
        return
      case 'trip_start':
        await db.from('trips').where('id', t.id).update({ start_address: adresse })
        return
      case 'trip_end':
        await db.from('trips').where('id', t.id).update({ end_address: adresse })
        return
      case 'event':
        await db.from('events').where('id', t.id).update({ address: adresse })
    }
  }
}
