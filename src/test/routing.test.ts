// Copyright (c) Microsoft Corporation.

import * as assert from 'assert';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { ControlServer } from '../controlServer';
import { RoutingDebuggingHandler } from '../routingDebuggingHandler';
import { WorkspaceRegistry } from '../utils/workspaceRegistry';
import { IDebuggingHandler } from '../debuggingHandler';

/** Records every op it receives and echoes a tagged response. */
class RecordingHandler implements IDebuggingHandler {
	public calls: Array<{ op: string; args: unknown }> = [];
	constructor(private readonly tag: string) {}

	private record<T>(op: string, args: unknown): Promise<string> {
		this.calls.push({ op, args });
		return Promise.resolve(`${this.tag}:${op}`);
	}
	handleStartDebugging(args: any) { return this.record('start', args); }
	handleStopDebugging() { return this.record('stop', {}); }
	handleStepOver() { return this.record('stepOver', {}); }
	handleStepInto() { return this.record('stepInto', {}); }
	handleStepOut() { return this.record('stepOut', {}); }
	handleContinue() { return this.record('continue', {}); }
	handlePause() { return this.record('pause', {}); }
	handleRestart() { return this.record('restart', {}); }
	handleAddBreakpoint(args: any) { return this.record('addBp', args); }
	handleAddLogpoint(args: any) { return this.record('addLp', args); }
	handleRemoveBreakpoint(args: any) { return this.record('removeBp', args); }
	handleClearAllBreakpoints() { return this.record('clearBp', {}); }
	handleListBreakpoints() { return this.record('listBp', {}); }
	handleGetVariables(args: any) { return this.record('vars', args); }
	handleListVariableNames(args?: any) { return this.record('varNames', args ?? {}); }
	handleEvaluateExpression(args: any) { return this.record('eval', args); }
	handleGetDebugStatus(args?: any) { return this.record('status', args ?? {}); }
	handleGetDebugOutput(args: any) { return this.record('output', args); }
}

