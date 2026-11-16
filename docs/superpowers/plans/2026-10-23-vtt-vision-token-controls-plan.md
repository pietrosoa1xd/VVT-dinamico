# VTT Vision, Token Controls and Ejection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-room Fog/Neblina and per-player lantern vision, richer authoritative token properties, ACM v2 persistence, and reliable player ejection without replacing the existing Electron/Express/Socket.IO/Canvas architecture.

**Architecture:** Keep room state authoritative and in memory in `server.js`; use small pure helpers for the revealed-cell mask and token footprints; send those fields through the existing `sala:estado` snapshots. Draw individual vision as a visual Canvas mask, extend the existing ACM parser/exporter compatibly, and acknowledge the ejection event before closing the removed socket.

**Tech Stack:** Existing Node.js, Express, Socket.IO, Electron, `node:test`, JavaScript, Canvas, and `fflate`; no new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-10-23-vtt-vision-token-controls-design.md`

## Global Constraints

- Preserve the current Electron, Express, Socket.IO, Canvas, and in-memory room architecture.
- Do not add dependencies or frameworks.
- Server remains authoritative for permissions, token state, collision, and ejection.
- Fog/Neblina are visual masks; browsers continue to receive the full map image.
- New rooms and ACM v1 imports start with Fog/Neblina disabled and no cells revealed.
- Only the Mestre controls Fog, Neblina, collision participation, token lock, and lantern assignment.
- Collision uses square footprints with side `size` grid cells; overlapping moves are rejected atomically in free and snap modes.
- ACM v2 writes all new map/token fields and the parser continues accepting v1.
- Preserve mobile layout and existing token defaults, permissions, and behavior.

## Review Focus

- A non-Mestre attempts to change Fog, Neblina, lock, collision, or lantern state — integration tests verify denial and unchanged state.
- An out-of-range or malformed revealed-cell mask is imported — ACM tests verify rejection before room replacement.
- Collision is enabled or token size/movement mode changes into an overlap — integration tests verify the whole update is rejected without moving tokens or changing the mode.
- A player has no lantern or another player's lantern exists — pure visibility tests and a late-join snapshot verify only owned light sources affect that player's view while Mestre sees the full map.
- An expelled client does not acknowledge the event or reuses the old session — tests verify bounded disconnect, immediate authority revocation, and reconnect rejection.

---

### Task 1: Pure vision mask and collision rules

**Files:**
- Create: `lib/vision.js`
- Create: `lib/token-collision.js`
- Test: `tests/vision.test.js`
- Test: `tests/token-collision.test.js`

**Interfaces:**
- `lib/vision.js` exports `createFogMask() -> string`, `paintFogCell(mask, x, y, revealed) -> string`, `isFogCellRevealed(mask, x, y) -> boolean`, and `isCellVisible({ fogEnabled, mistEnabled, fogMask, role, memberId, lights }, x, y) -> boolean` for CommonJS and browser use. The mask represents exactly 201 × 201 cells as a validated Base64 bitset; each light has `{ ownerId, x, y, radius }`, with radius in cells and token coordinates measured from the lower-left cell corner.
- `lib/token-collision.js` exports `tokensOverlap(first, second) -> boolean`. Token positions are center-cell coordinates; axis-aligned footprints have side `size` cells, and touching edges are allowed. Only pairs where both tokens have `collision: true` participate.

- [x] **Step 1: Write failing behavior tests**
  - `tests/vision.test.js`: empty mask reveals no cells; painting one cell returns a mask with only that cell changed; hiding it clears it; coordinates outside 0–200 and malformed mask strings are rejected; Fog and personal lantern visibility are intersected; another member's lantern does not reveal cells; Mestre sees all cells.
  - `tests/token-collision.test.js`: equal-size tokens one cell apart touch without overlapping; closer centers overlap; different sizes use the sum of half-sizes on each axis.
- [x] **Step 2: Run the focused tests and verify they fail**

Run: `node --test tests/vision.test.js tests/token-collision.test.js`

Expected: FAIL because the helper modules do not yet exist.
- [x] **Step 3: Implement the pure helpers**
  - Use 201 × 201 cells, 5,051-byte bit-packed/Base64 mask storage, bounded integer cell coordinates, and rectangle-overlap math. In `isCellVisible`, test cell/light centers with Euclidean distance <= light radius; disabled modes impose no restriction; Mestre bypasses both masks; player lights must belong to `memberId`.
- [x] **Step 4: Run the focused tests and verify they pass**

Run: `node --test tests/vision.test.js tests/token-collision.test.js`

Expected: all helper behavior tests pass.

### Task 2: Server-authoritative vision and token properties

**Files:**
- Modify: `server.js`
- Modify: `lib/validation.js`
- Modify: `tests/tokens.test.js`
- Test: `tests/vision-socket.test.js`

**Interfaces:**
- Add `visao:configurar` with optional boolean `fogEnabled` and `mistEnabled`, and `visao:fog:pintar` with integer `x`, integer `y`, and boolean `revealed`; both require Mestre authorization and are rate-limited.
- Snapshots expose `fog: { enabled, revealedMask }`, `mistEnabled`, and each token's complete public state. Initial and reconnect snapshots contain current visibility state.
- Token updates accept `renderMode` (`circle`/`body`), finite `rotation` (0–360 degrees), `flipX`, `opacity` (0–1), `showName`, `borderColor`, `borderWidth` (0–6 screen pixels), and Mestre-only `locked`, `collision`, and `lantern` booleans.
- New tokens default to circle mode, rotation 0, not flipped, opacity 1, visible name, a `#141017` border 1.5 screen pixels wide, and all Mestre-only flags false. Visual properties remain owner/Mestre-editable; lock, collision, and lantern remain Mestre-only.

