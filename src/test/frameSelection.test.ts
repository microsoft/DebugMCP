// Copyright (c) Microsoft Corporation.

import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';
import { DebuggingExecutor } from '../debuggingExecutor';
import { DebuggingHandler } from '../debuggingHandler';
import { DebugConfigurationManager } from '../utils/debugConfigurationManager';
import { DebugSessionTracker } from '../utils/debugSessionTracker';

type StackItem = vscode.DebugThread | vscode.DebugStackFrame | undefined;

const frame = (id: number, name: string, line: number) =>
	({ id, name, line, column: 1, source: { path: __filename } });

/**
 * A DAP `stopped` event is observed before VS Code has requested the call
 * stack and selected a frame. These tests drive that gap by hand: the adapter
 * tracker receives the stop first, the frame selection arrives later.
 */
suite('Debug state right after a stop', () => {
	let tracker: DebugSessionTracker;
	let selection: vscode.EventEmitter<StackItem>;
	let adapter: vscode.DebugAdapterTracker;
	let session: vscode.DebugSession;
	let stackItem: StackItem;
	let sessionDescriptor: PropertyDescriptor;
	let stackDescriptor: PropertyDescriptor;

	const stopped = () => adapter.onDidSendMessage?.({ type: 'event', event: 'stopped', body: { threadId: 1 } });
	const continued = () => adapter.onDidSendMessage?.({ type: 'event', event: 'continued', body: { threadId: 1 } });
	/** VS Code publishing the item it focused, as it does after fetching the call stack. */
	const select = (frameId?: number) => {
		stackItem = frameId === undefined ? { session, threadId: 1 } : { session, threadId: 1, frameId };
		selection.fire(stackItem);
	};

	setup(async () => {
		selection = new vscode.EventEmitter<StackItem>();
		let factory: vscode.DebugAdapterTrackerFactory | undefined;
		tracker = new DebugSessionTracker({
			registerDebugAdapterTrackerFactory: (_type, registered) => {
				factory = registered;
				return new vscode.Disposable(() => { /* noop */ });
			},
			onDidTerminateDebugSession: () => new vscode.Disposable(() => { /* noop */ }),
			onDidChangeActiveStackItem: selection.event
		});
		session = {
			id: 'frame-selection',
			name: 'frame-selection',
			type: 'node',
			configuration: { name: 'frame-selection', type: 'node', request: 'launch' },
			workspaceFolder: undefined,
			customRequest: async () => ({ stackFrames: [frame(11, 'work', 1)] }),
			getDebugProtocolBreakpoint: async () => undefined
		};
		adapter = (await factory!.createDebugAdapterTracker(session))!;
		stackItem = undefined;
		sessionDescriptor = Object.getOwnPropertyDescriptor(vscode.debug, 'activeDebugSession')!;
		stackDescriptor = Object.getOwnPropertyDescriptor(vscode.debug, 'activeStackItem')!;
		Object.defineProperty(vscode.debug, 'activeDebugSession', { configurable: true, get: () => session });
		Object.defineProperty(vscode.debug, 'activeStackItem', { configurable: true, get: () => stackItem });
	});

	teardown(() => {
		Object.defineProperty(vscode.debug, 'activeDebugSession', sessionDescriptor);
		Object.defineProperty(vscode.debug, 'activeStackItem', stackDescriptor);
		tracker.dispose();
		selection.dispose();
	});

	test('the first status after a stop carries the frame, stack and location', async () => {
		const handler = new DebuggingHandler(new DebuggingExecutor(tracker, 5_000), new DebugConfigurationManager(), 5);
		// The breakpoint is hit: the stop is on the wire, VS Code focuses the
		// thread first and the frame only after it has fetched the call stack.
		stopped();
		select();
		setTimeout(() => select(11), 40);

		const result = JSON.parse(await handler.handleGetDebugStatus({ waitForPauseSeconds: 5 }));

		assert.equal(result.status, 'paused');
		assert.equal(result.state.frameId, 11);
		assert.equal(result.state.frameName, 'work');
		assert.deepEqual(result.state.stackTrace, ['work:1']);
		assert.equal(result.state.fileFullPath, __filename);
		assert.equal(result.state.currentLine, 1);
	});

	test('a stop right after a continue does not report the previous frame', async () => {
		const executor = new DebuggingExecutor(tracker, 5_000);
		stopped();
		select(11);
		assert.equal((await executor.getCurrentDebugState()).frameId, 11);

		// Continue, then stop again before VS Code has replaced the focused frame.
		continued();
		stopped();
		session.customRequest = async () => ({ stackFrames: [frame(12, 'next', 2)] });
		setTimeout(() => select(12), 40);

		const state = await executor.getCurrentDebugState();

		assert.equal(state.frameId, 12);
		assert.equal(state.frameName, 'next');
		assert.equal(state.currentLine, 2);
	});

	test('a read overtaken by a step reports the new stop, not an empty pause', async () => {
		const executor = new DebuggingExecutor(tracker, 5_000);
		stopped();
		select(11);
		// The adapter answers the stack request only once the step has finished:
		// the new stop is observed while the read of the old one is in flight.
		let requests = 0;
		session.customRequest = async () => {
			if (++requests === 1) {
				stopped();
				setTimeout(() => select(12), 40);
				return { stackFrames: [frame(11, 'work', 1)] };
			}
			return { stackFrames: [frame(12, 'next', 2)] };
		};

		const state = await executor.getCurrentDebugState();

		assert.equal(state.isPaused(), true);
		assert.equal(state.frameId, 12);
		assert.equal(state.frameName, 'next');
		assert.equal(state.currentLine, 2);
	});

	test('a stop without any frame is reported as paused after one grace period', async () => {
		const executor = new DebuggingExecutor(tracker, 80);
		stopped();

		const started = Date.now();
		const state = await executor.getCurrentDebugState();
		assert.ok(Date.now() - started >= 60, 'the first read gives VS Code the grace period');
		assert.equal(state.isPaused(), true);
		assert.equal(state.frameId, null);

		const again = Date.now();
		assert.equal((await executor.getCurrentDebugState()).isPaused(), true);
		assert.ok(Date.now() - again < 60, 'later reads of the same stop return at once');
	});
});
