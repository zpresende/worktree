import * as p from "@clack/prompts";
import { answer, Back, checklist, navigable } from "./navigation";
import { SuggestedTextPrompt } from "./suggested-text";

// Only run the read-only questions here. Rebuild conditional steps from the
// answers preceding the one being edited. Never replay a write or an approval.
export class Wizard {
  private history: { key: string; value: unknown }[] = [];
  private index = 0;
  private resume = 0;

  async run<T>(questions: () => Promise<T>): Promise<T> {
    for (;;) {
      this.index = 0;
      try {
        return await questions();
      } catch (error) {
        if (!(error instanceof Back) || !this.index) throw error;
        this.resume = this.index - 1;
      }
    }
  }

  // A review can also edit values entered in earlier text or select prompts.
  revise(key: string, value: string) {
    const saved = this.history.find((step) => step.key === key);
    if (saved && typeof saved.value === "string") saved.value = value;
  }

  get replaying() {
    return this.index < this.resume;
  }

  async ask<T>(key: string, prompt: (previous?: T) => Promise<T>): Promise<T> {
    const saved = this.history[this.index];
    if (saved?.key !== key) {
      this.history.length = this.index;
      this.resume = this.index;
    }
    const previous = saved?.key === key ? (saved.value as T) : undefined;
    const value = this.replaying ? previous! : await navigable(() => prompt(previous));
    this.history[this.index++] = { key, value };
    return value;
  }

  select<T>(options: p.SelectOptions<T>) {
    return this.ask<T>(options.message, async (previous) =>
      answer(await p.select({ ...options, initialValue: previous ?? options.initialValue })),
    );
  }

  text(options: p.TextOptions) {
    return this.ask<string>(options.message, async (initialValue) =>
      answer(await p.text({ ...options, initialValue })),
    );
  }

  suggested(options: ConstructorParameters<typeof SuggestedTextPrompt>[0]) {
    return this.ask<string>(
      options.message,
      async (initialValue) =>
        answer(await new SuggestedTextPrompt({ ...options, initialValue }).prompt()) ?? "",
    );
  }

  checklist<T extends string>(options: Parameters<typeof checklist<T>>[0]) {
    return this.ask<T[]>(options.message, async (previous) =>
      answer(await checklist({ ...options, initialValues: previous ?? options.initialValues })),
    );
  }
}
