import { TextPrompt, type Validate } from "@clack/core";
import * as p from "@clack/prompts";
import { styleText } from "node:util";

type Options = {
  message: string;
  suggestion?: string | string[];
  placeholder?: string;
  initialValue?: string;
  defaultValue?: string;
  preview?: (value: string) => string | undefined;
  validate?: Validate<string>;
};

export class SuggestedTextPrompt extends TextPrompt {
  constructor({
    message,
    suggestion,
    placeholder,
    initialValue,
    defaultValue,
    preview,
    validate,
  }: Options) {
    const text = Array.isArray(suggestion)
      ? suggestion.join(", ")
      : (suggestion ?? placeholder ?? " ");
    const hint = defaultValue ? "edit default" : "insert suggestions";
    super({
      initialValue,
      validate,
      defaultValue,
      render() {
        const bar = styleText("gray", p.S_BAR);
        const title = `${bar}\n${p.symbol(this.state)}  ${message}`;
        if (this.state === "submit" || this.state === "cancel") {
          const value = styleText(
            this.state === "submit" ? "dim" : ["dim", "strikethrough"],
            this.state === "submit" ? (this.value ?? "") : this.userInput,
          );
          return `${title}\n${bar}  ${value}`;
        }

        const input = this.userInput
          ? this.userInputWithCursor
          : styleText("inverse", text.charAt(0)) + styleText("dim", text.slice(1));
        const line = `${p.symbolBar(this.state)}  ${input}`;
        if (this.state === "error") {
          return `${title}\n${line}\n${styleText("yellow", p.S_BAR_END + "  " + this.error)}`;
        }

        const action = !this.userInput && defaultValue ? "use default" : "confirm";
        const hints = [`${styleText("dim", "Enter:")} ${action}`];
        if (!this.userInput && suggestion)
          hints.unshift(`${styleText("dim", "Tab or →:")} ${hint}`);
        const resolved = preview?.(this.userInput.trim() || defaultValue || "");
        const lines = [title, line];
        if (resolved)
          lines.push(`${p.symbolBar(this.state)}  ${styleText("dim", "→ " + resolved)}`);
        return [...lines, ...p.formatInstructionFooter(process.stdout, hints, true)].join("\n");
      },
    });

    this.on("key", (_, key) => {
      if (!suggestion || this.userInput || key.ctrl || key.meta || key.shift) return;
      if (key.name === "tab" || key.name === "right") {
        // Write into readline too so the accepted text stays editable.
        this._setUserInput(text, true);
      }
    });
  }
}
