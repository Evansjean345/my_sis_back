import vine from '@vinejs/vine'

/**
 * Validation de FORME (VineJS).
 *
 * Les règles structurelles restent en base : unicité de l'immatriculation,
 * contraintes `EXCLUDE` sur les affectations, `CHECK` sur les statuts et les
 * types. Le validateur filtre les entrées manifestement invalides ; la base
 * reste le dernier rempart.
 */

/*
Validation des types de véhicules 
de trackers --- à ajouter 
des fournisseurs et des etats d'un véhicule
*/
const VEHICLE_TYPES = [
  'car',
  'van',
  'truck',
  'tanker',
  'bus',
  'motorcycle',
  'trailer',
  'machinery',
  'other',
] as const
const VEHICLE_STATUS = ['draft', 'active', 'maintenance', 'inactive', 'archived'] as const
const DEVICE_STATUS = ['stock', 'active', 'maintenance', 'decommissioned'] as const
//fournisseeur à ajouter dans validator pour les nouveaux canaux
const MANUFACTURERS = ['micodus', 'teltonika', 'concox', 'queclink', 'other'] as const

//pages des véhicules
export const listVehiclesValidator = vine.compile(
  vine.object({
    page: vine.number().min(1).optional(),
    perPage: vine.number().min(1).max(100).optional(),
    search: vine.string().trim().minLength(1).maxLength(40).optional(),
    status: vine.enum(VEHICLE_STATUS).optional(),
  })
)

//créer un véhiucle --- odomètre à ajouter pour un véhicule
export const createVehicleValidator = vine.compile(
  vine.object({
    registration: vine.string().trim().minLength(3).maxLength(20),
    vin: vine
      .string()
      .trim()
      .regex(/^[A-HJ-NPR-Z0-9]{11,17}$/)
      .optional(),
    label: vine.string().trim().maxLength(80).optional(),
    brand: vine.string().trim().maxLength(40).optional(),
    model: vine.string().trim().maxLength(40).optional(),
    year: vine.number().min(1950).max(2100).optional(),
    vehicleType: vine.enum(VEHICLE_TYPES).optional(),
    color: vine.string().trim().maxLength(30).optional(),
    status: vine.enum(VEHICLE_STATUS).optional(),
    odometerKm: vine.number().min(0).optional(),
    /**
     * Seuil PAR VÉHICULE — règle du Jalon 2. Un dépassement déclenche une
     * alerte, il ne coupe plus le moteur.
     */
    speedLimitKph: vine.number().min(1).max(300).optional(),
    immobilizationEnabled: vine.boolean().optional(),
    notes: vine.string().trim().maxLength(500).optional(),
  })
)

export const updateVehicleValidator = vine.compile(
  vine.object({
    registration: vine.string().trim().minLength(3).maxLength(20).optional(),
    label: vine.string().trim().maxLength(80).optional(),
    brand: vine.string().trim().maxLength(40).optional(),
    model: vine.string().trim().maxLength(40).optional(),
    year: vine.number().min(1950).max(2100).optional(),
    vehicleType: vine.enum(VEHICLE_TYPES).optional(),
    color: vine.string().trim().maxLength(30).optional(),
    status: vine.enum(VEHICLE_STATUS).optional(),
    odometerKm: vine.number().min(0).optional(),
    speedLimitKph: vine.number().min(1).max(300).optional(),
    immobilizationEnabled: vine.boolean().optional(),
    notes: vine.string().trim().maxLength(500).optional(),
  })
)

//pages des trackers
export const listDevicesValidator = vine.compile(
  vine.object({
    page: vine.number().min(1).optional(),
    perPage: vine.number().min(1).max(100).optional(),
    status: vine.enum(DEVICE_STATUS).optional(),
    search: vine.string().trim().minLength(3).maxLength(20).optional(),
    /** Boîtiers en stock, non montés — la question la plus fréquente en exploitation. */
    unassigned: vine.boolean().optional(),
  })
)

