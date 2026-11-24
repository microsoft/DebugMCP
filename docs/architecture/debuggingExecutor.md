# DebuggingExecutor

## Purpose

Host abstraction for executing debugging commands and retrieving debug state.
The VS Code implementation wraps the editor Debug API, while the standalone CLI
implementation hosts a debug adapter directly over DAP stdio.

## Motivation

VS Code's debug API is powerful but requires careful handling. `DebuggingExecutor` encapsulates this complexity, providing a clean interface for the handler layer while dealing with DAP custom requests, breakpoint management, and state retrieval.

## Responsibility

- Execute VS Code debug commands (step, continue, restart, etc.)
- Start and stop debug sessions
- Manage breakpoints (add, remove, list, clear)
- Retrieve current debug state (file, line, frame info)
- Execute DAP custom requests for variables and expression evaluation
- Determine if a debug session is ready for operations

## Architecture Position

```
┌───────────────────┐
│ DebuggingHandler  │
└───────────────────┘
        │
        ▼ Uses
┌───────────────────┐
│ DebuggingExecutor │  ◄── You are here
└───────────────────┘
        │
        ▼ Calls
┌───────────────────┐
│ VS Code Debug API │
│ or CLI DAP Client │
└───────────────────┘
```

### Standalone CLI host

`src/cli/cliDebuggingExecutor.ts` implements the same executor interface without
VS Code. It starts an explicitly registered adapter, performs the DAP
initialize/launch/configuration sequence, handles adapter events and
`runInTerminal`, and owns session, thread, frame, and breakpoint state.
Step operations wait for a fresh stopped or terminated event. Continue allows a
short stop-event grace period so immediately reached breakpoints are reported,
while still returning promptly for long-running programs.
Closing an MCP session disposes its standalone executor, adapter process, and
any debuggee processes started through reverse `runInTerminal` requests.
Adapter initialization is session-scoped and is cleared on termination, shutdown,
and failed startup. Breakpoints remain executor-scoped: edits between sessions
are stored locally and synchronized after the next adapter initializes, while
edits during an initialized session are synchronized immediately.
`src/cli/adapterConfig.ts` loads project and user registrations. No adapter is
registered, discovered, selected, installed, or upgraded implicitly.

## Key Concepts

### Startup Failure Diagnostics

`src/utils/debugStartup.ts` observes task lifecycle events before dispatching a
launch. It correlates newly started executions with the selected configuration's
`preLaunchTask` and labeled `dependsOn` tasks in the same workspace. Nonzero exit
codes produce an error naming the task and configuration, even if VS Code is
still waiting for the user to dismiss a task-failure dialog. Reporting the failure
does not dismiss that dialog or cancel VS Code's pending launch request.

Thrown configuration/adapter errors are preserved. When VS Code declines startup
without details, the response directs the caller to launch/task configuration
and diagnostic output instead of assuming a missing language extension. Task
events expose an exit code, not terminal text; the response makes that limitation
explicit rather than inventing the underlying command error.
Task-identifier objects and dynamically supplied task configuration are not
resolved by this observer; startup still proceeds through VS Code normally.

### VS Code Debug Commands

Stepping and control operations use VS Code's command system:
- `workbench.action.debug.stepOver`
- `workbench.action.debug.stepInto`
- `workbench.action.debug.stepOut`
- `workbench.action.debug.continue`
- `workbench.action.debug.pause`
- `workbench.action.debug.restart`

### DAP Custom Requests

For data retrieval, the executor uses DAP's custom request mechanism:

| Request | Purpose |
|---------|---------|
| `stackTrace` | Get call stack and frame names |
| `scopes` | Get variable scopes for a frame |
| `variables` | Get variables within a scope |
| `evaluate` | Evaluate expressions in the adapter-appropriate context |
| `readMemory` | Read raw target memory for GDB `x/...` commands |

All custom requests go through `dapRequest()`, which caps each call so an
unresponsive adapter rejects with an error instead of hanging the caller.

For Cortex-Debug sessions, common GDB inspection commands are adapted to DAP
operations that return structured results instead of relying on Debug Console
text that Cortex-Debug does not include in its `evaluate` response:

- `p` / `print` use watch-context expression evaluation.
- `x/...` resolves the address and uses `readMemory`.
- Struct and array `variablesReference` values are expanded only for variables
  explicitly requested by the caller.

### Session Readiness

A session is considered "ready" when:
1. `vscode.debug.activeDebugSession` exists
2. An active stack frame is available (frame and thread IDs), even without source

This handles cases where the debugger is still initializing (common with Python).
This startup readiness check is intentionally stronger than paused status: a
frameless stop can be reported by status without claiming frame inspection is
ready. Observed running state rejects stale UI frames. Attach sessions can also
be ready while the target remains running.
`waitForDebugSessionReady()` accepts cancellation so a failed startup does not
leave its readiness timeout and event subscriptions behind.

### Opt-in output capture

Both hosts feed DAP `output` events into `src/utils/debugOutputBuffer.ts`.
The VS Code extension requires the machine-scoped user setting
`debugmcp.captureDebugOutput`; the standalone CLI requires `serve --capture-output`.
Both default to off. This is independent of execution-state tracking and never
scrapes the Debug Console or requests variable values.

