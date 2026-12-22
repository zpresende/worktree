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
const ticketPosition = z.enum(["scope", "prefix", "suffix"]);
const strategy = z.enum(["merge", "rebase", "ff-only"]);
const commands = z
  .array(z.string().refine((command) => !!command.trim() && !command.includes("\0")))
  .optional();
export const preferences = z.strictObject({
  editor,
  fallbackEditor: fallbackEditor.optional(),
  openInEditor: z.boolean(),
  editorWindow,
  branchTypes: z.array(branchType).min(1),
  commitTypes: z.array(branchType).min(1),
  commitTypeMap: z.record(branchType, branchType),
  commitTicketPosition: ticketPosition,
  maxCommitSubjectLength: z.number().int().positive().nullable(),
  fetchBeforeCreate: z.boolean(),
  syncStrategy: strategy,
  autoResolveLockfiles: z.boolean(),
  installDependenciesOnSync: z.boolean(),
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
  postCreateCommands: commands,
  postSyncCommands: commands,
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
  commitTypes: 'Provide at least one commit type, for example ["feat", "fix"].',
  commitTypeMap: 'Map branch types to commit types, for example {"feature": "feat"}.',
  commitTicketPosition: choices(ticketPosition.options),
  maxCommitSubjectLength: "Use a positive whole number or null to disable the warning.",
  fetchBeforeCreate: "Use true or false.",
  maxSlugLength: "Use a positive whole number, such as 50.",
  baseBranch: 'Enter a branch name such as "main" or "origin/main".',
  worktreeDirectory: 'Enter a directory path such as "../{repo}-worktrees".',
  ticketPrefix: 'Enter a prefix such as "ACME" or omit this setting.',
  noTicketLabel: 'Use a label such as "NO-TICKET" or null for no label.',
  syncStrategy: choices(strategy.options),
  autoResolveLockfiles: "Use true or false.",
  installDependenciesOnSync: "Use true or false.",
  postSyncCommands: 'Use an array of commands such as ["pnpm run generate"] or [] for none.',
  postCreateCommands: 'Use an array of commands such as ["nvm use"] or [] for none.',
};

export const defaults: Preferences = {
  editor: "auto",
  openInEditor: true,
  editorWindow: "default",
  branchTypes: ["feature", "fix", "chore", "maintenance"],
  commitTypes: [
    "feat",
    "fix",
    "chore",
    "docs",
    "style",
    "refactor",
    "perf",
    "test",
    "build",
    "ci",
    "revert",
  ],
  commitTypeMap: { feature: "feat", bugfix: "fix", hotfix: "fix", maintenance: "chore" },
  commitTicketPosition: "scope",
  maxCommitSubjectLength: 72,
  fetchBeforeCreate: true,
  syncStrategy: "merge",
  autoResolveLockfiles: true,
  installDependenciesOnSync: true,
  maxSlugLength: 50,
};

export const defaultDirectory = "../{repo}-worktrees";