export const createDeviceValidator = vine.compile(
  vine.object({
    /**
     * 15 chiffres exactement.
     * boîtiers Micodus est ajouté automatiquement dans `flespiIdent` : la base
     * ne contient que des IMEI normalisés.
     */
    /**
     * Chiffres uniquement, SANS limite de longueur : les Micodus font 15
     * caractères, d'autres constructeurs non.
     *
     * FACULTATIF (migration 055) : un boîtier peut être reconnu par son ident
     * flespi (`flespiIdent`) ou son ID constructeur (`terminalId`, Micodus),
     * ou être saisi en stock et complété plus tard (PATCH /devices/:id).
     * Sans IMEI, la création chez flespi (`syncFlespi`) exige `flespiIdent`
     * ou, pour le protocole micodus, `terminalId`.
     */
    imei: vine.string().trim().regex(/^\d+$/).optional(),
    //.regex(/^\d{15}$/),
    serialNumber: vine.string().trim().maxLength(40).optional(),
    manufacturer: vine.enum(MANUFACTURERS).optional(),
    model: vine.string().trim().minLength(2).maxLength(40),
    protocol: vine.string().trim().maxLength(40).optional(),
    hasRelay: vine.boolean().optional(),
    simMsisdn: vine
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/)
      .optional(),
    simIccid: vine
      .string()
      .trim()
      .regex(/^\d{18,22}$/)
      .optional(),
    simOperator: vine.string().trim().maxLength(40).optional(),
    flespiDeviceId: vine.number().min(1).optional(),
    flespiChannelId: vine.number().min(1).optional(),
    /**
     * Ident EXACT attendu par flespi, s'il est connu (lu via
     * GET /api/v1/flespi/channels/:id/idents). Prioritaire sur `terminalId`.
     */
    flespiIdent: vine
      .string()
      .trim()
      .regex(/^[0-9A-Za-z]{4,30}$/)
      .optional(),
    /**
     * ID constructeur imprimé sur l'étiquette (Micodus : champ « ID »).
     * Pour le protocole micodus, l'ident flespi = « 0 » + terminalId.
     */
    terminalId: vine
      .string()
      .trim()
      .regex(/^\d{6,20}$/)
      .optional(),
    status: vine.enum(DEVICE_STATUS).optional(),
    notes: vine.string().trim().maxLength(500).optional(),
    /**
     * Crée aussi le device chez flespi, sur le canal `flespiChannelId`
     * (défaut : FLESPI_CHANNEL_ID).
     */
    syncFlespi: vine.boolean().optional(),
    /** Nom affiché chez flespi (défaut : « <modèle> <IMEI ou ident> »). */
    name: vine.string().trim().minLength(2).maxLength(255).optional(),
    /**
     * Type de boîtier flespi : id numérique, `name` ou `title`
     * (défaut : FLESPI_DEVICE_TYPE = « Micodus MV730 »). Résolu DANS le
     * protocole du canal : un type d'un autre protocole est refusé.
     */
    flespiDeviceType: vine.string().trim().maxLength(60).optional(),
    /** @deprecated alias de `flespiDeviceType` */
    flespiDeviceTypeId: vine.string().trim().maxLength(60).optional(),
    /** Si un device flespi porte déjà cet ident, le rattacher au lieu d'échouer. */
    linkExisting: vine.boolean().optional(),
  })
)

//synchronisation d'un tracker
export const syncDeviceFlespiValidator = vine.compile(
  vine.object({
    flespiChannelId: vine.number().min(1).optional(),
    flespiIdent: vine
      .string()
      .trim()
      .regex(/^[0-9A-Za-z]{4,30}$/)
      .optional(),
    terminalId: vine
      .string()
      .trim()
      .regex(/^\d{6,20}$/)
      .optional(),
    name: vine.string().trim().minLength(2).maxLength(255).optional(),
    flespiDeviceType: vine.string().trim().maxLength(60).optional(),
    linkExisting: vine.boolean().optional(),
  })
)

export const updateDeviceValidator = vine.compile(
  vine.object({
    /**
     * Compléter l'IMEI d'un tracker créé sans : accepté UNIQUEMENT s'il n'en a
     * pas encore. Un IMEI déjà renseigné reste immuable (409 E_IMEI_IMMUTABLE).
     */
    imei: vine.string().trim().regex(/^\d+$/).optional(),
    serialNumber: vine.string().trim().maxLength(40).optional(),
    model: vine.string().trim().minLength(2).maxLength(40).optional(),
    protocol: vine.string().trim().maxLength(40).optional(),
    hasRelay: vine.boolean().optional(),
    simMsisdn: vine
      .string()
      .trim()
      .regex(/^\+[1-9]\d{7,14}$/)
      .optional(),
    simOperator: vine.string().trim().maxLength(40).optional(),
    /**
     * Rattachement flespi : modifiable UNIQUEMENT via POST /devices/:id/flespi/sync,
     * qui vérifie l'existence et le protocole du device chez flespi.
     */
    status: vine.enum(DEVICE_STATUS).optional(),
    notes: vine.string().trim().maxLength(500).optional(),
    /** Changer l'ident est répercuté chez flespi (le boîtier doit émettre le nouveau). */
    flespiIdent: vine
      .string()
      .trim()
      .regex(/^[0-9A-Za-z]{4,30}$/)
      .optional(),
    /** Nom affiché chez flespi. */
    name: vine.string().trim().minLength(2).maxLength(255).optional(),
  })
)

/**
 * PATCH /devices/:id côté CLIENT.
 *
 * Le boîtier appartient au parc de l'organisation mais sa configuration
 * technique (IMEI, SIM, ident flespi, statut de cycle de vie) relève de
 * l'exploitant : une erreur sur l'ident ou la SIM coupe la remontée des
 * positions. Le client ne renseigne que ses propres annotations.
 */
//notes pour modification d'un tracker
export const clientUpdateDeviceValidator = vine.compile(
  vine.object({
    notes: vine.string().trim().maxLength(500).optional(),
    /** Nom affiché (répercuté chez flespi). */
    name: vine.string().trim().minLength(2).maxLength(255).optional(),
  })
)

//notes pour assignation d'un tracker à un vehicule
export const assignDeviceValidator = vine.compile(
  vine.object({
    vehicleId: vine.string().uuid(),
    installNotes: vine.string().trim().maxLength(300).optional(),
  })
)