suite('Multi-window routing', () => {
	let dir: string;
	const servers: ControlServer[] = [];
	const deadServers: http.Server[] = [];

	setup(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debugmcp-routing-test-'));
	});

	teardown(async () => {
		await Promise.all(servers.splice(0).map(s => s.stop()));
		await Promise.all(deadServers.splice(0).map(s => new Promise<void>(resolve => s.close(() => resolve()))));
		fs.rmSync(dir, { recursive: true, force: true });
	});

	async function startWindow(
		fileName: string,
		workspaceFolders: string[],
		handler: RecordingHandler,
		token = 'secret'
	): Promise<void> {
		const server = new ControlServer(handler, token);
		servers.push(server);
		const port = await server.start();
		fs.writeFileSync(
			path.join(dir, fileName),
			JSON.stringify({
				pid: process.pid,
				controlPort: port,
				controlToken: token,
				workspaceFolders,
				name: fileName,
				updatedAt: Date.now()
			}),
			'utf8'
		);
	}

	test('routes start_debugging to the window owning the workingDirectory', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		const handlerA = new RecordingHandler('A');
		const handlerB = new RecordingHandler('B');
		await startWindow('a.json', [repoA], handlerA);
		await startWindow('b.json', [repoB], handlerB);

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		const result = await routing.handleStartDebugging({
			fileFullPath: path.join(repoB, 'src', 'x.py'),
			workingDirectory: repoB
		});

		assert.strictEqual(result, 'B:start');
		assert.strictEqual(handlerB.calls.length, 1);
		assert.strictEqual(handlerA.calls.length, 0, 'the other window must not be touched');
	});

	test('remembers the target for hint-less follow-up calls (session affinity)', async () => {
		const repoA = path.join(dir, 'repoA');
		const handlerA = new RecordingHandler('A');
		await startWindow('a.json', [repoA], handlerA);

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await routing.handleStartDebugging({ fileFullPath: path.join(repoA, 'm.py'), workingDirectory: repoA });
		const stepped = await routing.handleStepOver();
		const vars = await routing.handleGetVariables({ variableNames: ['x'], scope: 'local' });

		assert.strictEqual(stepped, 'A:stepOver');
		assert.strictEqual(vars, 'A:vars');
		assert.deepStrictEqual(handlerA.calls.map(c => c.op), ['start', 'stepOver', 'vars']);
	});

	test('routes output retrieval to the same window and preserves filters and cursor (#178)', async () => {
		const repoA = path.join(dir, 'repoA');
		const handlerA = new RecordingHandler('A');
		await startWindow('a.json', [repoA], handlerA);
		await startWindow('b.json', [path.join(dir, 'repoB')], new RecordingHandler('B'));
		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await routing.handleAddBreakpoint({ fileFullPath: path.join(repoA, 'm.py'), line: 1 });
		const query = { sessionId: 'session', prefix: 'PROBE|', cursor: 'cursor', limit: 10 };
		assert.strictEqual(await routing.handleGetDebugOutput(query), 'A:output');
		assert.deepStrictEqual(handlerA.calls[1], { op: 'output', args: query });
	});

	test('add_breakpoint routes by fileFullPath before any start_debugging', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		const handlerA = new RecordingHandler('A');
		const handlerB = new RecordingHandler('B');
		await startWindow('a.json', [repoA], handlerA);
		await startWindow('b.json', [repoB], handlerB);

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		const result = await routing.handleAddBreakpoint({
			fileFullPath: path.join(repoA, 'src', 'y.py'),
			line: 1
		});

		assert.strictEqual(result, 'A:addBp');
		assert.strictEqual(handlerB.calls.length, 0);
	});

	test('add_logpoint routes by fileFullPath before any start_debugging', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		const handlerA = new RecordingHandler('A');
		const handlerB = new RecordingHandler('B');
		await startWindow('a.json', [repoA], handlerA);
		await startWindow('b.json', [repoB], handlerB);

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		const result = await routing.handleAddLogpoint({
			fileFullPath: path.join(repoA, 'src', 'y.py'),
			line: 1,
			logMessage: 'i={i}'
		});

		assert.strictEqual(result, 'A:addLp');
		assert.strictEqual(handlerB.calls.length, 0);
	});

	test('virtual source breakpoint uses workingDirectory to select its window', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		const handlerA = new RecordingHandler('A');
		const handlerB = new RecordingHandler('B');
		await startWindow('a.json', [repoA], handlerA);
		await startWindow('b.json', [repoB], handlerB);

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		const result = await routing.handleAddBreakpoint({
			fileFullPath: 'al-preview://AlLang/app/Table/18/Customer.dal',
			workingDirectory: repoB,
			line: 1
		});

		assert.strictEqual(result, 'B:addBp');
		assert.strictEqual(handlerA.calls.length, 0);
	});

	test('virtual source breakpoint falls back to the sole registered window', async () => {
		const repoA = path.join(dir, 'repoA');
		const handlerA = new RecordingHandler('A');
		await startWindow('a.json', [repoA], handlerA);

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		const result = await routing.handleAddBreakpoint({
			fileFullPath: 'al-preview://AlLang/app/Table/18/Customer.dal',
			line: 1
		});

		assert.strictEqual(result, 'A:addBp');
	});

	test('virtual source breakpoint requires workingDirectory when multiple windows are open', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		await startWindow('a.json', [repoA], new RecordingHandler('A'));
		await startWindow('b.json', [repoB], new RecordingHandler('B'));

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await assert.rejects(
			() => routing.handleAddBreakpoint({
				fileFullPath: 'al-preview://AlLang/app/Table/18/Customer.dal',
				line: 1
			}),
			/Pass workingDirectory/
		);
	});

	test('throws a helpful error when no window owns the path', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		await startWindow('a.json', [repoA], new RecordingHandler('A'));
		await startWindow('b.json', [repoB], new RecordingHandler('B'));

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await assert.rejects(
			() => routing.handleStartDebugging({
				fileFullPath: path.join(dir, 'repoC', 'z.py'),
				workingDirectory: path.join(dir, 'repoC')
			}),
			/could not find an open VS Code window/i
		);
	});

	test('hint-less call without an established target throws', async () => {
		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await assert.rejects(() => routing.handleStepOver(), /no active debug target/i);
	});

	test('hint-less call on a fresh session uses the only registered window', async () => {
		const repoA = path.join(dir, 'repoA');
		const handlerA = new RecordingHandler('A');
		await startWindow('a.json', [repoA], handlerA);

		// A brand-new session (as MCP clients create constantly) has no cached
		// target, but a single window leaves nothing to disambiguate.
		const fresh = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		assert.strictEqual(await fresh.handleStepOver(), 'A:stepOver');
		assert.strictEqual(await fresh.handleEvaluateExpression({ expression: 'x' }), 'A:eval');
		assert.deepStrictEqual(handlerA.calls.map(c => c.op), ['stepOver', 'eval']);
	});

	test('hint-less call on a fresh session fails closed when several windows are registered', async () => {
		const repoA = path.join(dir, 'repoA');
		const repoB = path.join(dir, 'repoB');
		const handlerA = new RecordingHandler('A');
		const handlerB = new RecordingHandler('B');
		await startWindow('a.json', [repoA], handlerA);
		await startWindow('b.json', [repoB], handlerB);

		const first = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await first.handleStartDebugging({ fileFullPath: path.join(repoB, 'm.py'), workingDirectory: repoB });

		// Another agent's session must never inherit that routing: guessing here
		// would silently drive someone else's debugger.
		const second = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await assert.rejects(() => second.handleContinue(), /no active debug target/);
		assert.strictEqual(handlerA.calls.length, 0, 'the other window must not be touched');
		assert.deepStrictEqual(handlerB.calls.map(c => c.op), ['start'], 'only the routed call reached B');
	});

	/**
	 * Register a window whose control server accepts connections but never
	 * responds, to simulate a hung/unresponsive VS Code window.
	 */
	async function startDeadWindow(fileName: string, workspaceFolders: string[]): Promise<void> {
		const server = http.createServer(() => { /* accept, never respond */ });
		deadServers.push(server);
		const port: number = await new Promise(resolve => {
			server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port));
		});
		fs.writeFileSync(
			path.join(dir, fileName),
			JSON.stringify({
				pid: process.pid,
				controlPort: port,
				controlToken: 'secret',
				workspaceFolders,
				name: fileName,
				updatedAt: Date.now()
			}),
			'utf8'
		);
	}

	test('rejects with an actionable error when the target window is unresponsive', async () => {
		const repoA = path.join(dir, 'repoA');
		await startDeadWindow('a.json', [repoA]);

		// 200ms forward timeout so the hung round-trip fails fast in the test.
		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir), 180, 200);
		const start = Date.now();
		await assert.rejects(
			() => routing.handleStartDebugging({
				fileFullPath: path.join(repoA, 'm.py'),
				workingDirectory: repoA
			}),
			/did not respond within[\s\S]*unresponsive/i
		);
		const elapsed = Date.now() - start;
		assert.ok(elapsed >= 150, `should wait for the ~200ms forward timeout, only took ${elapsed}ms`);
		assert.ok(elapsed < 5000, `forward timeout should fire promptly, took ${elapsed}ms`);
	});

	test('control server rejects requests with a wrong token', async () => {
		const repoA = path.join(dir, 'repoA');
		await startWindow('a.json', [repoA], new RecordingHandler('A'), 'right-token');

		// Overwrite the registry entry with a bad token to simulate a mismatch.
		const file = path.join(dir, 'a.json');
		const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
		entry.controlToken = 'wrong-token';
		fs.writeFileSync(file, JSON.stringify(entry), 'utf8');

		const routing = new RoutingDebuggingHandler(new WorkspaceRegistry(process.pid, dir));
		await assert.rejects(
			() => routing.handleStartDebugging({ fileFullPath: path.join(repoA, 'm.py'), workingDirectory: repoA }),
			/HTTP 403/
		);
	});
});
