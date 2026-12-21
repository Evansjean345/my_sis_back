import vine from '@vinejs/vine'

/** GET [/admin]/geocoding/reverse ?lat=&lon= — coordonnées WGS84. */
export const reverseGeocodeValidator = vine.compile(
  vine.object({
    lat: vine.number().min(-90).max(90),
    lon: vine.number().min(-180).max(180),
  })
)
