// oxlint-disable effecttsgo/node-builtin-import -- Node provides O_NOFOLLOW, O_NONBLOCK and atomic create-only publication via link.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parse } from "yaml";

const key = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const noteName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,120}\.md$/;
const resourceLimit = 32 * 1024;

function root() {
  return NodePath.resolve(
    process.env.T3_COWORKERS_DIR?.trim() || NodePath.join(NodeOS.homedir(), ".t3", "coworkers"),
  );
}

function digest(value: unknown) {
  return NodeCrypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function hasCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

async function inspect(path: string) {
  try {
    return await NodeFSP.lstat(path);
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
  }
}

async function directory(path: string) {
  const stat = await inspect(path);
  if (!stat) return false;
  if (!stat.isDirectory()) throw new Error("Expected a real coworker directory, without symlinks.");
  return true;
}

async function entries(path: string, directories: boolean, limit: number) {
  const names: string[] = [];
  if (await directory(path)) {
    for await (const item of await NodeFSP.opendir(path)) {
      if (
        directories
          ? item.isDirectory() && key.test(item.name)
          : item.isFile() && noteName.test(item.name)
      ) {
        names.push(item.name);
        if (names.length > limit) throw new Error("Too many coworker entries to list.");
      }
    }
  }
  return names.sort();
}

async function read(path: string, limit = resourceLimit) {
  const stat = await inspect(path);
  if (!stat) return "";
  if (!stat.isFile()) throw new Error("Expected a regular coworker file, without symlinks.");
  await using file = await NodeFSP.open(
    path,
    NodeFSP.constants.O_RDONLY | NodeFSP.constants.O_NOFOLLOW | NodeFSP.constants.O_NONBLOCK,
  );
  const current = await file.stat();
  if (current.ino !== stat.ino || current.dev !== stat.dev)
    throw new Error("Coworker file changed. Retry.");
  if (current.size > limit) throw new Error(`Coworker file exceeds ${limit} bytes.`);
  const data = Buffer.alloc(current.size);
  let offset = 0;
  while (offset < data.length) {
    const { bytesRead } = await file.read(data, offset, data.length - offset);
    if (!bytesRead) throw new Error("Coworker file changed. Retry.");
    offset += bytesRead;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(data);
}

function metadata(text: string) {
  const heading = /^#{1,6}[ \t]+(.+)$/m.exec(text);
  const body = heading ? text.slice(heading.index + heading[0].length) : text;
  return {
    name: heading?.[1]?.trim().slice(0, 100),
    description: body.trim().split(/\r?\n/, 1)[0]?.slice(0, 240) ?? "",
  };
}

async function role(rootPath: string, id: string) {
  const home = NodePath.join(rootPath, id);
  if (key.test(id) && (await directory(rootPath)) && (await directory(home))) {
    const guidance = (await read(NodePath.join(home, "AGENTS.md"), 16384)).trim();
    if (guidance) return { home, guidance };
  }
  throw new Error(
    "Coworker unavailable. Restore its AGENTS.md, choose another coworker or clear the selection.",
  );
}

export async function listCoworkers() {
  const path = root();
  const result = [];
  for (const id of await entries(path, true, 128)) {
    const profile = await role(path, id).catch(() => undefined);
    if (!profile) continue;
    const { name, description } = metadata(profile.guidance);
    result.push({ id, name: name || id, description });
  }
  return result;
}

async function skillsDirectory(home: string) {
  const agents = NodePath.join(home, ".agents");
  if (!(await directory(agents))) return;
  const path = NodePath.join(agents, "skills");
  if (await directory(path)) return path;
}

async function skill(path: string, id: string) {
  const folder = NodePath.join(path, id);
  if (!key.test(id) || !(await directory(folder))) return "";
  return read(NodePath.join(folder, "SKILL.md"));
}

function skillDescription(text: string) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!header?.[1]) return "";
  const data: unknown = parse(header[1], { maxAliasCount: 0, prettyErrors: false });
  return data &&
    typeof data === "object" &&
    "description" in data &&
    typeof data.description === "string"
    ? data.description.trim().slice(0, 240)
    : "";
}

export async function loadCoworker(id: string) {
  const path = root();
  const { home, guidance } = await role(path, id);
  const shared = (await read(NodePath.join(path, "AGENTS.md"), 16384)).trim();
  const instructions = [shared, guidance].filter(Boolean).join("\n\n");
  const memory = await read(NodePath.join(home, "MEMORY.md"), 8192);
  const skills = [];
  const versions = [];
  const folder = await skillsDirectory(home);
  if (folder) {
    for (const skillId of await entries(folder, true, 64)) {
      const text = await skill(folder, skillId);
      if (!text.trim()) continue;
      skills.push({ id: skillId, description: skillDescription(text) });
      versions.push([skillId, digest(text)]);
    }
  }
  if (Buffer.byteLength(JSON.stringify(skills)) > 8192)
    throw new Error("Coworker skill index exceeds 8192 bytes.");
  return {
    instructions,
    memory,
    skills,
    revision: digest([path, id, instructions, memory, versions]),
  };
}

export async function readCoworkerResource(id: string, resource: string) {
  const { home } = await role(root(), id);
  const notes = NodePath.join(home, "notes");
  // Use the last filename as the cursor so additions cannot shift page boundaries.
  if (resource === "notes" || resource.startsWith("notes?after=")) {
    const after = resource.slice("notes?after=".length);
    if (after && !noteName.test(after)) throw new Error("Invalid notes cursor.");
    const names = (await entries(notes, false, Infinity)).filter((name) => name > after);
    const page = names.slice(0, 240);
    const lines = page.map((name) => "notes/" + name);
    if (names.length > page.length) lines.push("Next page: notes?after=" + page.at(-1));
    return lines.join("\n");
  }
  const [type, name, ...rest] = resource.split("/");
  if (name && !rest.length) {
    if (type === "notes" && noteName.test(name) && (await directory(notes))) {
      const text = await read(NodePath.join(notes, name));
      if (text) return text;
    }
    if (type === "skills") {
      const folder = await skillsDirectory(home);
      const text = folder && (await skill(folder, name));
      if (text) return text;
    }
  }
  throw new Error("Unknown coworker resource.");
}

export async function writeCoworkerNote(
  id: string,
  threadId: string,
  requestId: string,
  text: string,
) {
  if (
    !threadId.trim() ||
    !requestId.trim() ||
    !text.trim() ||
    Buffer.byteLength(text) > resourceLimit
  ) {
    throw new Error("Provide a thread, request ID and a nonempty note up to 32768 bytes.");
  }
  const { home } = await role(root(), id);
  const notes = NodePath.join(home, "notes");
  try {
    await NodeFSP.mkdir(notes, { mode: 0o700 });
  } catch (error) {
    if (!hasCode(error, "EEXIST")) throw error;
  }
  if (!(await directory(notes))) throw new Error("Missing coworker notes directory.");
  const name = digest([threadId, requestId]) + ".md";
  const destination = NodePath.join(notes, name);
  const temporary = NodePath.join(notes, "." + NodeCrypto.randomUUID());
  // Publish complete notes atomically without ever replacing a concurrent writer's file.
  await using file = await NodeFSP.open(temporary, "wx", 0o600);
  try {
    await file.writeFile(text);
    try {
      await NodeFSP.link(temporary, destination);
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
      if ((await read(destination)) !== text)
        throw new Error("Request ID already used for a different note.", { cause: error });
    }
  } finally {
    await NodeFSP.unlink(temporary);
  }
  return "notes/" + name;
}