- [x] **Step 1: Write failing Socket.IO regression tests**
  - Fog configuration/painting is denied to players and synchronized to current and late-joining players.
  - Mestre can assign a lantern; the token position and lantern state reach players on movement and on late join; one player's lantern state is distinct from another player's light ownership.
  - A player cannot set `locked`, `collision`, or `lantern` even when editing their own token; visual properties remain editable by the owner and Mestre.
  - Players cannot move a locked token; Mestre can.
  - Overlapping movement is rejected without changing the old coordinates in free and snap modes. Activating collision, resizing into overlap, and switching movement mode into overlap are also rejected atomically.
  - Invalid rotation, opacity, border, enum, and boolean values are rejected with no partial update.
- [x] **Step 2: Run the focused tests and verify the new cases fail**

Run: `node --test tests/vision-socket.test.js tests/tokens.test.js`

Expected: new behavior assertions fail; existing token tests remain green.
- [x] **Step 3: Implement room state, validation, authorization, collision, and snapshots**
  - Initialize visibility modes disabled with an empty mask. Validate every field before mutation. Master-only token fields fail atomically for players. Check candidate positions and room-wide snap changes against all participating collision footprints before committing.
- [x] **Step 4: Run the focused tests and verify they pass**

Run: `node --test tests/vision-socket.test.js tests/tokens.test.js`

Expected: all new and existing server/token behavior passes.

### Task 3: ACM v2 with backward compatibility

**Files:**
- Modify: `lib/acm.js`
- Modify: `server.js`
- Modify: `tests/acm.test.js`

**Interfaces:**
- ACM v2 adds `mesa.vision: { fogEnabled, mistEnabled, revealedMask }` and all token appearance/admin fields. `createAcm()` writes v2; `parseAcm()` accepts v1 and v2, defaulting missing v1 fields to disabled/empty/default token values.
- `exportAcm()` and `importAcm()` include visibility and token properties. Import validates the full archive and collision invariants before any room field changes.

- [x] **Step 1: Write failing ACM regression tests**
  - Round-trip background, Fog bitmap/modes, all token properties, and images through export/import.
  - Load a v1 fixture and verify new fields receive defaults.
  - Reject malformed mask length/encoding, invalid token property values, and overlapping collision-enabled tokens without changing current room state.
  - Confirm passwords, sessions, owner IDs, voice state, and tunnel data remain absent.
- [x] **Step 2: Run the ACM tests and verify new cases fail**

Run: `node --test tests/acm.test.js`

Expected: new v2 round-trip and validation assertions fail; existing v1 compatibility fixtures still pass.
- [x] **Step 3: Implement v2 serialization, parsing, and atomic import**
  - Keep existing ZIP limits, asset allowlist, CRC/image validation, and security exclusions. Accept v1/v2 schemas explicitly; reject unknown fields and invalid mask data before updating the room.
- [x] **Step 4: Run ACM tests and verify they pass**

Run: `node --test tests/acm.test.js`

Expected: v1/v2 tests pass and invalid imports preserve the current room.

### Task 4: Canvas vision and token controls

**Files:**
- Modify: `public/index.html`
- Modify: `public/style.css`
- Modify: `public/renderer.js`
- Modify: `server.js` (serve `lib/vision.js` to the browser if required by the shared helper)

**Interfaces:**
- Add Mestre controls for Fog enabled, Neblina enabled, and reveal/hide brush mode; selecting a paint mode consumes map pointer/touch input rather than panning or dragging tokens.
- Add a compact token-properties disclosure for shape, rotation, horizontal flip, opacity, name visibility, border color/width, lock, collision, and lantern. Master-only controls are hidden or disabled for players.
- Canvas receives visibility/token state only from `sala:estado`; camera state remains local.

