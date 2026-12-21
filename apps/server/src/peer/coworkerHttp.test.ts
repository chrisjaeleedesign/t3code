import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { remoteCoworkerId } from "@t3tools/contracts";
import { vi } from "vite-plus/test";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Coworkers from "../coworkers/service.ts";
import * as PeerLinks from "./PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "./PeerLinks.testkit.ts";
import * as CoworkerHttp from "./coworkerHttp.ts";

const box = descriptorOf("environment-box", "Box", { remoteCoworkers: true });
const laptop = descriptorOf("environment-laptop", "Laptop");
const remote = remoteCoworkerId(box.environmentId, "designer");

const setup = (mode: "read-only" | "auto") =>
  Effect.gen(function* () {
    const home = yield* servePeer(box, Layer.empty, CoworkerHttp.layer);
    const linking = yield* Layer.build(layerLinkingEnvironment(laptop));
    const links = Context.get(linking, PeerLinks.PeerLinks);
    const fs = Context.get(linking, FileSystem.FileSystem);
    const path = Context.get(linking, Path.Path);
    const folder = yield* fs.makeTempDirectoryScoped();
    vi.stubEnv("T3_COWORKERS_DIR", folder);
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
    yield* fs.makeDirectory(path.join(folder, "designer"));
    yield* fs.writeFileString(
      path.join(folder, "designer", "AGENTS.md"),
      "# Designer\n\nDesign things.",
    );
    yield* fs.writeFileString(path.join(folder, "designer", "MEMORY.md"), "Remember this");
    yield* linkTo(links, home, mode);
    const coworkers = yield* Coworkers.make.pipe(
      Effect.provide(linking),
      Effect.provide(FetchHttpClient.layer),
    );
    const [session] = yield* home.linkedSessions;
    if (!session) return yield* Effect.die("no linked session");
    expect(session).toMatchObject({ subject: "mcp-client", client: { label: "T3 Code · Laptop" } });
    const share = home.settings.updateSettings({
      setCoworkerSharing: { sessionId: session.sessionId, enabled: true },
    });
    return { home, coworkers, session, share };
  });

it.effect(
  "requires opt-in at home, keeps same-name coworkers distinct and respects live revocation",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { home, coworkers, session, share } = yield* setup("auto");
        expect(yield* coworkers.list(true)).toHaveLength(1);
        expect(yield* Effect.isFailure(coworkers.load(remote, true))).toBe(true);
        yield* share;
        expect(yield* coworkers.list(true)).toMatchObject([
          { id: "designer" },
          { id: remote, homeLabel: "Box" },
        ]);
        expect(yield* coworkers.list(false)).toHaveLength(1);
        expect(yield* Effect.isFailure(coworkers.load(remote, false))).toBe(true);
        expect((yield* coworkers.load(remote, true)).memory).toBe("Remember this");
        const save = coworkers.write(remote, "thread", "req", "Observation", true);
        const note = yield* save;
        expect(yield* save).toBe(note);
        expect(yield* coworkers.read(remote, "notes", true)).toBe(note);
        expect(yield* coworkers.read(remote, note, true)).toBe("Observation");
        expect(
          yield* Effect.isFailure(coworkers.write(remote, "thread", "req", "Changed", true)),
        ).toBe(true);
        yield* home.settings.updateSettings({
          setCoworkerSharing: { sessionId: session.sessionId, enabled: false },
        });
        expect(yield* Effect.isFailure(coworkers.read(remote, note, true))).toBe(true);
        yield* share;
        yield* home.auth.revokeSession(session.sessionId);
        expect(yield* Effect.isFailure(save)).toBe(true);
        expect(yield* coworkers.list(true)).toHaveLength(1);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect("a read-only peer can use a shared profile but cannot add observations", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { coworkers, share } = yield* setup("read-only");
      yield* share;
      expect((yield* coworkers.load(remote, true)).memory).toBe("Remember this");
      expect(
        yield* Effect.isFailure(coworkers.write(remote, "thread", "req", "Observation", true)),
      ).toBe(true);
      expect(yield* coworkers.read(remote, "notes", true)).toBe("");
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect(
  "an offline home leaves local choices available and cannot substitute a same-name local profile",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { home, coworkers, share } = yield* setup("auto");
        yield* share;
        yield* Ref.set(home.asleep, true);
        const listing = yield* coworkers.list(true).pipe(Effect.forkScoped);
        yield* Queue.take(home.unanswered);
        yield* TestClock.adjust("2 seconds");
        expect(yield* Fiber.join(listing)).toMatchObject([{ id: "designer" }]);
        const loading = yield* Effect.isFailure(coworkers.load(remote, true)).pipe(
          Effect.forkScoped,
        );
        yield* Queue.take(home.unanswered);
        yield* TestClock.adjust("10 seconds");
        expect(yield* Fiber.join(loading)).toBe(true);
      }),
    ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
