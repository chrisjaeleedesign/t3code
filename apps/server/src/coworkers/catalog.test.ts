// oxlint-disable effecttsgo/node-builtin-import -- Real symlinks and temporary host paths exercise the Node adapter.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { coworkerContext } from "./context.ts";
import { listCoworkers, loadCoworker, readCoworkerResource, writeCoworkerNote } from "./catalog.ts";

let root: string;
let home: string;

beforeEach(async () => {
  root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "coworkers-"));
  vi.stubEnv("T3_COWORKERS_DIR", root);
  home = NodePath.join(root, "designer");
  await NodeFSP.mkdir(home);
  await NodeFSP.writeFile(
    NodePath.join(home, "AGENTS.md"),
    "# Designer\n\nDesign interfaces.\nPrivate guidance.",
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await NodeFSP.rm(root, { recursive: true, force: true });
});

it("discovers only current profiles without writing files or exposing memory and skill bodies", async () => {
  await NodeFSP.mkdir(NodePath.join(root, "empty"));
  await NodeFSP.writeFile(NodePath.join(root, "AGENTS.md"), "Shared");
  await NodeFSP.writeFile(NodePath.join(home, "MEMORY.md"), "Private");
  expect(await listCoworkers()).toEqual([
    { id: "designer", name: "Designer", description: "Design interfaces." },
  ]);
  const original = await loadCoworker("designer");
  expect(original.instructions).toBe(
    "Shared\n\n# Designer\n\nDesign interfaces.\nPrivate guidance.",
  );
  expect(original.memory).toBe("Private");
  expect((await NodeFSP.readdir(home)).sort()).toEqual(["AGENTS.md", "MEMORY.md"]);
  const skill = NodePath.join(home, ".agents", "skills", "draw");
  await NodeFSP.mkdir(skill, { recursive: true });
  const content = "---\ndescription: Sketch an idea\n---\nSecret";
  await NodeFSP.writeFile(NodePath.join(skill, "SKILL.md"), content);
  const current = await loadCoworker("designer");
  expect(current.revision).not.toEqual(original.revision);
  expect(current.skills).toEqual([{ id: "draw", description: "Sketch an idea" }]);
  expect(await readCoworkerResource("designer", "skills/draw")).toBe(content);
  await NodeFSP.writeFile(NodePath.join(skill, "SKILL.md"), "# Draw\nPrivate playbook");
  const edited = await loadCoworker("designer");
  expect(edited.skills).toEqual([{ id: "draw", description: "" }]);
  expect(edited.revision).not.toEqual(current.revision);
  await NodeFSP.unlink(NodePath.join(home, "AGENTS.md"));
  expect(await listCoworkers()).toEqual([]);
  await expect(loadCoworker("designer")).rejects.toThrow("unavailable");
});

it("publishes distinct notes per thread and makes concurrent retries idempotent", async () => {
  const save = (thread: string, text: string) => writeCoworkerNote("designer", thread, "req", text);
  const [first, second, retry] = await Promise.all([
    save("one", "abc"),
    save("two", "def"),
    save("one", "abc"),
  ]);
  expect(first).toBe(retry);
  expect(first).not.toBe(second);
  expect(await readCoworkerResource("designer", "notes")).toBe([first, second].sort().join("\n"));
  await expect(save("one", "overwrite")).rejects.toThrow("already used");
  expect(await readCoworkerResource("designer", first)).toBe("abc");
  await NodeFSP.mkdir(NodePath.join(root, "writer"));
  await NodeFSP.writeFile(NodePath.join(root, "writer", "AGENTS.md"), "Write.");
  await expect(readCoworkerResource("writer", first)).rejects.toThrow();
});

it("keeps larger notebooks readable across concurrent additions", async () => {
  const notes = NodePath.join(home, "notes");
  await NodeFSP.mkdir(notes);
  for (let i = 100; i <= 340; i++) await NodeFSP.writeFile(NodePath.join(notes, i + ".md"), "note");
  const first = (await readCoworkerResource("designer", "notes")).split("\n");
  expect(first).toHaveLength(241);
  expect(first.at(-1)).toBe("Next page: notes?after=339.md");
  await NodeFSP.writeFile(NodePath.join(notes, "001.md"), "new");
  expect(await readCoworkerResource("designer", "notes?after=339.md")).toBe("notes/340.md");
});

it("rejects path injection and symlinked homes, skill directories, notes and guidance", async () => {
  await NodeFSP.symlink(home, NodePath.join(root, "alias"), "dir");
  await NodeFSP.symlink(root, NodePath.join(home, "notes"), "dir");
  await NodeFSP.symlink(root, NodePath.join(home, ".agents"), "dir");
  for (const id of ["alias", "../designer", "designer/..", "."])
    await expect(loadCoworker(id)).rejects.toThrow();
  for (const resource of [
    "notes/../AGENTS.md",
    "notes/AGENTS.md",
    "skills/../../designer",
    "skills/designer",
  ])
    await expect(readCoworkerResource("designer", resource)).rejects.toThrow();
  await expect(writeCoworkerNote("designer", "thread", "request", "text")).rejects.toThrow();
  await NodeFSP.unlink(NodePath.join(home, "AGENTS.md"));
  await NodeFSP.symlink(NodePath.join(root, "secret"), NodePath.join(home, "AGENTS.md"));
  expect(await listCoworkers()).toEqual([]);
});

it("rejects oversized instructions and notes without truncating Unicode", async () => {
  const guidance = "X" + "💭".repeat(4000);
  await NodeFSP.writeFile(NodePath.join(home, "AGENTS.md"), guidance);
  const chunks = coworkerContext("designer", await loadCoworker("designer"));
  expect(chunks.every((entry) => Buffer.byteLength(entry.text) <= 4000)).toBe(true);
  expect(
    chunks
      .filter((entry) => entry.key.startsWith("coworker_instructions_"))
      .map((entry) => entry.text.slice(entry.text.indexOf("\n") + 1))
      .join(""),
  ).toBe(guidance);
  const oversized = "💭".repeat(8193);
  await expect(writeCoworkerNote("designer", "thread", "request", oversized)).rejects.toThrow();
  await NodeFSP.writeFile(NodePath.join(home, "AGENTS.md"), oversized);
  await expect(loadCoworker("designer")).rejects.toThrow("exceeds");
});
