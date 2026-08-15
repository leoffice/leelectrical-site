/**
 * Canonical stage machines for the Applications / Permits module.
 * Re-exports the ConEd + DOB brains so host code can depend on one module
 * surface (switch-on later without hunting lib paths).
 *
 * Spec: LEPRO_APPLICATIONS_TAB_SPEC.md §2
 */
export {
  CONED_STAGES,
  CONED_STAGE_LABELS,
  STAGE_BUCKET as CONED_STAGE_BUCKET,
  stageHealth as conedStageHealth,
  classifyConedMessageType,
  stageForConedEvent,
  mergeConedStage,
  buildConedPermitFromEmail,
  nextActionForStage as nextActionForConedStage,
  extractMcNumber,
  conedPatchFromInsight,
  isConedAgencyInsight,
  mergePermitList as mergeConedPermitList,
} from "../../lib/conedPermit.js";

export {
  CITY_STAGES as DOB_STAGES,
  CITY_STAGE_LABELS as DOB_STAGE_LABELS,
  CITY_STAGE_BUCKET as DOB_STAGE_BUCKET,
  cityStageHealth as dobStageHealth,
  classifyCityMessageType as classifyDobMessageType,
  stageForCityEvent as stageForDobEvent,
  mergeCityStage as mergeDobStage,
  buildCityPermitFromEmail as buildDobPermitFromEmail,
  nextActionForCityStage as nextActionForDobStage,
  extractDobNumber,
  cityPatchFromInsight as dobPatchFromInsight,
  isCityAgencyInsight as isDobAgencyInsight,
  mergeCityPermitList as mergeDobPermitList,
} from "../../lib/cityPermit.js";

/** Shared roll-up buckets (§2.3) used by both agency menus + Action-needed strip. */
export const STAGE_BUCKETS = Object.freeze([
  "Open",
  "Waiting-on-us",
  "Scheduled",
  "At-risk",
  "Passed",
  "Terminal",
]);
