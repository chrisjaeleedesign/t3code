import { EnvironmentId } from "./baseSchemas.ts";

const folder = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function parseCoworkerId(value: string) {
  if (folder.test(value)) return { home: null, id: value };
  const [prefix, home, id, ...rest] = value.split("/");
  if (prefix !== "remote" || !home || !id || rest.length || !folder.test(id) || /\s/u.test(home))
    return null;
  return { home: EnvironmentId.make(home), id };
}

export function remoteCoworkerId(home: EnvironmentId, id: string) {
  return `remote/${home}/${id}`;
}

/** Bare folder IDs are relative to the execution server. Preserve their home when moving. */
export function rebaseCoworkerId(value: string, from: EnvironmentId, to: EnvironmentId) {
  const parsed = parseCoworkerId(value);
  if (!parsed) return value;
  const home = parsed.home ?? from;
  return home === to ? parsed.id : remoteCoworkerId(home, parsed.id);
}
