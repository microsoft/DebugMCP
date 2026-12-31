// Copyright (c) Microsoft Corporation.

import * as vscode from 'vscode';
import { DebugState, StackFrame } from './debugState';
import { DebugBreakpoint, DebugConfiguration, DebugSessionInfo } from './debugTypes';
import { logger } from './utils/logger';
import { withTimeout } from './utils/withTimeout';
import { getDebugStartupContext, startDebuggingWithDiagnostics } from './utils/debugStartup';
import { DebugSessionTracker } from './utils/debugSessionTracker';
import { DebugOutputBuffer, IDebugOutputQuery } from './utils/debugOutputBuffer';
import { IThreadStackQuery, ThreadInspection } from './utils/threadInspection';

/**
 * Outcome of dispatching `testing.debugAtCursor`.
 *
 * `started` indicates the command was dispatched successfully.
 * `runComplete` resolves when the underlying test run *finishes* (pass, fail,
 * or aborted). For .NET this includes the `dotnet test` parent/testhost
 * teardown. The handler races this against waitForDebugSessionReady so a test
 * that runs to completion without hitting a breakpoint is reported as
 * 'terminated' immediately instead of waiting for the configured timeout.
 */
export interface TestDebugDispatch {
    started: boolean;
    runComplete: Promise<void>;
}

/**
 * Interface for debugging execution operations
 */
export interface VariableChildrenOptions {
    indexedVariables?: number;
    assertCurrent?: () => void;
}

export interface IDebuggingExecutor {
    startDebugging(workingDirectory: string, config: string | DebugConfiguration): Promise<boolean>;
    debugTestAtCursor(fileFullPath: string, testName: string): Promise<TestDebugDispatch>;
    stopDebugging(session?: DebugSessionInfo): Promise<void>;
    stepOver(): Promise<void>;
    stepInto(): Promise<void>;
    stepOut(): Promise<void>;
    continue(): Promise<void>;
    pause(): Promise<void>;
    restart(): Promise<void>;
    addBreakpoint(fileFullPath: string, line: number, condition?: string, logMessage?: string): Promise<void>;
    removeBreakpoint(fileFullPath: string, line: number): Promise<void>;
    getCurrentDebugState(numNextLines: number): Promise<DebugState>;
    listThreads(): ReturnType<ThreadInspection['listThreads']>;
    getThreadStack(query: IThreadStackQuery): ReturnType<ThreadInspection['getThreadStack']>;
    resolveInspectionFrame(frameId: string): ReturnType<ThreadInspection['resolveFrame']>;
    getVariables(frameId: number, scope?: 'local' | 'global' | 'all', assertCurrent?: () => void): Promise<any>;
    getVariableChildren(variablesReference: number, options?: VariableChildrenOptions): Promise<any[]>;
    evaluateExpression(expression: string, frameId: number): Promise<any>;
    getBreakpoints(): readonly DebugBreakpoint[];
    clearAllBreakpoints(): Promise<void> | void;
    hasActiveSession(): Promise<boolean>;
    getActiveSession(): DebugSessionInfo | undefined;
    getActiveFrameId?(): number | undefined;
    getDebugOutput?(query: IDebugOutputQuery): ReturnType<DebugOutputBuffer['read']>;
    waitForDebugSessionReady(timeoutMs: number, signal?: AbortSignal): Promise<'stopped' | 'terminated' | 'timeout' | 'no-session' | 'attached'>;
    dispose?(): Promise<void> | void;
}

/**
 * Responsible for executing VS Code debugging commands and managing debug sessions
 */
export class DebuggingExecutor implements IDebuggingExecutor {

    // Cap each DAP request so an unresponsive adapter can't hang the caller.
    // Kept small relative to the router/tool backstops so it fails fast.
    private static readonly DAP_REQUEST_TIMEOUT_MS = 30_000;
    private readonly threadInspection = new ThreadInspection();

    constructor(private readonly sessionTracker?: DebugSessionTracker) {}

    public getDebugOutput(query: IDebugOutputQuery): ReturnType<DebugOutputBuffer['read']> {
        if (!this.sessionTracker) {
            throw new Error('Debug output capture is not configured for this executor.');
        }
        return this.sessionTracker.output.read(query);
    }

    /**
     * Issue a DAP request with an upper time bound, rejecting if the adapter
     * doesn't respond in time.
     */
    private async dapRequest(
        session: vscode.DebugSession,
        command: string,
        args: unknown
    ): Promise<any> {
        return withTimeout(
            Promise.resolve(session.customRequest(command, args)),
            DebuggingExecutor.DAP_REQUEST_TIMEOUT_MS,
            () => new Error(
                `Debug adapter did not respond to '${command}' within ` +
                `${Math.round(DebuggingExecutor.DAP_REQUEST_TIMEOUT_MS / 1000)}s (it may be unresponsive).`
            )
        );
    }

