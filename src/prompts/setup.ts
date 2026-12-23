import { answer } from "./navigation";
import { labelProblem } from "../config/tickets";
import { worktreeRoot } from "../config/directory";
import * as p from "@clack/prompts";
import { basename, dirname } from "node:path";
import type { ConfigFile } from "../config/files";
import {
  branchType,
  defaultDirectory,
  defaults,
  editors,
  projectConfig,
  type Preferences,
  type Settings,
} from "../config/schema";
import { detectCommands } from "../utils/detect";
import { displayPath } from "../utils/display-path";
import {
  editorLabel,
  editorOptions,
  fallbackOptions,
  suggestedFallback,
  supportsWindowControl,
} from "../utils/editor";
import { baseBranches, ignored } from "../utils/git";
import type { Wizard } from "./wizard";

const keys = [
  { value: "editor", label: "Preferred editor" },
  { value: "fallbackEditor", label: "Fallback editor" },
  { value: "openInEditor", label: "Open automatically" },
  { value: "editorWindow", label: "Editor window" },
  { value: "branchTypes", label: "Branch types" },
] as const;

async function chooseTypes(wizard: Wizard, current: string[]) {
  const names = [...new Set([...defaults.branchTypes, ...current])];
  const selected = await wizard.checklist({
    message: "Which branch types should be available?",
    options: [...names.map((value) => ({ value })), { value: "+", label: "Add custom types…" }],
    initialValues: current,
    required: true,
  });
  const types = names.filter((name) => selected.includes(name));
  if (selected.includes("+")) {
    const split = (text: string) => text.split(",").map((s) => s.trim());
    const extra = await wizard.suggested({
      message: "Enter custom branch types (separate with commas)",
      suggestion: ["hotfix", "release", "refactor"],
      validate: (value) => {
        if (!value) return "Enter a branch type or press Tab to insert the suggestions.";
        if (!value.trim()) return "Enter a branch type.";
        for (const type of split(value)) {
          if (!type) return "Enter a branch type between commas or remove the extra comma.";
          if (!branchType.safeParse(type).success)
            return `“${type}” must start with a letter or digit and use only letters, digits, hyphens or underscores.`;
        }
      },
    });
    if (extra) types.push(...split(extra));
  }
  return [...new Set(types)];
}

async function chooseFallback(wizard: Wizard, inherited: Preferences["fallbackEditor"]) {
  const choices = fallbackOptions();
  if (!choices.length) return;
  if (choices.length === 1) {
    const only = choices[0]!;
    if (!wizard.replaying)
      p.log.info(`Using ${only.label} as the fallback editor for standalone terminals.`);
    return only.value === inherited ? undefined : only.value;
  }

  const inherit =
    inherited && choices.some((option) => option.value === inherited)
      ? [{ value: "inherit" as const, label: `Use global preference (${editors[inherited]})` }]
      : [];

  const fallback = await wizard.select<NonNullable<Preferences["fallbackEditor"]> | "inherit">({
    message: "Fallback editor (for terminals outside an editor)",
    options: [...inherit, ...choices],
    initialValue: inherit.length ? "inherit" : suggestedFallback(),
  });
  return fallback === "inherit" ? undefined : fallback;
}

const windowLabels = {
  default: "Editor's default",
  existing: "Existing window",
  new: "New window",
};

function canChooseWindow(settings: Preferences) {
  return settings.openInEditor && supportsWindowControl(settings.editor, settings.fallbackEditor);
}

type PreferenceKey = keyof Preferences;

async function chooseScope(wizard: Wizard) {
  if (!wizard.replaying) p.log.info("No global configuration found.");
  return await wizard.select({
    message: "Where should your editor settings and branch types apply?",
    options: [
      { value: "global", label: "All projects (create a global configuration)" },
      { value: "project", label: "This project only" },
    ],
    initialValue: "global",
  });
}