- [x] **Step 1: Implement UI and Canvas behavior from the tested state contract**
  - Keep circular rendering as the default. Body mode draws the entire image with aspect ratio preserved and clipped to the token's size footprint. Apply rotation around token center, horizontal flip, opacity, configurable border, and optional name.
  - Hit testing follows the rendered shape: circle radius for circle tokens; inverse-rotated square footprint for body tokens.
  - Build the vision overlay at the current DPR/camera transform. For each player, mask unrevealed Fog cells and everything outside that member's own three-cell lantern circles. Mestre is never masked. Reuse the room snapshot and existing animation-frame draw queue.
  - While Fog paint is selected, paint cells through Socket.IO; do not start token drag or camera pan. Space+drag/middle-button remains camera pan. Fog controls do not appear for players.
- [x] **Step 2: Run syntax checks and the complete server suite**

Run separately: `node --check public/renderer.js`, `node --check server.js`, and `pnpm test`.

Expected: renderer/server parse, and all existing plus new automated tests pass.
- [ ] **Step 3: Manually inspect desktop and narrow/mobile viewports**
  - Run the existing Electron app as Mestre and join from a browser player; verify Fog painting, personal lantern visibility, body/circle shape, rotation/flip/opacity/name/border, locked controls, collision rejection, and live state updates.
  - Check browser viewport widths 390 px and 760 px; verify toolbar controls wrap and Canvas remains usable. Mark any physical-device-only gesture as manual/unavailable rather than inferred from unit tests.

  Partial validation: a browser viewport at 390 × 844 px joined a room, created a token, saved rotation/opacity/name visibility, hid Mestre-only controls, and visually verified the personal lantern and Fog/Neblina intersection. The Electron Mestre UI, 760 px viewport, actual touch gestures, body-image rendering, and mouse pan/zoom were not manually exercised in this session.

### Task 5: Reliable expulsion and stale-session rejection

**Files:**
- Modify: `server.js`
- Modify: `public/renderer.js`
- Test: `tests/expulsion.test.js`

**Interfaces:**
- Server removes the target session/member/voice/tokens and broadcasts the new room state before sending `sala:removido` with an acknowledgment callback. A short bounded timeout disconnects clients that cannot acknowledge.
- Renderer clears room state, token selection, and stored session token before acknowledging. The removed session token remains invalid for a new Socket.IO handshake.

- [x] **Step 1: Write failing ejection/reconnect tests**
  - The target receives `sala:removido`, its member/token disappears from other snapshots, and its old session is absent before disconnect.
  - An action from the kicked socket and a new connection with the old session token are rejected.
  - A client that never acknowledges is disconnected after the bounded timeout while its session remains invalidated.
- [x] **Step 2: Run the ejection test and verify it fails**

Run: `node --test tests/expulsion.test.js`

Expected: FAIL because the current server disconnects immediately without an acknowledgment contract.
- [x] **Step 3: Implement invalidate-first, acknowledged ejection**
  - Keep revocation and member removal synchronous; wait only to close the already-unauthorized transport, with a timeout fallback. Renderer clears authenticated client state as it handles the event.
- [x] **Step 4: Run ejection and authentication tests**

Run: `node --test tests/expulsion.test.js tests/auth.test.js tests/reconnect.test.js`

Expected: expelled sessions cannot act or reconnect, and normal reconnect tests still pass.

### Task 6: Documentation and final verification

**Files:**
- Modify: `docs/PROJECT_SPEC.md`
- Modify: `docs/ARCHITECTURE.md`
- Modify: `docs/SECURITY.md`
- Modify: `docs/TESTING.md`
- Modify: `docs/CHANGELOG_AI.md`

- [x] **Step 1: Update documentation from the implemented behavior**
  - Describe visual-only Fog/Neblina and the full-map delivery limit; token permissions/collision; ACM v1/v2 support; and acknowledged ejection. Document automated and manual checks separately.
- [x] **Step 2: Run full verification**

Run: `pnpm test`

Expected: all existing 40 tests and all new regressions pass (62 total after current additions).

Run separately: `node --check server.js`, `node --check lib/acm.js`, `node --check lib/vision.js`, `node --check lib/token-collision.js`, and `node --check public/renderer.js`.

Expected: all changed JavaScript files pass syntax checks.
- [ ] **Step 3: Review final diff and report evidence**
  - Report exact test count/output, manual viewport/client checks actually performed, unverified physical-device behavior, files changed, and remaining limitations. Do not claim browser rendering or mobile gestures passed based only on server tests.
