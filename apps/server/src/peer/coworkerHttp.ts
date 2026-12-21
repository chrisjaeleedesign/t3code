import * as ByteSize from "effect/ByteSize";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as Catalog from "../coworkers/catalog.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ServerSettings from "../serverSettings.ts";

export const route = "/api/peer/coworkers";
const localId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,63}$/));
const requestSchema = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({ action: Schema.Literal("load"), id: localId }),
  Schema.Struct({ action: Schema.Literal("read"), id: localId, resource: Schema.String }),
  Schema.Struct({
    action: Schema.Literal("write"),
    id: localId,
    threadId: Schema.String,
    requestId: Schema.String,
    text: Schema.String,
  }),
]);
export type Request = typeof requestSchema.Type;
export const entries = Schema.Array(
  Schema.Struct({
    id: localId,
    name: Schema.String,
    description: Schema.String,
  }),
);
export const profile = Schema.Struct({
  instructions: Schema.String,
  memory: Schema.String,
  revision: Schema.String,
  skills: Schema.mutable(Schema.Array(Schema.Struct({ id: localId, description: Schema.String }))),
});

const noStore = { "cache-control": "no-store" };
const refuse = (status: number) => HttpServerResponse.empty({ status, headers: noStore });

// Only the home machine's filesystem catalog is visible. Never forward a request to another peer.
function local(input: Request, sessionId: string) {
  switch (input.action) {
    case "list":
      return Catalog.listCoworkers();
    case "load":
      return Catalog.loadCoworker(input.id);
    case "read":
      return Catalog.readCoworkerResource(input.id, input.resource);
    case "write":
      return Catalog.writeCoworkerNote(
        input.id,
        JSON.stringify([sessionId, input.threadId]),
        input.requestId,
        input.text,
      );
  }
}

export const layer = HttpRouter.add(
  "POST",
  route,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (request.headers.origin !== undefined) return refuse(403);
    const auth = yield* EnvironmentAuth.EnvironmentAuth;
    const client = yield* auth.authenticateMcpClient(request).pipe(Effect.option);
    if (client._tag === "None") return refuse(401);
    const { peerLink, sessionId, access, linkExpiresAt } = client.value;
    const settings = yield* ServerSettings.ServerSettingsService;
    if (!peerLink || settings.managedPolicy?.limits?.linkedEnvironments === false)
      return refuse(403);
    const current = yield* settings.getSettings.pipe(Effect.option);
    if (current._tag === "None" || !current.value.coworkerSharing.includes(sessionId))
      return refuse(403);
    const body = yield* request.json.pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(256 * 1024)),
      Effect.flatMap(Schema.decodeUnknownEffect(requestSchema)),
      Effect.option,
    );
    if (body._tag === "None") return refuse(400);
    const input = body.value;
    if (
      input.action === "write" &&
      (settings.managedPolicy?.limits?.maxRuntimeMode === "approval-required" ||
        (access !== "auto" && access !== "auto-accept-edits" && access !== "full-access"))
    )
      return refuse(403);
    const result = yield* Effect.tryPromise({
      try: async () => local(input, sessionId),
      catch: () => "unavailable",
    }).pipe(Effect.option);
    if (result._tag === "None") return refuse(422);
    const response = HttpServerResponse.jsonUnsafe(result.value, { headers: noStore });
    return linkExpiresAt === undefined
      ? response
      : HttpServerResponse.setHeader(
          response,
          McpInvocationContext.LINK_EXPIRES_AT_HEADER,
          DateTime.formatIso(linkExpiresAt),
        );
  }),
);
