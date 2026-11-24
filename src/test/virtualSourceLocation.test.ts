// Copyright (c) Microsoft Corporation.

import * as vscode from 'vscode';
import * as assert from 'node:assert/strict';
import { DebuggingExecutor } from '../debuggingExecutor';
import { DebuggingHandler } from '../debuggingHandler';
import { DebugConfigurationManager } from '../utils/debugConfigurationManager';

/**
 * Language extensions can serve sources that exist only as virtual documents.
 * Business Central is the motivating case: the objects of an installed app are
 * shown as `al-preview://allang/<folder>/<Type>/<id>/<Name>.dal`, and object
 * names routinely contain spaces. The stack frame below is what its debug
 * adapter reports for a stop in such a document.
 */
const documentLines = [
	'codeunit 51000 "EXW Warehouse Service"',
	'{',
	'    procedure GetPackageInformation(packageID: Text)',
	'    begin',
	'        if not Package.Get(packageID) then',
	'',
	'            Error(PackageNotFoundErr, packageID);',
	'        exit(Package.Description);',
	'    end;',
	'}'
];

suite('Virtual source documents (AL .dal)', () => {
	let schemeCounter = 0;
	let scheme: string;
	let spacedSource: string;
	let canonicalSource: string;
	let provider: vscode.Disposable;
	let sessionDescriptor: PropertyDescriptor;
	let stackDescriptor: PropertyDescriptor;

	const executor = () => new DebuggingExecutor();
	const handler = (target: DebuggingExecutor = executor()) =>
		new DebuggingHandler(target, new DebugConfigurationManager(), 5);
	// VS Code echoes breakpoint changes back to the extension host, so a
	// breakpoint removed by an earlier test can briefly reappear. Every test
	// therefore uses its own scheme and only looks at its own breakpoints.
	const sourceBreakpoints = () => vscode.debug.breakpoints
		.filter((breakpoint): breakpoint is vscode.SourceBreakpoint => breakpoint instanceof vscode.SourceBreakpoint)
		.filter(breakpoint => breakpoint.location.uri.scheme === scheme);
	const reportedLocations = (target: DebuggingExecutor, own: (location: string) => boolean) =>
		target.getBreakpoints().map(breakpoint => breakpoint.fileFullPath).filter(own);

	setup(() => {
		scheme = `al-preview-test-${Date.now()}-${++schemeCounter}`;
		spacedSource = `${scheme}://allang/debug-app/Codeunit/51000/EXW Warehouse Service.dal`;
		canonicalSource = `${scheme}://allang/debug-app/Codeunit/51000/EXW%20Warehouse%20Service.dal`;
		provider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
			provideTextDocumentContent: () => documentLines.join('\n')
		});

		const session: vscode.DebugSession = {
			id: 'al-virtual-source',
			name: 'AL attach',
			type: 'al',
			configuration: { type: 'al', request: 'attach', name: 'AL attach' },
			workspaceFolder: undefined,
			customRequest: async (command: string) => {
				assert.equal(command, 'stackTrace');
				return {
					stackFrames: [{
						id: 0,
						name: 'GetPackageInformation',
						source: { name: 'EXW Warehouse Service', path: spacedSource, sourceReference: 0 },
						line: 5,
						column: 9
					}]
				};
			},
			getDebugProtocolBreakpoint: async () => undefined
		};
		sessionDescriptor = Object.getOwnPropertyDescriptor(vscode.debug, 'activeDebugSession')!;
		stackDescriptor = Object.getOwnPropertyDescriptor(vscode.debug, 'activeStackItem')!;
		Object.defineProperty(vscode.debug, 'activeDebugSession', { configurable: true, get: () => session });
		Object.defineProperty(vscode.debug, 'activeStackItem', {
			configurable: true,
			get: () => ({ frameId: 0, threadId: 1, session })
		});
	});

	teardown(() => {
		Object.defineProperty(vscode.debug, 'activeDebugSession', sessionDescriptor);
		Object.defineProperty(vscode.debug, 'activeStackItem', stackDescriptor);
		vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
		provider.dispose();
	});

	test('a stop in a virtual document reports its location', async () => {
		const state = await executor().getCurrentDebugState(2);

		assert.equal(state.fileFullPath, canonicalSource);
		assert.equal(state.fileName, 'EXW Warehouse Service.dal');
		assert.equal(state.currentLine, 5);
		assert.equal(state.currentLineContent, 'if not Package.Get(packageID) then');
		assert.deepEqual(state.nextLines, [
			'Error(PackageNotFoundErr, packageID);',
			'exit(Package.Description);'
		]);
	});

	test('add_breakpoint accepts the reported location unchanged', async () => {
		const state = JSON.parse(await handler().handleGetDebugStatus()).state;

		const result = await handler().handleAddBreakpoint({ fileFullPath: state.fileFullPath, line: state.currentLine });

		assert.match(result, /Breakpoint added/);
		const [breakpoint] = sourceBreakpoints();
		assert.equal(breakpoint.location.uri.toString(), state.fileFullPath);
		assert.equal(breakpoint.location.range.start.line, state.currentLine - 1);
	});

	test('add_breakpoint rejects a line past the end of a readable virtual document', async () => {
		await assert.rejects(
			handler().handleAddBreakpoint({ fileFullPath: spacedSource, line: documentLines.length + 1 }),
			/out of range.*has 10 lines/
		);
		assert.equal(sourceBreakpoints().length, 0);
	});

	test('a virtual document that cannot be opened yet still takes a breakpoint, with a note', async () => {
		// Business Central serves a .dal source only once the session has stopped.
		provider.dispose();
		provider = vscode.workspace.registerTextDocumentContentProvider(scheme, {
			provideTextDocumentContent: () => { throw new Error('GetSourceContent failed on the server'); }
		});

		const breakpoint = await handler().handleAddBreakpoint({ fileFullPath: spacedSource, line: 81 });
		const logpoint = await handler().handleAddLogpoint({ fileFullPath: spacedSource, line: 82, logMessage: 'reached' });

		assert.match(breakpoint, /Breakpoint added at .*:81/);
		assert.match(breakpoint, /could not be opened, so line 81 was not checked/);
		assert.match(logpoint, /could not be opened, so line 82 was not checked/);
		assert.deepEqual(sourceBreakpoints().map(item => item.location.range.start.line + 1).sort(), [81, 82]);
	});

	test('a missing file on disk is still rejected', async () => {
		await assert.rejects(
			handler().handleAddBreakpoint({ fileFullPath: `${__filename}.missing`, line: 1 }),
			/Error adding breakpoint/
		);
	});

	test('remove_breakpoint finds a breakpoint by the URI text it was added with', async () => {
		await handler().handleAddBreakpoint({ fileFullPath: spacedSource, line: 7 });
		assert.equal(sourceBreakpoints().length, 1);

		const result = await handler().handleRemoveBreakpoint({ fileFullPath: spacedSource, line: 7 });

		assert.match(result, /Breakpoint removed/);
		assert.equal(sourceBreakpoints().length, 0);
	});

	test('breakpoints are listed with the decoded file name and the canonical URI', async () => {
		const target = executor();
		await handler(target).handleAddBreakpoint({ fileFullPath: spacedSource, line: 7 });

		const listing = await handler(target).handleListBreakpoints();

		assert.match(listing, /Breakpoint EXW Warehouse Service\.dal:7/);
		assert.deepEqual(reportedLocations(target, location => location.startsWith(`${scheme}:`)), [canonicalSource]);
	});

	test('a breakpoint in a file on disk is reported and removed by its native path', async () => {
		const target = executor();
		const onDisk = (location: string) => !location.startsWith('al-preview-test-');
		await handler(target).handleAddBreakpoint({ fileFullPath: __filename, line: 1 });
		assert.deepEqual(reportedLocations(target, onDisk), [__filename]);

		const result = await handler(target).handleRemoveBreakpoint({ fileFullPath: __filename, line: 1 });

		assert.match(result, /Breakpoint removed/);
		assert.deepEqual(reportedLocations(target, onDisk), []);
	});
});
