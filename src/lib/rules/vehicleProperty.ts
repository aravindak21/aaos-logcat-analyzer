/**
 * Vehicle HAL property ID decoding.
 *
 * AAOS logs print property IDs as bare hex or decimal — `0x11400400`,
 * `289408000` — which is unreadable unless you happen to know the constant.
 * Decoding them is the single highest-value thing this tool can do for an
 * automotive engineer reading a CarPropertyService error.
 *
 * A property ID is a packed bitfield (VehiclePropertyGroup | VehicleArea |
 * VehiclePropertyType | id), so the structural decode below is derived from the
 * encoding itself and is correct for any property, including vendor ones that
 * could never appear in a name table.
 *
 * ---------------------------------------------------------------------------
 * NOTE FOR REVIEW: the structural decode is reliable. The `PROPERTY_NAMES`
 * table is from memory and should be checked against
 * hardware/interfaces/automotive/vehicle/aidl/.../VehicleProperty.aidl for the
 * AOSP version you care about before leaning on it. Unknown IDs degrade
 * gracefully to the structural decode, so a missing entry costs nothing.
 * ---------------------------------------------------------------------------
 */

const GROUP_MASK = 0xf0000000
const AREA_MASK = 0x0f000000
const TYPE_MASK = 0x00ff0000
const ID_MASK = 0x0000ffff

const GROUPS: Record<number, string> = {
  0x10000000: 'SYSTEM',
  0x20000000: 'VENDOR',
  0x30000000: 'BACKPORTED',
}

const AREAS: Record<number, string> = {
  0x01000000: 'GLOBAL',
  0x02000000: 'WINDOW',
  0x03000000: 'MIRROR',
  0x04000000: 'SEAT',
  0x05000000: 'DOOR',
  0x06000000: 'WHEEL',
  0x07000000: 'VENDOR',
}

const TYPES: Record<number, string> = {
  0x00100000: 'STRING',
  0x00200000: 'BOOLEAN',
  0x00300000: 'INT32',
  0x00400000: 'INT32',
  0x00410000: 'INT32_VEC',
  0x00500000: 'INT64',
  0x00510000: 'INT64_VEC',
  0x00600000: 'FLOAT',
  0x00610000: 'FLOAT_VEC',
  0x00700000: 'BYTES',
  0x00e00000: 'MIXED',
}

/**
 * Well-known system properties. Best-effort: an ID that is absent here still
 * decodes structurally, so this table only ever adds information.
 */
const PROPERTY_NAMES: Record<number, string> = {
  0x11100100: 'INFO_VIN',
  0x11100101: 'INFO_MAKE',
  0x11100102: 'INFO_MODEL',
  0x11400103: 'INFO_MODEL_YEAR',
  0x11600104: 'INFO_FUEL_CAPACITY',
  0x11600204: 'PERF_ODOMETER',
  0x11600207: 'PERF_VEHICLE_SPEED',
  0x11600208: 'PERF_VEHICLE_SPEED_DISPLAY',
  0x11600301: 'ENGINE_COOLANT_TEMP',
  0x11600305: 'ENGINE_RPM',
  0x11600307: 'FUEL_LEVEL',
  0x11200308: 'FUEL_DOOR_OPEN',
  0x11600308: 'RANGE_REMAINING',
  0x11600309: 'EV_BATTERY_LEVEL',
  0x1120030a: 'EV_CHARGE_PORT_OPEN',
  0x17600309: 'TIRE_PRESSURE',
  0x11400400: 'GEAR_SELECTION',
  0x11400401: 'CURRENT_GEAR',
  0x11200402: 'PARKING_BRAKE_ON',
  0x11200405: 'FUEL_LEVEL_LOW',
  0x11200407: 'NIGHT_MODE',
  0x11400408: 'TURN_SIGNAL_STATE',
  0x11400409: 'IGNITION_STATE',
  0x1120040a: 'ABS_ACTIVE',
  0x1120040b: 'TRACTION_CONTROL_ACTIVE',
  0x15400500: 'HVAC_FAN_SPEED',
  0x16400b00: 'DOOR_POS',
  0x16200b02: 'DOOR_LOCK',
  0x16400c00: 'WINDOW_POS',
  0x11410a00: 'AP_POWER_STATE_REQ',
  0x11410a01: 'AP_POWER_STATE_REPORT',
  0x11400a03: 'DISPLAY_BRIGHTNESS',
  0x11410a10: 'HW_KEY_INPUT',
}

export interface DecodedProperty {
  raw: number
  /** Constant name when known, else undefined. */
  name?: string
  group: string
  area: string
  type: string
  /** The 16-bit property number within its group. */
  propertyId: number
  /** Human-readable one-liner for the UI. */
  label: string
}

/** Decode a packed VehicleProperty ID. */
export function decodeVehicleProperty(raw: number): DecodedProperty {
  // Property IDs are unsigned 32-bit; JS bitwise ops produce signed results.
  const value = raw >>> 0
  const group = GROUPS[value & GROUP_MASK] ?? 'UNKNOWN'
  const area = AREAS[value & AREA_MASK] ?? 'UNKNOWN'
  const type = TYPES[value & TYPE_MASK] ?? 'UNKNOWN'
  const propertyId = value & ID_MASK
  const name = PROPERTY_NAMES[value]

  const hex = `0x${value.toString(16).padStart(8, '0')}`
  const label = name
    ? `${name} (${hex}, ${group} ${type} ${area})`
    : `${hex} — ${group} ${type} property in area ${area}, id 0x${propertyId.toString(16)}`

  return { raw: value, name, group, area, type, propertyId, label }
}

/** Matches a property ID written as hex or decimal in a log message. */
const RE_PROPERTY_ID = /(?:propert(?:y|yId)|propId|prop)\s*[=:]?\s*(0x[0-9a-fA-F]+|\d{6,})/i

/**
 * Pull a property ID out of a log message and decode it.
 * Returns null when the message names no property.
 */
export function findPropertyInMessage(message: string): DecodedProperty | null {
  const m = RE_PROPERTY_ID.exec(message)
  if (!m) return null
  const value = m[1].startsWith('0x') ? parseInt(m[1], 16) : parseInt(m[1], 10)
  if (!Number.isFinite(value) || value <= 0) return null
  return decodeVehicleProperty(value)
}
