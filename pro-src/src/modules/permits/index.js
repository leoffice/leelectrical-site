/**
 * LE Pro — Permits / Applications module (integration-ready boundary).
 *
 * Feature-flagged via tenant_config module key `permits` (see tenantConfig.js).
 * OFF by default on every plan tier; white-label stays dark until
 * moduleOverrides.permits === true. LE flagship enables via LE_TENANT_SEED.
 *
 * Public surface for the host app (import from here — not scattered lib paths):
 *  - MODULE_KEY / isPermitsEnabled
 *  - stage machines (ConEd + DOB) + shared buckets
 *  - board builder + Action-needed helpers
 *  - Permit / PermitEvent model helpers
 *  - meter application (4 options)
 *  - functionalities-to-lock-in checklist seed
 *
 * Host wiring (already in place):
 *  - tenantNav NAV_ITEMS: { to: "/permits", module: "permits" }
 *  - App.jsx ROUTE_ELEMENTS["/permits"] only registered when path is allowed
 *  - views/Permits.jsx returns null when module off
 *
 * ConEd intake (Form A) stays in lib/agencyForms — this module consumes job
 * paperwork + permit records after fill, does not own the PDF fill engine.
 *
 * Do not hard-couple into always-on nav. Switch-on = flip the per-tenant flag.
 */

export { MODULE_KEY, isPermitsEnabled } from "./featureFlag.js";

export {
  CONED_STAGES,
  CONED_STAGE_LABELS,
  CONED_STAGE_BUCKET,
  conedStageHealth,
  classifyConedMessageType,
  stageForConedEvent,
  mergeConedStage,
  buildConedPermitFromEmail,
  nextActionForConedStage,
  extractMcNumber,
  conedPatchFromInsight,
  isConedAgencyInsight,
  mergeConedPermitList,
  DOB_STAGES,
  DOB_STAGE_LABELS,
  DOB_STAGE_BUCKET,
  dobStageHealth,
  classifyDobMessageType,
  stageForDobEvent,
  mergeDobStage,
  buildDobPermitFromEmail,
  nextActionForDobStage,
  extractDobNumber,
  dobPatchFromInsight,
  isDobAgencyInsight,
  mergeDobPermitList,
  STAGE_BUCKETS,
} from "./stages.js";

export {
  buildPermitBoard,
  isActionNeeded,
  comparePermitRows,
  isAppliedInsight,
  canonAgency,
  agencyLabel,
  agencyOrder,
  foldConedForJob,
  foldCityForJob,
} from "./board.js";

export {
  normalizeAgency,
  createPermitRecord,
  createPermitEvent,
  appendPermitEvent,
  jobPermitHealth,
} from "./model.js";

export {
  METER_APPLICATION_OPTIONS,
  METER_APPLICATION_VALUES,
  meterApplicationLabel,
  isValidMeterApplication,
  getMeterApplication,
  recordMeterApplication,
  jobPatchMeterApplication,
} from "./meterApplication.js";

export {
  FUNCTIONALITIES_LOCK_IN,
  LEARNED_SKILLS_REMOVED,
  lockInProgressPct,
  functionalitiesLockInSeed,
  lockInDoneCount,
  lockInTotalCount,
  lockInRemainingCount,
  isLockInDone,
} from "./functionalitiesLockIn.js";
