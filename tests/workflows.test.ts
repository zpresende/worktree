import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const retry = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, "../.github/workflows/retry-macos.yml"), "utf8"),
) as { jobs: { retry: { steps: { run: string }[] } } };

const waiting = {
  id: 21,
  conclusion: "cancelled",
  runner_id: 0,
  labels: ["macos-15"],
  steps: [] as string[],
};
const intel = { ...waiting, id: 22, labels: ["macos-15-intel"] };
const unavailable =
  "The job was not acquired by Runner of type hosted even after multiple attempts";

// Exercise the actual workflow step with no credentials or network requests.
function retryRequest(jobs: (typeof waiting)[], message = unavailable, attempt = 1) {
  const script = `
    gh() {
      case "$2" in
        */attempts/1/jobs"?"per_page=100) echo "$JOBS" ;;
        */annotations) echo "$ANNOTATIONS" ;;
        */runs/40) echo "$CURRENT" ;;
        --method) echo "$3 $4" ;;
        *) exit 2 ;;
      esac
    }
    ${retry.jobs.retry.steps[0]!.run}
  `;
  const result = Bun.spawnSync(["/bin/bash", "-c", script], {
    env: {
      GITHUB_REPOSITORY: "test/repo",
      RUN_ID: "40",
      JOBS: JSON.stringify({ total_count: jobs.length, jobs }),
      ANNOTATIONS: JSON.stringify([{ message }]),
      CURRENT: JSON.stringify({ run_attempt: attempt, status: "completed", conclusion: "failure" }),
    },
  });
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  return result.stdout.toString().match(/^POST .+$/gm) ?? [];
}

const workflowTest = test.skipIf(!Bun.which("jq"));

workflowTest("only the unassigned Mac and its dependent jobs get a retry", () => {
  expect(retryRequest([waiting, { ...intel, conclusion: "success" }])).toEqual([
    "POST repos/test/repo/actions/jobs/21/rerun",
  ]);
  expect(retryRequest([intel, { ...waiting, conclusion: "skipped" }])).toEqual([
    "POST repos/test/repo/actions/jobs/22/rerun",
  ]);
  expect(retryRequest([waiting, intel])).toEqual([
    "POST repos/test/repo/actions/runs/40/rerun-failed-jobs",
  ]);
});

workflowTest(
  "a cancellation, executed step, unrelated failure or later attempt prevents retry",
  () => {
    expect(retryRequest([waiting], "The run was canceled by its owner.")).toEqual([]);
    expect(retryRequest([waiting], "Due to capacity constraints, jobs may take longer.")).toEqual(
      [],
    );
    expect(retryRequest([{ ...waiting, runner_id: 8 }])).toEqual([]);
    expect(retryRequest([{ ...waiting, steps: ["setup"] }])).toEqual([]);
    expect(retryRequest([{ ...waiting, labels: ["ubuntu-24.04"] }])).toEqual([]);
    expect(retryRequest([waiting, { ...intel, conclusion: "failure" }])).toEqual([]);
    expect(retryRequest([waiting], unavailable, 2)).toEqual([]);
  },
);
