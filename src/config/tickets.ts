// The identifier occupies the first segment after the branch type. A complete
// ticket always wins over a shorter label, even with a different project prefix.
export function leadingTicket(text: string) {
  return text.match(/^[a-z][a-z0-9]*-\d+(?=-|$)/i)?.[0].toUpperCase();
}

export function labelProblem(label?: string | null, prefix?: string) {
  if (!label) return;
  if (label.toUpperCase() === prefix?.toUpperCase())
    return "Choose a label different from ticketPrefix.";
  if (leadingTicket(label)) return "A ticketless label cannot start with a ticket ID.";
}

export function matchesIdentifier(branch: string, input: string, id: string, ticketless: boolean) {
  const matches = (text: string) => {
    const upper = text.toUpperCase();
    return upper === id || upper.startsWith(id + "-");
  };
  const segment = branch.split("/")[1];
  if (ticketless && leadingTicket(segment ?? branch)) return false;
  return branch === input || branch.toUpperCase() === id || (!!segment && matches(segment));
}
