import * as p from "@clack/prompts";
import { ticketId, UsageError, type Values } from "../new/naming";
import { interactive } from "../new/output";
import { answer } from "./setup";
import type { Tree } from "../remove/inspect";
export async function match(trees: Tree[], input: string, values: Values, unattended = false) {
  const matches = await branchMatcher(input, values, unattended);
  return matches && trees.filter((tree) => matches(tree.branch));
}
export async function branchMatcher(input: string, values: Values, unattended: boolean) {
  // A full local ref always names one branch, even if its name looks like a ticket.
  if (input.startsWith("refs/heads/"))
    return (branch?: string) => branch === input.slice("refs/heads/".length);
  const ticketless = /^no-(ticket|jira)$/i.test(input);
  if (!ticketless && !/^(?:[a-z][a-z0-9]*-)?\d+$/i.test(input))
    return (branch?: string) => branch === input;

  let identifier: string;
  if (ticketless) {
    if (!values.noTicketLabel) {
      if (!interactive || unattended)
        throw new UsageError("No ticketless label is configured. Supply an exact branch name.");
      console.warn("No ticketless label is configured. Select the worktrees manually.");
      return undefined;
    }
    identifier = values.noTicketLabel.toUpperCase();
  } else {
    if (!values.ticketPrefix && /^\d+$/.test(input) && interactive && !unattended) {
      input = answer(
        await p.text({
          message: "No ticket prefix is configured. Enter the full ticket ID",
          placeholder: "ACME-123",
          validate: (value) =>
            /^[a-z][a-z0-9]*-\d+$/i.test(value ?? "") ? undefined : "Enter a full ticket ID.",
        }),
      );
    }
    identifier = ticketId(input, values.ticketPrefix);
  }
  // Collect literal and identifier matches together before deciding whether it is safe to proceed.
  return (branch?: string) => {
    if (!branch) return false;
    if (branch === input || branch.toUpperCase() === identifier) return true;
    const segment = branch.split("/")[1]?.toUpperCase();
    return segment === identifier || !!segment?.startsWith(identifier + "-");
  };
}