async function projectOverrides(
  wizard: Wizard,
  saved: Partial<Preferences>,
): Promise<PreferenceKey[]> {
  if (!Object.keys(saved).length) {
    if (!wizard.replaying)
      p.log.info("No global preferences are set. Your choices will apply only to this project.");
    return [];
  }

  const values = {
    editor: saved.editor && editorLabel(saved.editor, saved.fallbackEditor),
    fallbackEditor: saved.fallbackEditor && editors[saved.fallbackEditor],
    openInEditor: saved.openInEditor === undefined ? undefined : saved.openInEditor ? "Yes" : "No",
    editorWindow: saved.editorWindow && windowLabels[saved.editorWindow],
    branchTypes: saved.branchTypes?.join(", "),
  };
  const configured = keys.filter(({ value }) => values[value] !== undefined);
  // Keep wrapped branch names aligned with the value column inside the note.
  const labelWidth =
    Math.max("Fetch before creation".length, ...keys.map(({ label }) => label.length)) + 2;
  const valueWidth = (process.stdout.columns ?? 80) - 6 - labelWidth;
  const rows = configured.map(({ value, label }) => {
    const text = values[value] ?? "";
    if (valueWidth < 12) return `${label}\n  ${text}`;
    const wrapped = Bun.wrapAnsi(text, valueWidth).replaceAll("\n", "\n" + " ".repeat(labelWidth));
    return label.padEnd(labelWidth) + wrapped;
  });
  if (saved.maxSlugLength !== undefined)
    rows.push("Max slug length".padEnd(labelWidth) + saved.maxSlugLength);
  if (saved.fetchBeforeCreate !== undefined)
    rows.push(
      "Fetch before creation".padEnd(labelWidth) + (saved.fetchBeforeCreate ? "Yes" : "No"),
    );
  if (saved.syncStrategy) rows.push("Sync strategy".padEnd(labelWidth) + saved.syncStrategy);
  if (saved.autoResolveLockfiles !== undefined)
    rows.push("Resolve lockfiles".padEnd(labelWidth) + (saved.autoResolveLockfiles ? "Yes" : "No"));
  if (saved.installDependenciesOnSync !== undefined)
    rows.push(
      "Install on sync".padEnd(labelWidth) + (saved.installDependenciesOnSync ? "Yes" : "No"),
    );
  if (saved.commitTypes)
    rows.push("Commit types".padEnd(labelWidth) + saved.commitTypes.join(", "));
  if (saved.commitTypeMap)
    rows.push(
      "Commit type map".padEnd(labelWidth) +
        Object.entries(saved.commitTypeMap)
          .map(([k, v]) => k + " → " + v)
          .join(", "),
    );
  if (saved.commitTicketPosition)
    rows.push("Ticket position".padEnd(labelWidth) + saved.commitTicketPosition);
  if (saved.maxCommitSubjectLength !== undefined)
    rows.push(
      "Max subject length".padEnd(labelWidth) + (saved.maxCommitSubjectLength ?? "Disabled"),
    );
  if (!wizard.replaying) p.note(rows.join("\n"), "Global preferences");
  if (!configured.length) return [];

  const override = await wizard.select({
    message: "Which preferences should this project use?",
    options: [
      { value: false, label: "Use global preferences" },
      { value: true, label: "Customize for this project…" },
    ],
  });
  if (!override) return [];
  const options = configured.filter(({ value }) => {
    if (value === "fallbackEditor") return !saved.editor || saved.editor === "auto";
    if (value === "editorWindow")
      return !saved.editor || canChooseWindow({ ...defaults, ...saved });
    return true;
  });
  if (!options.length) return [];
  return await wizard.checklist({
    message: "Which preferences would you like to customize?",
    options,
    required: false,
  });
}

export async function preferences(
  wizard: Wizard,
  saved: Partial<Preferences> = {},
  overrides: PreferenceKey[] = [],
) {
  const inherited = { ...defaults, ...saved };
  const needs = (key: PreferenceKey) => saved[key] === undefined || overrides.includes(key);
  const settings: Partial<Preferences> = {};
  if (needs("editor")) {
    const options = editorOptions(inherited.fallbackEditor);
    settings.editor = await wizard.select({
      message: "Which editor do you prefer?",
      options,
      initialValue: options.some((option) => option.value === inherited.editor)
        ? inherited.editor
        : "auto",
    });
  }
  const editor = settings.editor ?? inherited.editor;
  if (editor === "auto" && needs("fallbackEditor")) {
    const fallback = await chooseFallback(wizard, inherited.fallbackEditor);
    if (fallback) settings.fallbackEditor = fallback;
  }
  if (needs("openInEditor")) {
    const target = editor === "auto" ? "your editor" : editors[editor];
    settings.openInEditor = await wizard.select({
      message: `Automatically open new worktrees in ${target}?`,
      options: [
        { value: true, label: "Yes" },
        { value: false, label: "No" },
      ],
      initialValue: inherited.openInEditor,
    });
  }
  if (needs("editorWindow") && canChooseWindow({ ...inherited, ...settings })) {
    settings.editorWindow = await wizard.select<Preferences["editorWindow"]>({
      message: "Which window should the editor use for new worktrees?",
      options: [
        { value: "default", label: "Use the editor's default" },
        { value: "existing", label: "Reuse an existing window" },
        { value: "new", label: "Open in a new window" },
      ],
      initialValue: inherited.editorWindow,
    });
  }
  if (needs("branchTypes")) settings.branchTypes = await chooseTypes(wizard, inherited.branchTypes);
  return settings;
}

async function chooseBase(wizard: Wizard, main: string) {
  const { detected, alternatives } = baseBranches(main);
  if (detected === "HEAD" && !alternatives.length) {
    if (!wizard.replaying)
      p.log.info("No named branch is available. The base will be detected when needed.");
    return;
  }
  if (!alternatives.length) {
    if (!wizard.replaying) p.log.info(`Using ${detected} as the base branch.`);
    return detected;
  }

  const automatic =
    detected !== "HEAD" &&
    (await wizard.select({
      message: "Which base branch should new worktrees use?",
      options: [
        { value: true, label: `Use ${detected}`, hint: "detected base branch" },
        { value: false, label: "Choose another branch…" },
      ],
    }));
  if (automatic) return detected;
  return wizard.ask<string>("base branch", async (initialValue) =>
    answer(
      await p.autocomplete({
        initialValue,
        message: "Select a base branch (type to filter)",
        options: alternatives.map((value) => ({ value })),
        maxItems: 8,
        validate: (value) =>
          value ? undefined : "Choose a branch from the list or change your search.",
      }),
    ),
  );
}