    /**
     * Start a debugging session
     */
    public async startDebugging(
        workingDirectory: string, 
        config: string | DebugConfiguration
    ): Promise<boolean> {
        try {
            const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(workingDirectory));
            return await startDebuggingWithDiagnostics(
                () => vscode.debug.startDebugging(
                    workspaceFolder,
                    config as string | vscode.DebugConfiguration
                ),
                getDebugStartupContext(config as string | vscode.DebugConfiguration, workspaceFolder)
            );
        } catch (error) {
            throw new Error(`Failed to start debugging: ${error}`);
        }
    }

    /**
     * Debug a single test by routing through VS Code's Testing API.
     *
     * Works for any language whose extension registers a TestController
     * (Python, Jest/Mocha, JUnit, C# Dev Kit, Go, Rust, ...). This is the
     * only correct way to debug `dotnet test` and similar runners where
     * the actual test code runs in a child process — the language's test
     * integration handles the parent/child debugger attach.
     *
     * Implementation strategy:
     *  1. Open the file in an editor.
     *  2. Place the cursor on the test method's definition line.
     *  3. Execute the built-in `testing.debugAtCursor` command.
     *
     * The handler's existing readiness wait picks up the resulting session.
     */
    public async debugTestAtCursor(fileFullPath: string, testName: string): Promise<TestDebugDispatch> {
        const positioned = await this.positionCursorAtTest(fileFullPath, testName);
        if (!positioned) {
            throw new Error(
                `Could not locate test '${testName}' in ${fileFullPath}. ` +
                `Check the test name, or pass a launch.json configurationName instead.`
            );
        }

        // Trigger test discovery before dispatching. Some controllers (notably
        // Python's) lazily discover tests on first Test Explorer open; without
        // this, testing.debugAtCursor silently no-ops because no TestItem exists
        // at the cursor yet. refreshTests typically resolves once discovery is
        // complete, but we add a small grace period for controllers that report
        // completion before all TestItems are registered.
        try {
            await vscode.commands.executeCommand('testing.refreshTests');
            await new Promise(resolve => setTimeout(resolve, 300));
        } catch {
            // Not fatal — debugAtCursor may still work if tests were already discovered.
        }

        // `testing.debugAtCursor` resolves only when the entire test run
        // *completes*, not when the debug session starts. We must not await
        // it here — if the test hits a breakpoint, awaiting would block the
        // handler forever. Instead, return the completion promise so the
        // handler can race it against waitForDebugSessionReady: a clean run
        // that never pauses will be reported as 'terminated' immediately.
        const runComplete = Promise.resolve(vscode.commands.executeCommand('testing.debugAtCursor'))
            .then(() => undefined)
            .catch(err => {
                logger.error(`testing.debugAtCursor failed: ${err}`);
                throw err;
            });
        return { started: true, runComplete };
    }

    /**
     * Open the file and move the active editor's cursor to the line that
     * defines `testName`. Tries language-aware patterns first, then falls
     * back to a literal substring search (covers JS/TS `it('name')` style
     * where the test name is a string literal, not an identifier).
     *
     * The cursor is placed on the test name itself (not on the preceding
     * `void`/`def`/etc. keyword) because some TestController implementations
     * — notably C# Dev Kit — register tight TestItem ranges around the
     * method name. A cursor outside that range causes testing.debugAtCursor
     * to fall back to the first test in the file.
     *
     * The cursor position is passed via the `selection` option to
     * showTextDocument so it's applied atomically with the open — separate
     * `editor.selection = ...` writes race testing.debugAtCursor.
     */
    private async positionCursorAtTest(fileFullPath: string, testName: string): Promise<boolean> {
        const uri = vscode.Uri.file(fileFullPath);
        const doc = await vscode.workspace.openTextDocument(uri);

        const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const patterns = [
            // identifier-style definitions: def/void/func/fn/fun/etc NAME(
            new RegExp(`\\b(?:def|void|func|fn|fun|sub|Task|async|public|private|protected|internal|static)\\b[^\\n]*?\\b(${escaped})\\s*\\(`),
            // bare identifier followed by (
            new RegExp(`\\b(${escaped})\\s*\\(`),
            // last resort: any substring match (covers it('add two numbers', ...))
            new RegExp(`(${escaped})`)
        ];

        let target: vscode.Position | undefined;
        for (const pattern of patterns) {
            for (let i = 0; i < doc.lineCount; i++) {
                const line = doc.lineAt(i).text;
                const match = pattern.exec(line);
                if (match) {
                    // Place cursor one line below the method signature, inside
                    // the body. The method-name line itself can be outside the
                    // TestItem range used by some test controllers (notably
                    // C# Dev Kit), causing testing.debugAtCursor to fall back
                    // to the first test in the file. Landing inside the body
                    // is reliably within the TestItem range across languages.
                    const bodyLine = Math.min(i + 1, doc.lineCount - 1);
                    const bodyText = doc.lineAt(bodyLine).text;
                    const indent = bodyText.match(/^\s*/)?.[0].length ?? 0;
                    target = new vscode.Position(bodyLine, indent);
                    break;
                }
            }
            if (target) {
                break;
            }
        }

        if (!target) {
            return false;
        }

        const selection = new vscode.Range(target, target);
        const editor = await vscode.window.showTextDocument(doc, {
            selection,
            preserveFocus: false,
            preview: false
        });

        // Belt-and-suspenders: showTextDocument's `selection` option sets the
        // selection but doesn't always scroll the viewport, especially when the
        // editor was already open. Explicitly reveal to guarantee the cursor
        // line is visible (and, more importantly, is the active line).
        editor.revealRange(selection, vscode.TextEditorRevealType.InCenter);

        // Wait until VS Code considers this editor active. testing.debugAtCursor
        // reads the active editor synchronously, so without this small wait the
        // command can race and pick whichever editor was previously focused.
        await this.waitForActiveEditor(uri);
        return true;
    }

    private async waitForActiveEditor(uri: vscode.Uri, timeoutMs = 1500): Promise<void> {
        const matches = (editor: vscode.TextEditor | undefined) =>
            editor?.document.uri.toString() === uri.toString();

        if (matches(vscode.window.activeTextEditor)) {
            return;
        }

        await new Promise<void>(resolve => {
            const timer = setTimeout(() => {
                disposable.dispose();
                resolve();
            }, timeoutMs);
            const disposable = vscode.window.onDidChangeActiveTextEditor(editor => {
                if (matches(editor)) {
                    clearTimeout(timer);
                    disposable.dispose();
                    resolve();
                }
            });
        });
    }

    /**
     * Stop the debugging session
     */
    public async stopDebugging(session?: DebugSessionInfo): Promise<void> {
        try {
            const currentSession = vscode.debug.activeDebugSession;
            const activeSession = !session || currentSession?.id === session.id
                ? currentSession
                : undefined;
            if (activeSession) {
                await vscode.debug.stopDebugging(activeSession);
            }
        } catch (error) {
            throw new Error(`Failed to stop debugging: ${error}`);
        }
    }

    /**
     * Execute step over command
     */
    public async stepOver(): Promise<void> {
        try {
            await vscode.commands.executeCommand('workbench.action.debug.stepOver');
        } catch (error) {
            throw new Error(`Failed to step over: ${error}`);
        }
    }

    /**
     * Execute step into command
     */
    public async stepInto(): Promise<void> {
        try {
            await vscode.commands.executeCommand('workbench.action.debug.stepInto');
        } catch (error) {
            throw new Error(`Failed to step into: ${error}`);
        }
    }

    /**
     * Execute step out command
     */
    public async stepOut(): Promise<void> {
        try {
            await vscode.commands.executeCommand('workbench.action.debug.stepOut');
        } catch (error) {
            throw new Error(`Failed to step out: ${error}`);
        }
    }

    /**
     * Execute continue command
     */
    public async continue(): Promise<void> {
        try {
            await vscode.commands.executeCommand('workbench.action.debug.continue');
        } catch (error) {
            throw new Error(`Failed to continue: ${error}`);
        }
    }

    /**
     * Execute pause command — interrupt a running program so execution stops at
     * its current point (useful for embedded/bare-metal or busy-loop debugging
     * where there is no breakpoint to stop at).
     */
    public async pause(): Promise<void> {
        try {
            await vscode.commands.executeCommand('workbench.action.debug.pause');
        } catch (error) {
            throw new Error(`Failed to pause: ${error}`);
        }
    }

    /**
     * Execute restart command
     */
    public async restart(): Promise<void> {
        try {
            await vscode.commands.executeCommand('workbench.action.debug.restart');
        } catch (error) {
            throw new Error(`Failed to restart: ${error}`);
        }
    }

    /**
     * Add a breakpoint at specified location. An optional condition makes it a
     * conditional breakpoint that only pauses execution when the expression
     * evaluates to true. An optional logMessage makes it a logpoint that logs
     * the message (with {expressions} interpolated) instead of pausing.
     */
    public async addBreakpoint(fileFullPath: string, line: number, condition?: string, logMessage?: string): Promise<void> {
        try {
            const uri = vscode.Uri.file(fileFullPath);
            const breakpoint = new vscode.SourceBreakpoint(
                new vscode.Location(uri, new vscode.Position(line - 1, 0)),
                true,
                condition,
                undefined,
                logMessage
            );
            vscode.debug.addBreakpoints([breakpoint]);
        } catch (error) {
            throw new Error(`Failed to add breakpoint: ${error}`);
        }
    }

    /**
     * Remove a breakpoint from specified location
     */
    public async removeBreakpoint(fileFullPath: string, line: number): Promise<void> {
        try {
            const uri = vscode.Uri.file(fileFullPath);
            const breakpoints = vscode.debug.breakpoints.filter(bp => {
                if (bp instanceof vscode.SourceBreakpoint) {
                    return bp.location.uri.toString() === uri.toString() && 
                           bp.location.range.start.line === line - 1;
                }
                return false;
            });
            
            if (breakpoints.length > 0) {
                vscode.debug.removeBreakpoints(breakpoints);
            }
        } catch (error) {
            throw new Error(`Failed to remove breakpoint: ${error}`);
        }
    }

    /**
     * Get current debugging state
     */
    public async getCurrentDebugState(numNextLines: number = 3): Promise<DebugState> {
        const state = new DebugState();
        
        try {
            const activeSession = vscode.debug.activeDebugSession;
            if (activeSession && !this.sessionTracker?.hasSessionEnded(activeSession)) {
                state.sessionActive = true;
                state.updateConfigurationName(activeSession.configuration.name ?? null);
                
                const selectedItem = vscode.debug.activeStackItem;
                const activeStackItem = selectedItem?.session.id === activeSession.id ? selectedItem : undefined;
                const revision = this.sessionTracker?.getRevision(activeSession.id);
                state.paused = this.sessionTracker?.getPausedState(activeSession.id, activeStackItem?.threadId) ?? null;
                if (state.paused !== false && activeStackItem && 'frameId' in activeStackItem) {
                    state.updateContext(activeStackItem.frameId, activeStackItem.threadId);

                    // Pull the current location from the debug adapter's selected stack
                    // frame (via stackTrace) instead of scraping the active text
                    // editor. VS Code updates the editor cursor/selection
                    // asynchronously after a stop and only for the focused editor,
                    // so reading it here was both racy (it lagged the actual stop)
                    // and wrong when focus was elsewhere — the source of stale
                    // "current line" reports. The DAP frame is ground truth.
                    const selectedFrame = await this.extractFrameName(activeSession, activeStackItem.frameId, state);

                    if (selectedFrame?.path && typeof selectedFrame.line === 'number') {
                        await this.populateLocationFromFrame(state, selectedFrame.path, selectedFrame.line, numNextLines);
                    }
                }

                // Stack/source requests can finish after the target has resumed
                // or exited. Do not return the now-invalid stopped context.
                const currentSession = vscode.debug.activeDebugSession;
                const selectedCurrentItem = vscode.debug.activeStackItem;
                const currentItem = selectedCurrentItem?.session.id === currentSession?.id ? selectedCurrentItem : undefined;
                const sessionActive = currentSession !== undefined && !this.sessionTracker?.hasSessionEnded(currentSession);
                const paused = sessionActive && currentSession
                    ? this.sessionTracker?.getPausedState(currentSession.id, currentItem?.threadId) ?? null
                    : null;
                if (!sessionActive || currentSession?.id !== activeSession.id || paused === false ||
                    this.sessionTracker?.getRevision(activeSession.id) !== revision ||
                    !currentItem || !('frameId' in currentItem) ||
                    !activeStackItem || !('frameId' in activeStackItem) ||
                    currentItem.frameId !== activeStackItem.frameId || currentItem.threadId !== activeStackItem.threadId) {
                    state.reset();
                    state.sessionActive = sessionActive;
                    state.updateConfigurationName(sessionActive ? currentSession?.configuration.name ?? null : null);
                }
                state.paused = paused;
                state.stopSequence = sessionActive && currentSession
                    ? this.sessionTracker?.getStopSequence(currentSession.id, currentItem?.threadId) ?? null
                    : null;
            }
        } catch (error) {
            logger.error('Unable to get debug state:', error);
        }
        
        // Populate breakpoints as compact "fileName:line" strings
        const breakpoints = vscode.debug.breakpoints;
        const formattedBreakpoints = breakpoints
            .filter((bp): bp is vscode.SourceBreakpoint => bp instanceof vscode.SourceBreakpoint)
            .map(bp => {
                const fileName = bp.location.uri.fsPath.split(/[/\\]/).pop() || 'unknown';
                const line = bp.location.range.start.line + 1;
                const base = `${fileName}:${line}`;
                return bp.condition ? `${base} [when: ${bp.condition}]` : base;
            });
        state.updateBreakpoints(formattedBreakpoints);

        return state;
    }

    /**
     * Extract frame name and stack trace from the current debug session.
     *
     * Returns the selected frame's source location ({ path, line, column }) so
     * its metadata matches the evaluation context without scraping the editor.
     * Returns undefined if the selected frame is not in the retrieved stack.
     */
    private async extractFrameName(
        session: vscode.DebugSession,
        frameId: number,
        state: DebugState
    ): Promise<{ path?: string; line?: number; column?: number } | undefined> {
        try {
            const stackTraceResponse = await this.dapRequest(session, 'stackTrace', {
                threadId: state.threadId,
                startFrame: 0,
                levels: 50
            });

            if (stackTraceResponse?.stackFrames && stackTraceResponse.stackFrames.length > 0) {
                // Build stack trace array
                const stackTrace: StackFrame[] = stackTraceResponse.stackFrames.map((frame: any) => ({
                    name: frame.name || 'unknown',
                    source: frame.source?.path || frame.source?.name || undefined,
                    line: frame.line || undefined,
                    column: frame.column || undefined,
                }));

                state.updateStackTrace(stackTrace);

                const currentFrame = stackTraceResponse.stackFrames.find((frame: { id: number }) => frame.id === frameId);
                if (!currentFrame) {
                    return undefined;
                }
                state.updateFrameName(currentFrame.name || null);

                // DAP line/column are 1-based (VS Code's default). Hand the raw
                // selected-frame location back to the caller for location reporting.
                return {
                    path: currentFrame.source?.path,
                    line: currentFrame.line,
                    column: currentFrame.column,
                };
            }
        } catch (error) {
            console.log('Unable to extract stack info:', error);
            // Set empty values on error
            state.updateFrameName(null);
            state.updateStackTrace([]);
        }
        return undefined;
    }

    /**
     * Populate the DebugState location (file, current line + content, and the
     * next few non-empty lines) by reading the source document at the debugger's
     * current frame line. Uses the DAP-reported path/line rather than the active
     * editor, so it's accurate regardless of which editor (if any) has focus.
     */
    private async populateLocationFromFrame(
        state: DebugState,
        filePath: string,
        line: number,
        numNextLines: number
    ): Promise<void> {
        try {
            const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
            const zeroBasedLine = Math.max(0, Math.min(line - 1, doc.lineCount - 1));
            const fileName = filePath.split(/[/\\]/).pop() || '';
            const currentLineContent = doc.lineAt(zeroBasedLine).text.trim();

            // Collect the next non-empty lines for lookahead context.
            const nextLines: string[] = [];
            let lineOffset = 1;
            while (nextLines.length < numNextLines && zeroBasedLine + lineOffset < doc.lineCount) {
                const lineText = doc.lineAt(zeroBasedLine + lineOffset).text.trim();
                if (lineText.length > 0) {
                    nextLines.push(lineText);
                }
                lineOffset++;
            }

            state.updateLocation(filePath, fileName, line, currentLineContent, nextLines);
        } catch (error) {
            // Native/library frames or paths VS Code can't open won't resolve to
            // a document; degrade gracefully and leave location unset.
            console.log('Unable to read frame source document:', error);
        }
    }

    public async listThreads() {
        return this.threadInspection.listThreads(this.requireInspectionContext());
    }

    public async getThreadStack(query: IThreadStackQuery) {
        return this.threadInspection.getThreadStack(this.requireInspectionContext(query.threadId), query);
    }

    public resolveInspectionFrame(frameId: string) {
        this.requireInspectionContext();
        return this.threadInspection.resolveFrame(frameId);
    }

    private requireInspectionContext(threadId?: number) {
        const session = vscode.debug.activeDebugSession;
        if (!session || this.sessionTracker?.hasSessionEnded(session)) {
            throw new Error('No active debug session.');
        }
        const paused = this.sessionTracker?.getPausedState(session.id);
        const selected = vscode.debug.activeStackItem;
        if (!(paused ?? (selected?.session.id === session.id && 'frameId' in selected))) {
            throw new Error('Debug target is running or has not reported a pause. Pause execution before inspecting threads.');
        }
        if (threadId !== undefined && this.sessionTracker?.getPausedState(session.id, threadId) === false) {
            throw new Error(`Thread ${threadId} is running or unavailable. Use list_threads and inspect a paused thread.`);
        }
        const revision = this.sessionTracker?.getRevision(session.id);
        return {
            isCurrent: () => vscode.debug.activeDebugSession === session &&
                !this.sessionTracker?.hasSessionEnded(session) &&
                this.sessionTracker?.getRevision(session.id) === revision &&
                (paused !== undefined || vscode.debug.activeStackItem === selected),
            request: (command: string, args?: Record<string, unknown>) => this.dapRequest(session, command, args)
        };
    }

    /**
     * Get variables from the current debug context
     */
    public async getVariables(frameId: number, scope?: 'local' | 'global' | 'all', assertCurrent?: () => void): Promise<any> {
        try {
            const activeSession = vscode.debug.activeDebugSession;
            if (!activeSession) {
                throw new Error('No active debug session');
            }

            const response = await this.dapRequest(activeSession, 'scopes', { frameId });
            assertCurrent?.();
            
            if (!response || !response.scopes || response.scopes.length === 0) {
                return { scopes: [] };
            }

            const filteredScopes = response.scopes.filter((scopeItem: any) => {
                if (scope === 'all') {return true;}
                const scopeName = scopeItem.name.toLowerCase();
                if (scope === 'local') {return scopeName.includes('local');}
                if (scope === 'global') {return scopeName.includes('global');}
                return true;
            });

            // Get variables for each scope
            for (const scopeItem of filteredScopes) {
                assertCurrent?.();
                try {
                    const variablesResponse = await this.dapRequest(activeSession, 'variables', {
                        variablesReference: scopeItem.variablesReference
                    });
                    scopeItem.variables = variablesResponse.variables || [];
                } catch (scopeError) {
                    scopeItem.variables = [];
                    scopeItem.error = scopeError;
                }
            }

            return { scopes: filteredScopes };
        } catch (error) {
            throw new Error(`Failed to get variables: ${error}`);
        }
    }

    /**
     * Expand a DAP variable reference. Kept separate from getVariables so the
     * handler only reads children for variables explicitly requested by the
     * caller, rather than recursively dumping every value in scope.
     */
    public async getVariableChildren(
        variablesReference: number,
        options: VariableChildrenOptions = {}
    ): Promise<any[]> {
        if (variablesReference <= 0) {
            return [];
        }

        try {
            const activeSession = vscode.debug.activeDebugSession;
            if (!activeSession) {
                throw new Error('No active debug session');
            }

            const indexedVariables = Number(options.indexedVariables) || 0;
            if (indexedVariables > 0) {
                const indexed = await this.dapRequest(activeSession, 'variables', {
                    variablesReference,
                    filter: 'indexed',
                    start: 0,
                    count: indexedVariables
                });
                options.assertCurrent?.();
                // The named count is optional. Always request this group so
                // containers with custom properties retain those children too.
                const named = await this.dapRequest(activeSession, 'variables', {
                    variablesReference,
                    filter: 'named'
                });
                return [ ...(indexed?.variables ?? []), ...(named?.variables ?? []) ];
            }
            const response = await this.dapRequest(activeSession, 'variables', { variablesReference });
            return response?.variables || [];
        } catch (error) {
            throw new Error(`Failed to expand variable: ${error}`);
        }
    }

    /**
     * Evaluate an expression in the current debug context
     */
    public async evaluateExpression(expression: string, frameId: number): Promise<any> {
        try {
            const activeSession = vscode.debug.activeDebugSession;
            if (!activeSession) {
                throw new Error('No active debug session');
            }

            if (activeSession.type.toLowerCase() === 'cortex-debug') {
                const memoryCommand = DebuggingExecutor.parseGdbMemoryCommand(expression);
                if (memoryCommand) {
                    return await this.evaluateGdbMemoryCommand(activeSession, memoryCommand, frameId);
                }

                const printCommand = DebuggingExecutor.parseGdbPrintCommand(expression);
                return await this.dapRequest(activeSession, 'evaluate', {
                    expression: printCommand?.expression ?? expression,
                    frameId,
                    context: 'watch',
                    ...(printCommand?.hex ? { format: { hex: true } } : {})
                });
            }

            const response = await this.dapRequest(activeSession, 'evaluate', {
                expression: expression,
                frameId: frameId,
                context: 'repl'
            });

            return response;
        } catch (error) {
            throw new Error(`Failed to evaluate expression: ${error}`);
        }
    }

    private static parseGdbPrintCommand(expression: string): { expression: string; hex: boolean } | undefined {
        const match = expression.match(/^\s*(?:p|print)(?:\/([a-z]+))?\s+([\s\S]+)$/i);
        if (!match) {
            return undefined;
        }

        return {
            expression: match[2].trim(),
            hex: (match[1] || '').toLowerCase().includes('x')
        };
    }

    private static parseGdbMemoryCommand(
        expression: string
    ): { addressExpression: string; count: number; unitSize: number } | undefined {
        const match = expression.match(/^\s*x\/(\d+)?([a-z]*)\s+([\s\S]+)$/i);
        if (!match) {
            return undefined;
        }

        const count = match[1] ? Number.parseInt(match[1], 10) : 1;
        const modifiers = (match[2] || '').toLowerCase();
        const unit = [...modifiers].find(modifier => ['b', 'h', 'w', 'g'].includes(modifier)) || 'w';
        const unitSizes: Record<string, number> = { b: 1, h: 2, w: 4, g: 8 };

        if (!Number.isSafeInteger(count) || count <= 0) {
            throw new Error(`Invalid GDB memory element count: ${match[1]}`);
        }

        const byteCount = count * unitSizes[unit];
        if (byteCount > 4096) {
            throw new Error(`GDB memory reads are limited to 4096 bytes (requested ${byteCount}).`);
        }

        return {
            addressExpression: match[3].trim(),
            count,
            unitSize: unitSizes[unit]
        };
    }

    private async evaluateGdbMemoryCommand(
        session: vscode.DebugSession,
        command: { addressExpression: string; count: number; unitSize: number },
        frameId: number
    ): Promise<any> {
        const addressResponse = await this.dapRequest(session, 'evaluate', {
            expression: command.addressExpression,
            frameId,
            context: 'watch'
        });
        const memoryReference = addressResponse?.memoryReference ||
            DebuggingExecutor.extractMemoryReference(addressResponse?.result) ||
            DebuggingExecutor.extractMemoryReference(command.addressExpression);

        if (!memoryReference) {
            throw new Error(
                `Could not resolve a memory address from '${command.addressExpression}'.`
            );
        }

        const byteCount = command.count * command.unitSize;
        const memoryResponse = await this.dapRequest(session, 'readMemory', {
            memoryReference,
            count: byteCount
        });
        if (typeof memoryResponse?.data !== 'string') {
            throw new Error('Debug adapter completed readMemory without returning data.');
        }

        const bytes = Buffer.from(memoryResponse.data, 'base64');
        const address = memoryResponse.address || memoryReference;
        const renderedBytes = [...bytes].map(byte => `0x${byte.toString(16).padStart(2, '0')}`).join(' ');
        const unreadable = memoryResponse.unreadableBytes
            ? ` (${memoryResponse.unreadableBytes} unreadable byte(s))`
            : '';

        return {
            result: `${address}: ${renderedBytes}${unreadable}`,
            type: 'memory',
            variablesReference: 0
        };
    }

    private static extractMemoryReference(value: unknown): string | undefined {
        if (typeof value !== 'string') {
            return undefined;
        }

        return value.match(/0x[0-9a-f]+/i)?.[0];
    }


    /**
     * Get all active breakpoints
     */
    public getBreakpoints(): readonly DebugBreakpoint[] {
        return vscode.debug.breakpoints
            .filter((breakpoint): breakpoint is vscode.SourceBreakpoint =>
                breakpoint instanceof vscode.SourceBreakpoint)
            .map(breakpoint => ({
                fileFullPath: breakpoint.location.uri.fsPath,
                line: breakpoint.location.range.start.line + 1,
                condition: breakpoint.condition,
                logMessage: breakpoint.logMessage
            }));
    }

    /**
     * Clear all breakpoints
     */
    public async clearAllBreakpoints(): Promise<void> {
        const breakpoints = vscode.debug.breakpoints;
        if (breakpoints.length > 0) {
            vscode.debug.removeBreakpoints(breakpoints);
        }
    }

    /**
     * Check if there's an active debug session that is ready for debugging operations
     */
    public async hasActiveSession(): Promise<boolean> {
        return vscode.debug.activeDebugSession !== undefined;
    }

    /**
     * Get the active debug session
     */
    public getActiveSession(): DebugSessionInfo | undefined {
        const session = vscode.debug.activeDebugSession;
        return session ? {
            id: session.id,
            name: session.name,
            type: session.type,
            request: session.configuration.request === 'attach' ? 'attach' :
                session.configuration.request === 'launch' ? 'launch' : undefined
        } : undefined;
    }

    public getActiveFrameId(): number | undefined {
        const item = vscode.debug.activeStackItem;
        const session = vscode.debug.activeDebugSession;
        if (this.sessionTracker && (!session || this.sessionTracker.hasSessionEnded(session) ||
            item?.session.id !== session.id ||
            this.sessionTracker.getPausedState(session.id, item?.threadId) === false)) {
            return undefined;
        }
        return item && 'frameId' in item ? item.frameId : undefined;
    }

    /**
     * Wait for the debug session to reach a steady, caller-actionable state.
     *
     * Returns when one of the following happens:
     *  - 'stopped':    A stack frame is available (paused at breakpoint / entry / exception).
     *                  Subsequent calls (step, get_variables, evaluate) can act immediately.
     *  - 'attached':   An `request: "attach"` session is live against an already-running process.
     *                  This is a terminal success state on its own: attaching to a long-lived
     *                  process (an app server, a daemon) neither stops nor terminates by itself,
     *                  so waiting for a frame would burn the entire timeout on a healthy attach.
     *  - 'terminated': The session ended (program ran to completion without stopping).
     *  - 'no-session': No debug session ever started within the wait window.
     *  - 'timeout':    A session is running but never stopped or terminated in time.
     *
     * Implemented with VS Code events rather than polling so we react the moment
     * the state actually changes — important because a fast-running program can
     * start *and* terminate inside a polling interval.
     */
    public async waitForDebugSessionReady(
        timeoutMs: number,
        signal?: AbortSignal
    ): Promise<'stopped' | 'terminated' | 'timeout' | 'no-session' | 'attached'> {
        if (signal?.aborted) {
            return 'no-session';
        }
        // Helper: a session is only truly "stopped and actionable" when we have
        // a DebugStackFrame (frameId present). A bare DebugThread means a thread
        // is selected but the adapter hasn't published a frame yet — calling
        // stackTrace/variables at that point can stall or return empty.
        const isStoppedWithFrame = () => this.getActiveFrameId() !== undefined;

        if (isStoppedWithFrame()) {
            return 'stopped';
        }

        const subscriptions: vscode.Disposable[] = [];
        let trackedSession: vscode.DebugSession | undefined = vscode.debug.activeDebugSession;

        // An attach session against an already-running process is ready the moment it is live.
        const isAttachSession = (session: vscode.DebugSession | undefined) =>
            session?.configuration?.request === 'attach';

        if (isAttachSession(trackedSession)) {
            return 'attached';
        }

        try {
            return await new Promise<'stopped' | 'terminated' | 'timeout' | 'no-session' | 'attached'>(resolve => {
                let settled = false;
                const settle = (result: 'stopped' | 'terminated' | 'timeout' | 'no-session' | 'attached') => {
                    if (settled) {
                        return;
                    }
                    settled = true;
                    clearTimeout(timer);
                    logger.info(`Debug session ready: ${result}`);
                    resolve(result);
                };

                const timer = setTimeout(() => {
                    settle(trackedSession ? 'timeout' : 'no-session');
                }, timeoutMs);

                if (signal) {
                    const abort = () => settle('no-session');
                    signal.addEventListener('abort', abort, { once: true });
                    subscriptions.push(new vscode.Disposable(() => signal.removeEventListener('abort', abort)));
                }

                subscriptions.push(
                    vscode.debug.onDidStartDebugSession(session => {
                        logger.info(`onDidStartDebugSession: ${session.name}`);
                        trackedSession = session;
                        // Attaching to a long-lived process is already the success state - it
                        // will not stop or terminate on its own, so don't wait for a frame.
                        if (isAttachSession(session)) {
                            settle('attached');
                            return;
                        }
                        setTimeout(() => {
                            if (isStoppedWithFrame()) {
                                settle('stopped');
                            }
                        }, 100);
                    })
                );

                subscriptions.push(
                    vscode.debug.onDidChangeActiveStackItem(stackItem => {
                        const kind = !stackItem
                            ? 'cleared'
                            : 'frameId' in stackItem ? 'frame' : 'thread';
                        logger.info(`onDidChangeActiveStackItem: ${kind}`);
                        // Only resolve when we have a stack frame. A bare
                        // DebugThread can fire while the program is still
                        // running, before the adapter publishes frame info.
                        if (isStoppedWithFrame()) {
                            settle('stopped');
                        }
                    })
                );

                subscriptions.push(
                    vscode.debug.onDidTerminateDebugSession(session => {
                        logger.info(`onDidTerminateDebugSession: ${session.name}, activeSession=${vscode.debug.activeDebugSession?.name ?? 'none'}`);
                        // Only treat as 'terminated' if no other session is active.
                        // dotnet test spawns a parent + testhost; wait for both to end.
                        if (!vscode.debug.activeDebugSession) {
                            settle('terminated');
                        }
                    })
                );
            });
        } finally {
            subscriptions.forEach(d => d.dispose());
        }
    }
}
