/**
 * Applications board: cross-job ConEd + DOB rows + Action-needed strip.
 * Spec: LEPRO_APPLICATIONS_TAB_SPEC.md §1.2 / §1.5
 *
 * Pure data only — UI lives in views/Permits.jsx behind the module flag.
 */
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
} from "../../lib/permitsBoard.js";