export async function projectWizard(
  wizard: Wizard,
  root: string,
  main: string,
  saved?: Partial<Preferences>,
) {
  const scope = saved ? "project" : await chooseScope(wizard);
  const overrides = saved ? await projectOverrides(wizard, saved) : [];
  const answers = await preferences(wizard, saved, overrides);
  if (scope === "global" && !wizard.replaying)
    p.log.info("The remaining settings apply only to this project.");
  const baseBranch = await chooseBase(wizard, main);
  const directory = await wizard.suggested({
    message: "Where should new worktrees be created?",
    suggestion: defaultDirectory,
    defaultValue: defaultDirectory,
    validate: (value) => {
      const path = value?.trim() || defaultDirectory;
      if (!projectConfig.shape.worktreeDirectory.safeParse(path).success)
        return "Enter a directory path without control characters.";
      try {
        worktreeRoot(main, path);
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    },
    preview: (value) =>
      value.includes("{repo}") ? value.replaceAll("{repo}", () => basename(main)) : undefined,
  });
  const worktreeDirectory = directory.trim() || defaultDirectory;
  const ticketPrefix = (
    await wizard.text({
      message: "Ticket prefix (optional, e.g. ACME for ACME-123)",
      validate: (value) =>
        !value?.trim() || projectConfig.shape.ticketPrefix.safeParse(value).success
          ? undefined
          : "Start with a letter and use only letters and numbers.",
      placeholder: "Press Enter to skip",
    })
  ).trim();
  const noTicketLabel =
    ticketPrefix &&
    (
      await wizard.text({
        message: "Branch label for work without a ticket (optional)",
        placeholder: "e.g. NO-TICKET or NO-JIRA · Press Enter to skip",
        validate: (value) =>
          labelProblem(value?.trim(), ticketPrefix) ??
          (!value?.trim() || projectConfig.shape.noTicketLabel.safeParse(value).success
            ? undefined
            : "Start with a letter or digit. Use letters, digits, hyphens or underscores."),
      })
    ).trim();
  const settings: Settings = {
    ...(scope === "project" && answers),
    ...(baseBranch && { baseBranch }),
    worktreeDirectory,
    ...(ticketPrefix && { ticketPrefix }),
    ...(noTicketLabel && { noTicketLabel }),
  };

  const options = detectCommands(root);
  const commands = options.map((o) => o.value);
  if (commands.length) {
    if (!wizard.replaying)
      p.log.info("Setup won't run these commands. You can edit them later in .worktree.json.");
    const selected = await wizard.checklist({
      message: "Which commands should run after each new worktree is created?",
      options,
      initialValues: commands,
      required: false,
    });
    settings.postCreateCommands = commands.filter((command) => selected.includes(command));
  } else {
    if (!wizard.replaying)
      p.log.info("No commands detected. Add any custom commands to postCreateCommands.");
    settings.postCreateCommands = [];
  }
  if (
    saved?.installDependenciesOnSync !== false &&
    commands.some((c) => /^(npm|pnpm|bun|yarn) (ci|install)$/.test(c))
  )
    if (!wizard.replaying)
      p.log.info(
        "Worktree will also install dependencies after syncing when dependency files change.",
      );
  const personal = await wizard.select({
    message: "Who is the project configuration for?",
    options: [
      { value: true, label: "Just me (ignore .worktree.json locally)" },
      { value: false, label: "My team (share .worktree.json by committing it)" },
    ],
  });
  return { settings, personal, global: scope === "global" ? answers : undefined };
}

export async function confirmSave(files: ConfigFile[], allowOpen: boolean) {
  const both = files.length === 2;
  for (const { path, settings, scope } of files) {
    const preview = `${displayPath(path)}\n\n${JSON.stringify(settings, null, 2)}`;
    const title = scope === "global" ? "Global configuration" : "Project configuration";
    p.note(preview, both ? title : "Review your configuration");
  }
  const project = files.find((file) => file.scope !== "global");
  if (project?.scope === "personal") {
    p.log.info("Git will ignore .worktree.json locally. Your .gitignore will stay unchanged.");
  } else if (project) {
    if (ignored(dirname(project.path))) {
      p.log.warn("Git already ignores .worktree.json. Review your ignore rules before sharing it.");
    } else {
      p.log.info("To share these settings, commit .worktree.json after setup.");
    }
  }
  return answer(
    await p.select<"save" | "saveAndOpen" | "cancel">({
      message: both ? "Save both configurations?" : "Save this configuration?",
      initialValue: "save",
      options: [
        { value: "save", label: "Save" },
        ...(allowOpen ? [{ value: "saveAndOpen" as const, label: "Save and open" }] : []),
        { value: "cancel", label: "Cancel" },
      ],
    }),
  );
}
