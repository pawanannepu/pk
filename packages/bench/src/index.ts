/**
 * `@pk/bench`: runs the compiled pk headlessly on fresh task copies, grades each run with hidden checks,
 * and reports pass rate, cost and turns per configuration (spec 0026).
 */

/** Configuration files and the run's settings and environment. */
export { BenchConfig, loadConfig, runEnv, runSettings } from "./config.ts";
/** Report records, the pure summary, the table and the comparison. */
export {
	BenchReport,
	ConfigSummary,
	compareReports,
	RunRecord,
	RunStatus,
	summarize,
	summaryTable,
} from "./report.ts";
/** The runner and its ports. */
export {
	CHECK_OUTPUT_LIMIT,
	CHECK_TIMEOUT_MS,
	type CommandOutput,
	parseHeadless,
	pkArgs,
	type RunCheck,
	type RunDeps,
	type RunPk,
	type RunPlanItem,
	runAll,
	runOne,
	runPlan,
	type Workspace,
} from "./run.ts";
/** Task folders. */
export { type LoadedTasks, loadTasks, type Task, TaskSpec } from "./task.ts";
