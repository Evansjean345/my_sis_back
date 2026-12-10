import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * =========================================================================
 *  RÔLES — distributeur = client final + souscriptions ; pas de trackers
 * =========================================================================
 *
 * ① Client final (`end_client`) : plus d'accès aux trackers.
 *    - `device:*` retiré : boîtiers, canaux flespi, affectation tracker ;
 *    - `command:*` réduit à `command:immobilize` : il coupe et rétablit le
 *      moteur, mais n'envoie plus les commandes de configuration du tracker
 *      (mot de passe, APN, numéro admin, commande flespi brute).
 *
 * ② Distributeur (`distributor`) : MÊMES habilitations que le client final,
 *    plus `distributor:*` (ses clients finaux et leurs souscriptions).
 *
 * Les rôles PROPRES aux organisations ne sont pas touchés.
 */
const CLIENT_FINAL = [
  'vehicle:*',
  'user:*',
  'geofence:*',
  'policy:*',
  'alert:*',
  'incident:*',
  'report:*',
  'command:immobilize',
  'audit:read',
  'subscription:*',
]

const sqlArray = (permissions: string[]) =>
  `ARRAY[${permissions.map((p) => `'${p}'`).join(', ')}]::text[]`

export default class extends BaseSchema {
  async up() {
    this.schema.raw(`
      UPDATE roles
         SET permissions = ${sqlArray(CLIENT_FINAL)},
             description = 'Gestion de son organisation (flottes, véhicules, comptes, règles, souscriptions), sans accès aux trackers',
             updated_at = now()
       WHERE organization_id IS NULL AND code = 'end_client';

      UPDATE roles
         SET permissions = ${sqlArray([...CLIENT_FINAL, 'distributor:*'])},
             description = 'Mêmes accès que le client final, et crée les souscriptions de ses clients finaux',
             updated_at = now()
       WHERE organization_id IS NULL AND code = 'distributor';
    `)
  }

  async down() {
    this.schema.raw(`
      UPDATE roles
         SET permissions = ${sqlArray([
           'vehicle:*',
           'device:*',
           'user:*',
           'geofence:*',
           'policy:*',
           'alert:*',
           'incident:*',
           'report:*',
           'command:*',
           'audit:read',
           'subscription:*',
         ])},
             description = 'Gestion complète du périmètre de son organisation (flottes, comptes, souscriptions)',
             updated_at = now()
       WHERE organization_id IS NULL AND code = 'end_client';

      UPDATE roles
         SET permissions = ${sqlArray(['distributor:*', 'subscription:*', 'user:*', 'audit:read'])},
             description = 'Souscrit une offre et crée les souscriptions de ses clients finaux',
             updated_at = now()
       WHERE organization_id IS NULL AND code = 'distributor';
    `)
  }
}
