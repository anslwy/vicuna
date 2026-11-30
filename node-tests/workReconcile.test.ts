import assert from "node:assert/strict";
import test from "node:test";
import { workTurnReconcileAction } from "../src/lib/workReconcile.ts";

test("turn still starting (no backend turnId yet): always keep", () => {
  assert.equal(
    workTurnReconcileAction({ currentTurnId: undefined, liveTurnId: undefined, previouslyMissing: true }),
    "keep"
  );
  assert.equal(
    workTurnReconcileAction({ currentTurnId: undefined, liveTurnId: "t1", previouslyMissing: false, resyncIfLive: true }),
    "keep"
  );
});

test("same turn is still live on the server: keep normally, resync on wake/gap", () => {
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: "t1", previouslyMissing: false }),
    "keep"
  );
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: "t1", previouslyMissing: true }),
    "keep"
  );
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: "t1", previouslyMissing: false, resyncIfLive: true }),
    "resync"
  );
});

test("turn disappeared from work_agent_live: grace on first miss, settle on second", () => {
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: undefined, previouslyMissing: false }),
    "grace"
  );
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: undefined, previouslyMissing: true }),
    "settle"
  );
});

test("a newer turn already owns the session on the server: settle immediately", () => {
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: "t2", previouslyMissing: false }),
    "settle"
  );
  assert.equal(
    workTurnReconcileAction({ currentTurnId: "t1", liveTurnId: "t2", previouslyMissing: false, resyncIfLive: true }),
    "settle"
  );
});
