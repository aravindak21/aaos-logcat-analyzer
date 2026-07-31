/**
 * Android Automotive OS signatures.
 *
 * This is the pack that generic Android log tools do not have. The recurring
 * shape of an AAOS failure is a vendor-side problem — a HAL that died, a
 * property that is not supported, a watchdog on the automotive side — surfacing
 * as a generic Android error several layers up. These rules name the
 * automotive-side cause so the correlation layer can attach the generic
 * symptoms to it.
 */
import { patternRule } from './helpers'
import { findPropertyInMessage } from './vehicleProperty'
import type { Rule } from './types'

const CAR_TAGS =
  /^(?:CarService|CarServiceHelper(?:Service)?|VehicleHal|CarPropertyService|PropertyHalService|CarPropertyManager|car\.?service|CarLog)/

const vhalDeath = patternRule({
  id: 'vhal-death',
  title: 'Vehicle HAL died',
  severity: 'critical',
  category: 'aaos',
  confidence: 1,
  pattern:
    /Vehicle HAL (?:service )?(?:died|is dead|binder died)|IVehicle.*?(?:died|binderDied)|vehicle hal death/i,
  summary: () => 'The Vehicle HAL process died — CarService cannot reach the vehicle',
  explanation:
    'CarService holds a binder link to the Vehicle HAL and deliberately kills ' +
    'itself when that link drops, because it cannot serve any car API without it. ' +
    'Everything downstream — every CarPropertyManager client, the HMI, media, HVAC ' +
    '— then fails with DeadObjectException or a car service disconnect callback. ' +
    'Those failures are noisy and misleading; this line is the actual cause.',
  nextSteps: [
    'Look for a tombstone from the vehicle HAL process at the same timestamp — it usually crashed rather than exited.',
    'Check `adb shell lshal | grep automotive` to see whether the HAL came back.',
    'Inspect the vendor HAL implementation around whatever property was last accessed before the death.',
    'Ignore the cascade of DeadObjectExceptions that follows; they are all downstream of this.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/vhal',
})

const carServiceCrash = patternRule({
  id: 'car-service-crash',
  title: 'CarService restarted',
  severity: 'critical',
  category: 'aaos',
  confidence: 0.95,
  pattern:
    /Car ?[Ss]ervice (?:crashed|died|is not responding|restart)|\*{3}.*[Cc]ar service will restart|CarServiceHelperService.*(?:crash|restart)/,
  summary: () => 'CarService crashed or was restarted',
  explanation:
    'CarService is the process behind every android.car API. When it restarts, ' +
    'every app holding a Car object gets a disconnect callback, and any app that ' +
    'does not handle CarNotConnectedException correctly will misbehave or crash. ' +
    'CarServiceHelperService in system_server supervises and restarts it.',
  nextSteps: [
    'Determine whether CarService crashed on its own or was brought down by a Vehicle HAL death — the two have completely different fixes.',
    'Check that car API clients handle the disconnect callback and rebind rather than caching a stale Car object.',
    'Look for a Java crash in the com.android.car process just before this line.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/start/what_automotive',
})

const propertySetError = patternRule({
  id: 'car-property-error',
  title: 'Vehicle property error',
  severity: 'high',
  category: 'aaos',
  confidence: 0.9,
  tag: CAR_TAGS,
  pattern:
    /(?:onPropertySetError|[Ff]ailed to (?:set|get) propert|property .*?(?:not available|NOT_AVAILABLE|not supported|INTERNAL_ERROR)|STATUS_(?:NOT_AVAILABLE|INTERNAL_ERROR|ACCESS_DENIED))/,
  groupKey: (_m, e) => {
    const prop = findPropertyInMessage(e.message)
    return prop ? String(prop.raw) : e.message.slice(0, 60)
  },
  summary: (_m, e) => {
    const prop = findPropertyInMessage(e.message)
    return prop
      ? `Vehicle property ${prop.name ?? prop.label} failed — ${e.message.trim()}`
      : `A vehicle property operation failed — ${e.message.trim()}`
  },
  explanation:
    'A get or set against the Vehicle HAL failed. The status code distinguishes ' +
    'the causes: NOT_AVAILABLE means the property exists but the vehicle cannot ' +
    'serve it right now (frequently a legitimate state, such as reading drive-train ' +
    'data with the ignition off), while INTERNAL_ERROR points at the vendor HAL ' +
    'implementation and ACCESS_DENIED is a permissions or property-config problem.',
  nextSteps: [
    'Confirm the property is declared in the HAL’s property config — `adb shell dumpsys car_service --property-list`.',
    'Check the vehicle state at this timestamp; NOT_AVAILABLE is often correct behaviour rather than a bug.',
    'For a set failure, verify the value is inside the configured min/max and that the area ID matches a configured area.',
    'Verify the caller holds the right android.car.permission for this property.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/vhal/properties',
})

const carWatchdog = patternRule({
  id: 'car-watchdog',
  title: 'Car watchdog health check failed',
  severity: 'high',
  category: 'aaos',
  confidence: 0.9,
  pattern:
    /(?:CarWatchdog|carwatchdogd|watchdog client).*?(?:not responding|health check failed|unhealthy|Terminating process|did not respond)/i,
  groupKey: (_m, e) => e.message.slice(0, 80),
  summary: (_m, e) => `Car watchdog reported an unhealthy client — ${e.message.trim()}`,
  explanation:
    'The automotive watchdog (separate from the system_server watchdog) requires ' +
    'registered clients to answer periodic health pings. A client that misses its ' +
    'deadline is killed. This exists because a frozen process in a vehicle is a ' +
    'safety concern, not just a UX one, so the timeouts are deliberately strict.',
  nextSteps: [
    'Find out what blocked the named client’s health-check thread — it must stay responsive independently of the main thread.',
    'Check `adb shell dumpsys car_service --watchdog` for the client’s registered timeout.',
    'A client doing heavy I/O should register with a longer timeout rather than missing pings.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/car_watchdog',
})

const carPower = patternRule({
  id: 'car-power-state',
  title: 'Vehicle power state transition',
  severity: 'info',
  category: 'aaos',
  confidence: 0.85,
  pattern:
    /(?:CarPowerManagementService|GarageMode|CarPowerManager).*?(?:SHUTDOWN_PREPARE|Entering Garage Mode|garage mode|SUSPEND|DEEP_SLEEP|HIBERNATION|setPowerState|ON_DISPLAY|power state)/i,
  groupKey: (_m, e) => e.message.slice(0, 60),
  summary: (_m, e) => `Power state: ${e.message.trim()}`,
  explanation:
    'AAOS power states are not phone power states. SHUTDOWN_PREPARE and Garage ' +
    'Mode run maintenance work while the vehicle is off, and processes are ' +
    'suspended or killed on a schedule the app does not control. A failure that ' +
    'coincides with one of these transitions is usually caused by it, not by the ' +
    'app — this is a very common source of "it only fails overnight" bugs.',
  nextSteps: [
    'Check whether nearby failures line up with this transition; if so, the process was suspended rather than broken.',
    'Long-running work during Garage Mode must be registered as a JobScheduler job with the idle constraint, or it will be killed.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/power',
})

const carUxRestrictions = patternRule({
  id: 'car-ux-restrictions',
  title: 'Driving state / UX restrictions changed',
  severity: 'info',
  category: 'aaos',
  confidence: 0.85,
  pattern:
    /(?:CarUxRestrictions|CarDrivingState).*?(?:restrictions? chang|Changing UX|DRIVING_STATE_|UX_RESTRICTIONS_)/i,
  groupKey: (_m, e) => e.message.slice(0, 60),
  summary: (_m, e) => `UX restrictions: ${e.message.trim()}`,
  explanation:
    'The driver-distraction engine changed the active restriction set, usually ' +
    'because the vehicle started or stopped moving. Activities not marked ' +
    'distraction-optimized are blocked when restrictions are active, which looks ' +
    'from the app side like an activity being killed or refusing to launch for no ' +
    'reason.',
  nextSteps: [
    'If an activity failed to launch near this timestamp, check for the distractionOptimized metadata flag in its manifest.',
    'Use `adb shell dumpsys car_service --ux-restrictions` to see the active set.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/driver_distraction',
})

const carUserSwitch = patternRule({
  id: 'car-user-switch',
  title: 'Car user switch problem',
  severity: 'high',
  category: 'aaos',
  confidence: 0.85,
  pattern:
    /(?:CarUserService|CarUserManager|UserSwitchResult|InitialUserSetter).*?(?:fail|error|STATUS_(?:ANDROID_FAILURE|HAL_FAILURE|HAL_INTERNAL_FAILURE|INVALID_REQUEST)|timed? ?out)/i,
  groupKey: (_m, e) => e.message.slice(0, 80),
  summary: (_m, e) => `User switching problem — ${e.message.trim()}`,
  explanation:
    'AAOS is multi-user by design: a headless system user runs the car services ' +
    'while the driver is a separate foreground user, and the Vehicle HAL ' +
    'participates in user switching through the USER_IDENTIFICATION and ' +
    'SWITCH_USER properties. A failure here leaves the system in a half-switched ' +
    'state, which then produces permission and account errors that look unrelated.',
  nextSteps: [
    'Check `adb shell dumpsys car_service --user-metrics` and `adb shell am get-current-user`.',
    'Confirm the HAL responded to the user-switch request inside its timeout — a silent HAL is a common cause.',
    'Verify the target user still exists and is not ephemeral or already removed.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/multi_user',
})

const carAudio = patternRule({
  id: 'car-audio',
  title: 'Car audio problem',
  severity: 'medium',
  category: 'aaos',
  confidence: 0.8,
  pattern:
    /CarAudio\w*.*?(?:fail|error|not found|invalid|denied|cannot|Unable)/i,
  groupKey: (_m, e) => e.message.slice(0, 80),
  summary: (_m, e) => `Car audio: ${e.message.trim()}`,
  explanation:
    'Car audio routes through zones and volume groups defined in ' +
    'car_audio_configuration.xml rather than through phone-style stream types. ' +
    'Most failures here are a mismatch between that configuration and what the ' +
    'audio HAL actually exposes — a zone, context, or device address that does not ' +
    'exist on the hardware.',
  nextSteps: [
    'Validate car_audio_configuration.xml against the device addresses the audio HAL reports.',
    'Check `adb shell dumpsys car_service --audio` for the loaded zone configuration.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/audio',
})

const carEvs = patternRule({
  id: 'car-evs',
  title: 'EVS (camera) problem',
  severity: 'medium',
  category: 'aaos',
  confidence: 0.8,
  pattern: /(?:CarEvs|EvsManager|evs_app|EvsService).*?(?:fail|error|not available|cannot|Unable|timeout)/i,
  groupKey: (_m, e) => e.message.slice(0, 80),
  summary: (_m, e) => `EVS: ${e.message.trim()}`,
  explanation:
    'The Exterior View System drives rear-view and surround cameras. Because ' +
    'rear-view has a hard startup deadline set by regulation, EVS runs largely ' +
    'outside the normal Android camera stack, and failures here usually come from ' +
    'the EVS HAL or from another process holding the camera.',
  nextSteps: [
    'Check whether the EVS HAL process is running and whether another client already owns the stream.',
    'Confirm the camera device is listed in the EVS configuration for this build.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/camera-hal',
})

const automotiveHalMissing = patternRule({
  id: 'automotive-hal-missing',
  title: 'Automotive HAL interface unavailable',
  severity: 'critical',
  category: 'aaos',
  confidence: 0.9,
  pattern:
    /(?:Waited|waiting|Cannot find|failed to get|getService).*?(android\.hardware\.automotive\.[\w.@:]+)/i,
  groupKey: (m) => m[1],
  summary: (m) => `Automotive HAL ${m[1]} is not registered`,
  explanation:
    'An automotive HAL interface never registered with the service manager, so ' +
    'clients block on getService() and eventually give up. On a bring-up board ' +
    'this is nearly always one of three things: the HAL binary is not in the ' +
    'image, it crashed on startup, or SELinux blocked it from registering.',
  nextSteps: [
    'Check `adb shell lshal --types=b | grep automotive` to see whether the interface is registered at all.',
    'Look for an init service for this HAL exiting or restarting in this same log.',
    'Confirm the interface is declared in the device VINTF manifest; an undeclared HAL is never started.',
    'Check for SELinux denials against the HAL’s domain.',
  ],
  docsUrl: 'https://source.android.com/docs/automotive/vhal',
})

export const aaosRules: Rule[] = [
  vhalDeath,
  carServiceCrash,
  propertySetError,
  carWatchdog,
  carPower,
  carUxRestrictions,
  carUserSwitch,
  carAudio,
  carEvs,
  automotiveHalMissing,
]
