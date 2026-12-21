import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  ADRESSES GÉOCODÉES (Nominatim auto-hébergé, sans flespi)
 * =========================================================================
 *
 * Le worker `node ace sisbm:geocode:addresses --watch` remplit les adresses
 * en arrière-plan, sans jamais ralentir l'ingestion :
 *
 *   trips.start_address / end_address   colonnes existantes (migration 004)
 *   events.address                       NOUVELLE — lieu de l'événement
 *   vehicle_last_positions.address       colonne existante, enfin remplie
 *   vehicle_last_positions.address_location  NOUVELLE — point réellement
 *        géocodé : l'adresse n'est affichée que si le véhicule en est encore
 *        proche, et regéocodée quand il s'en éloigne.
 *
 * Valeur '' = géocodée sans résultat (zone non cartographiée) : la ligne
 * n'est plus retentée ; les lectures la rendent comme NULL.
 *
 * Index partiels : le worker cherche « les plus récents sans adresse » sans
 * parcourir tout l'historique ; ils rétrécissent à mesure que le rattrapage
 * avance.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      ALTER TABLE events ADD COLUMN IF NOT EXISTS address text;
      ALTER TABLE vehicle_last_positions
        ADD COLUMN IF NOT EXISTS address_location geography(Point, 4326);

      CREATE INDEX IF NOT EXISTS idx_events_address_pending
        ON events (occurred_at DESC)
        WHERE address IS NULL AND location IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_trips_address_pending
        ON trips (started_at DESC)
        WHERE start_address IS NULL OR end_address IS NULL;
    `)
  }

  async down() {
    this.schema.raw(`
      DROP INDEX IF EXISTS idx_trips_address_pending;
      DROP INDEX IF EXISTS idx_events_address_pending;
      ALTER TABLE vehicle_last_positions DROP COLUMN IF EXISTS address_location;
      ALTER TABLE events DROP COLUMN IF EXISTS address;
    `)
  }
}
