import {
  linkOriginIsFenced,
  type OrchestrationV2LinkOrigin,
  type EnvironmentId,
  parseCoworkerId,
  remoteCoworkerId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as Peer from "../peer/coworkerHttp.ts";
import * as Catalog from "./catalog.ts";

/** Work started over a limited link cannot borrow this machine's outgoing links. */
export function canUsePeers(origin: OrchestrationV2LinkOrigin | undefined) {
  return origin === undefined || !linkOriginIsFenced(origin);
}

class Unavailable extends Schema.TaggedError<Unavailable>()("CoworkerAccessError", {
  message: Schema.String,
}) {}
const unavailable = () =>
  new Unavailable({
    message: "Coworker unavailable. Check the home machine and its sharing settings.",
  });
const local = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      error instanceof Error ? new Unavailable({ message: error.message }) : unavailable(),
  });

export const make = Effect.gen(function* () {
  // Local-only runtimes (including replay) have no peer transport.
  const links = Option.getOrUndefined(yield* Effect.serviceOption(PeerLinks.PeerLinks));
  const client = Option.getOrUndefined(yield* Effect.serviceOption(HttpClient.HttpClient));

  const request = Effect.fn("Coworkers.request")(function* <A>(
    home: EnvironmentId,
    input: Peer.Request,
    schema: Schema.Decoder<A>,
  ) {
    if (!links || !client || links.disabled !== undefined) return yield* unavailable();
    const resolved = yield* links.resolve(home);
    if (resolved.capabilities.remoteCoworkers !== true) return yield* unavailable();
    const response = yield* HttpClient.withScope(client).execute(
      HttpClientRequest.post(resolved.url + Peer.route).pipe(
        HttpClientRequest.setHeaders({ authorization: `Bearer ${resolved.token}` }),
        HttpClientRequest.bodyJsonUnsafe(input),
      ),
    );
    if (response.status !== 200) return yield* unavailable();
    const renewed = Option.flatMap(
      Option.fromNullishOr(response.headers[McpInvocationContext.LINK_EXPIRES_AT_HEADER]),
      DateTime.make,
    );
    if (Option.isSome(renewed)) yield* links.recordExpiry(home, renewed.value);
    const result = yield* response.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)));
    yield* links.recordOutcome(home, { error: null });
    return result;
  });
  function call<A>(home: EnvironmentId, input: Peer.Request, schema: Schema.Decoder<A>) {
    return request(home, input, schema).pipe(
      // Notes and credentials must stay on the verified peer.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.scoped,
      Effect.timeout(input.action === "list" ? "2 seconds" : "10 seconds"),
      Effect.mapError(unavailable),
    );
  }

  const list = Effect.fn("Coworkers.list")(function* (allowRemote: boolean) {
    const here = yield* local(Catalog.listCoworkers);
    if (!allowRemote || !links || links.disabled !== undefined) return here;
    const names = yield* links.names.pipe(Effect.orElseSucceed(() => []));
    const peers = yield* Effect.forEach(
      names,
      ({ environmentId, label }) =>
        call(environmentId, { action: "list" }, Peer.entries).pipe(
          Effect.map((items) =>
            items.map((item) => ({
              ...item,
              id: remoteCoworkerId(environmentId, item.id),
              homeLabel: label,
            })),
          ),
          Effect.orElseSucceed(() => []),
        ),
      { concurrency: 4 },
    );
    return [...here, ...peers.flat()];
  });

  function resolve<A>(
    value: string,
    allowRemote: boolean,
    here: (id: string) => Promise<A>,
    remote: (id: string) => Peer.Request,
    schema: Schema.Decoder<A>,
  ) {
    const ref = parseCoworkerId(value);
    if (!ref || (ref.home !== null && !allowRemote)) return Effect.fail(unavailable());
    return ref.home === null ? local(() => here(ref.id)) : call(ref.home, remote(ref.id), schema);
  }
  return {
    list,
    load: (value: string, allowRemote: boolean) =>
      resolve(
        value,
        allowRemote,
        Catalog.loadCoworker,
        (id) => ({ action: "load", id }),
        Peer.profile,
      ),
    read: (value: string, resource: string, allowRemote: boolean) =>
      resolve(
        value,
        allowRemote,
        (id) => Catalog.readCoworkerResource(id, resource),
        (id) => ({ action: "read", id, resource }),
        Schema.String,
      ),
    write: (
      value: string,
      threadId: string,
      requestId: string,
      text: string,
      allowRemote: boolean,
    ) =>
      resolve(
        value,
        allowRemote,
        (id) => Catalog.writeCoworkerNote(id, threadId, requestId, text),
        (id) => ({ action: "write", id, threadId, requestId, text }),
        Schema.String,
      ),
  };
});
