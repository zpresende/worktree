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
