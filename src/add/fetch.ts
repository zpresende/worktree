import { Cancelled, Declined } from "../prompts/navigation";
import { type Output, visible } from "../new/output";
import { choose } from "../prompts/new";
import { remoteRepo } from "./review";

export async function refresh(
  main: string,
  remote: string,
  out: Output,
  ask: boolean,
  cached: boolean,
  review?: { repo: string; refspec: string },
) {
  for (;;) {
    if (review && remoteRepo(main, remote) !== review.repo)
      throw new Error("The PR fetch URL changed. Select the remote again.");
    try {
      // A regular fetch retains deleted remote branches. Read the advertised
      // destinations so they can be excluded without pruning the user's refs.
      let report = "";
      await out.git(
        main,
        [
          "fetch",
          "--verbose",
          "--porcelain",
          "--no-prune",
          "--no-tags",
          "--no-recurse-submodules",
          "--no-write-fetch-head",
          "--refmap=",
          "--",
          remote,
          review?.refspec ?? "+refs/heads/*:refs/remotes/" + remote + "/*",
        ],
        "Fetching " + remote,
        "Fetched " + remote,
        {},
        (chunk) => {
          report += chunk;
        },
      );
      return new Set(
        report
          .trimEnd()
          .split("\n")
          .map((line) => line.slice(line.lastIndexOf(" ") + 1)),
      );
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      const detail = "Could not fetch " + remote + ". " + visible(String(error));
      if (!ask) throw new Error(detail + (cached ? " Use --no-fetch to use cached data." : ""));
      out.warn(detail);
      const action = await choose("How would you like to continue?", [
        "Cancel",
        ...(cached ? ["Use cached branches"] : []),
        "Retry",
      ]);
      if (action === "Cancel") throw new Declined();
      if (action !== "Retry") {
        out.warn("Using cached data. It may be stale.");
        return false;
      }
    }
  }
}