`get_debug_status` exposes the active debug session ID. `get_debug_output` requires
that ID and an explicit prefix or category filter; when both are supplied they
are ANDed. Use the returned cursor with unchanged filters for incremental reads.
Cursors are tied to a particular session incarnation and cannot cross sessions.
Reads return at most 100 events and flag evicted history with `truncated`.

Capture retains at most eight sessions, 1,000 events and 256 KiB of text per
session. Individual events over 8 KiB are omitted with an explicit marker rather
than partially retained. Bounded history survives termination until eviction or
host disposal; changing the VS Code capture setting clears all history.
Only console/stdout/stderr/important text is captured, not telemetry or arbitrary
DAP event fields. Credential-shaped output and sensitive assignments are redacted
before retention using the shared redaction helpers. Redaction is heuristic and
event-local, not a guarantee against disclosure; enable capture only for trusted
debug sessions. No output is persisted or logged.

### State Retrieval

`getCurrentDebugState()` queries multiple VS Code APIs:
- `vscode.debug.activeDebugSession` - Session existence
- The injected `DebugSessionTracker` - Observed DAP execution state
- `vscode.debug.activeStackItem` - Frame/thread context
- DAP `stackTrace` request - Frame name, call stack, and source location
- Source document lookup - Optional line contents and lookahead

Frame ID, name, and source location describe the selected evaluation frame, not
necessarily the physical stop at the top of the stack. The call stack retains
adapter order. If the selected frame is absent from the bounded stack response,
its name and source remain unavailable rather than borrowing top-frame metadata.

A stopped event is observed before VS Code has requested the call stack and
selected a frame for it. A state read in that gap waits, bounded, for the frame
selection of the latest stop (`DebugSessionTracker.waitForFrameSelection()`), so
the first state after a stop, step, or continue carries the frame, call stack,
and location rather than an empty or previous-stop context. A stop that never
gets a frame is waited for once and then reported as a frameless pause.
A read that began before a stop and finished after it (a step completed while
the stack request was in flight) holds no frame for that stop; it is repeated,
bounded, instead of being returned as the new stop's state.

Frame/thread context is populated before source lookup. A missing or unreadable
source does not discard that context or mean that execution is running. Paused
status is also independent of frames: an observed stop with an empty stack still
reports paused, while an observed continue overrides stale UI frame information.
Unobserved sessions retain the frame-based fallback; a selected thread alone does
not establish a pause.

`src/utils/debugSessionTracker.ts` is a read-only observer of standard DAP
`stopped`, `continued`, `exited`, and `terminated` events and correlated successful
resume responses. Adapters need not emit `continued` for client-requested
execution. The tracker records outbound resume requests and clears paused state
only on their successful matching responses, respecting thread-specific resumes.
Responses are matched by `request_seq`; an empty or differently cased `command`
does not rule one out, because some adapters (Business Central's AL adapter)
answer `next` and `continue` with `"command": null`.
Failed or unrelated responses do not resume execution. Stops newer than the
request remain observable even if they arrive before its response. Pending
request correlation is bounded and is discarded with the session.
It tracks sessions and
thread-specific versus all-thread transitions separately. A selected thread uses
its observed state; without a selected thread, any known stop establishes paused
status. Activation creates one tracker and owns its disposal; test-created
executors can omit it. Session termination and adapter shutdown clear tracked
execution state without retaining terminated session objects.

Snapshots also carry an internal stopped-event sequence. Unlike the revision used
to reject stale asynchronous reads, it advances only on a stop, so an unchanged
source location or an empty stack cannot hide a completed step. Selected-thread
markers are unaffected by other threads' partial transitions; all-thread and
unscoped stops remain observable without a selected frame. The CLI supplies the
same marker from its stopped events. These markers are not added to tool output.

After asynchronous stack/source lookups, execution transitions, a changed or
cleared frame, or an ended session invalidate the old frame snapshot. The latest
observed stopped/running state is retained even when frame information is
discarded. The CLI likewise reports its DAP-backed execution state independently
of its stack and rejects frame data spanning execution transitions.

## Key Code Locations

- Class definition: `src/debuggingExecutor.ts`
- Interface: `IDebuggingExecutor`
- State retrieval: `getCurrentDebugState()`
- DAP requests: `getVariables()`, `evaluateExpression()`
- Bounded DAP calls: `dapRequest()`
- Session readiness: `hasActiveSession()`

## Breakpoint Management

Breakpoints use VS Code's `SourceBreakpoint` class:
- Line numbers are 0-indexed internally, 1-indexed in API
- Breakpoints are identified by URI and line position
- The executor provides read-only access to all breakpoints via `getBreakpoints()`

## Special Cases

### .NET Debugging

For `coreclr` debug type, the executor uses a different approach:
- Opens the test file directly
- Executes `testing.debugCurrentFile` command

This handles .NET's test debugging workflow which differs from other languages.

## Variable inspection

When a parent advertises indexed children, retrieve both indexed and named groups, including adapters that omit the named count. This preserves custom properties on containers. Parents without indexed children retain the unfiltered variables request.
