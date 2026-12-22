import { z } from "zod";

export const editors = {
  auto: "Auto-detect",
  zed: "Zed",
  code: "VS Code",
  cursor: "Cursor",
  webstorm: "WebStorm",
  windsurf: "Windsurf",
} as const;

export const branchType = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
export const baseBranch = z
  .string()
  .min(1)
  .regex(/^(?!-)[^\s]+$/);
const editor = z.enum(Object.keys(editors) as (keyof typeof editors)[]);
const fallbackEditor = editor.exclude(["auto"]);
const editorWindow = z.enum(["default", "existing", "new"]);
export const preferences = z.strictObject({
  editor,
  fallbackEditor: fallbackEditor.optional(),
  openInEditor: z.boolean(),
  editorWindow,
  branchTypes: z.array(branchType).min(1),
  fetchBeforeCreate: z.boolean(),
  maxSlugLength: z.number().int().positive(),
});
export const globalConfig = preferences.partial();
export const projectConfig = globalConfig.extend({
  baseBranch: baseBranch.optional(),
  worktreeDirectory: z
    .string()
    .trim()
    .min(1)
    .regex(/^\P{Cc}+$/u)
    .optional(),
  ticketPrefix: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9]*$/i)
    .optional(),
  noTicketLabel: z.string().trim().pipe(branchType).nullable().optional(),
  postCreateCommands: z
    .array(z.string().refine((command) => !!command.trim() && !command.includes("\0")))
    .optional(),
});

export type Preferences = z.infer<typeof preferences>;
export type Settings = z.infer<typeof projectConfig>;

function choices(options: string[]) {
  const list = new Intl.ListFormat("en", { type: "disjunction" });
  return `Use ${list.format(options.map((option) => JSON.stringify(option)))}.`;
}

export const settingHelp: Record<keyof Settings, string> = {
  editor: choices(editor.options),
  fallbackEditor: choices(fallbackEditor.options),
  openInEditor: "Use true or false.",
  editorWindow: choices(editorWindow.options),
  branchTypes: 'Provide at least one branch type, for example ["feature", "fix"].',
  fetchBeforeCreate: "Use true or false.",
  maxSlugLength: "Use a positive whole number, such as 50.",
  baseBranch: 'Enter a branch name such as "main" or "origin/main".',
  worktreeDirectory: 'Enter a directory path such as "../{repo}-worktrees".',
  ticketPrefix: 'Enter a prefix such as "ACME" or omit this setting.',
  noTicketLabel: 'Use a label such as "NO-TICKET" or null for no label.',
  postCreateCommands: 'Use an array of commands such as ["nvm use"] or [] for none.',
};

export const defaults: Preferences = {
  editor: "auto",
  openInEditor: true,
  editorWindow: "default",
  branchTypes: ["feature", "fix", "chore", "maintenance"],
  fetchBeforeCreate: true,
  maxSlugLength: 50,
};

export const defaultDirectory = "../{repo}-worktrees";
