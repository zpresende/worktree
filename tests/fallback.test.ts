import { afterEach, expect, mock, spyOn, test } from "bun:test";
import * as p from "@clack/prompts";
import { defaults } from "../src/config/schema";
import { Wizard } from "../src/prompts/wizard";
import { preferences } from "../src/prompts/setup";
import * as editor from "../src/utils/editor";

afterEach(() => mock.restore());

test("a single editor is selected automatically and inherited without duplication", async () => {
  spyOn(editor, "fallbackOptions").mockReturnValue([{ value: "zed", label: "Zed" }]);
  spyOn(editor, "editorOptions").mockReturnValue([{ value: "auto", label: "Auto-detect (Zed)" }]);
  spyOn(editor, "supportsWindowControl").mockReturnValue(false);
  const select = spyOn(p, "select").mockResolvedValue("auto");
  const info = spyOn(p.log, "info").mockImplementation(() => {});

  expect(await preferences(new Wizard(), defaults, ["editor"])).toEqual({
    editor: "auto",
    fallbackEditor: "zed",
  });
  expect(info).toHaveBeenCalledWith("Using Zed as the fallback editor for standalone terminals.");
  expect(
    await preferences(new Wizard(), { ...defaults, fallbackEditor: "zed" }, [
      "editor",
      "fallbackEditor",
    ]),
  ).toEqual({
    editor: "auto",
  });
  expect(select).toHaveBeenCalledTimes(2);
});

test("no installed editor leaves auto-detection without a fallback", async () => {
  spyOn(editor, "fallbackOptions").mockReturnValue([]);
  spyOn(editor, "editorOptions").mockReturnValue([
    { value: "auto", label: "Auto-detect (No editor detected)" },
  ]);
  spyOn(editor, "supportsWindowControl").mockReturnValue(false);
  const select = spyOn(p, "select").mockResolvedValue("auto");
  expect(await preferences(new Wizard(), defaults, ["editor"])).toEqual({ editor: "auto" });
  expect(select).toHaveBeenCalledTimes(1);
});

test("multiple installed editors prompt for a fallback", async () => {
  const options = [
    { value: "zed", label: "Zed" },
    { value: "code", label: "VS Code" },
  ] as const;
  spyOn(editor, "fallbackOptions").mockReturnValue([...options]);
  spyOn(editor, "editorOptions").mockReturnValue([
    { value: "auto", label: "Auto-detect" },
    ...options,
  ]);
  spyOn(editor, "suggestedFallback").mockReturnValue("zed");
  spyOn(editor, "supportsWindowControl").mockReturnValue(false);
  const select = spyOn(p, "select").mockResolvedValueOnce("auto").mockResolvedValueOnce("code");
  expect(await preferences(new Wizard(), defaults, ["editor"])).toEqual({
    editor: "auto",
    fallbackEditor: "code",
  });
  expect(select).toHaveBeenCalledTimes(2);
  expect(select.mock.calls[1]?.[0]).toMatchObject({ options, initialValue: "zed" });
});
