// Copyright (c) Microsoft Corporation.

import * as assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CliDebuggingExecutor } from '../cli/cliDebuggingExecutor';
import { DebugMCPServer } from '../debugMCPServer';
import { DebuggingHandler } from '../debuggingHandler';
import { DebugConfigurationManager } from '../utils/debugConfigurationManager';

suite('MCP thread inspection (#204)', () => {
	test('inspects a background frame per request and rejects old handles when the adapter reuses IDs', async () => {
		const executor = new CliDebuggingExecutor();
		executor['state'] = 'running';
		executor['threadId'] = 1;
		executor['frameId'] = 8;
		let rejectVariables = false;
		const requests: { command: string; args?: Record<string, unknown> }[] = [];
		Object.defineProperty(executor, 'client', {
			value: {
				request: async (command: string, args?: Record<string, unknown>) => {
					requests.push({ command, args });
					switch (command) {
						case 'threads':
							return { threads: [{ id: 1, name: 'main' }, { id: 2, name: 'worker' }] };
						case 'stackTrace':
							if (args?.threadId !== 2) {
								throw new Error('Thread not found');
							}
							return { stackFrames: [{ id: 0, name: 'workerLoop' }], totalFrames: 3 };
						case 'scopes':
							assert.equal(args?.frameId, 0);
							return { scopes: [{ name: 'Local', variablesReference: 4 }] };
						case 'variables':
							if (rejectVariables) {
								throw new Error('Thread is unavailable');
							}
							return { variables: [{ name: 'jobCount', value: '17', type: 'int' }] };
						case 'evaluate':
							return { result: `frame ${args?.frameId}` };
						default:
							throw new Error(`Unexpected request: ${command}`);
					}
				}
			}
		});
		const host = new DebugMCPServer(0, 1, undefined, undefined, 'standalone');
		const handler = new DebuggingHandler(executor, new DebugConfigurationManager(), 1, 'standalone');
		const server = host['createMcpServer'](handler);
		const client = new Client({ name: 'thread-test', version: '1.0' });
		const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

		async function call(name: string, args?: Record<string, unknown>, isError = false) {
			const result = await client.callTool({ name, arguments: args });
			assert.equal(result.isError ?? false, isError, JSON.stringify(result.content));
			assert.ok(Array.isArray(result.content));
			const [content] = result.content;
			assert.equal(content.type, 'text');
			assert.equal(typeof content.text, 'string');
			return content.text as string;
		}

		try {
			await server.connect(serverTransport);
			await client.connect(clientTransport);
			assert.match(await call('list_threads', {}, true), /running/);
			assert.equal(requests.length, 0);
			executor['state'] = 'stopped';
			assert.deepEqual(JSON.parse(await call('list_threads')), {
				threads: [{ id: 1, name: 'main' }, { id: 2, name: 'worker' }]
			});
			assert.match(await call('get_thread_stack', { threadId: 99 }, true), /Thread not found/);
			const stack = JSON.parse(await call('get_thread_stack', { threadId: 2, startFrame: 1, levels: 1 }));
			const [{ frameId }] = stack.frames;
			assert.equal(stack.frames[0].name, 'workerLoop');
			assert.equal(stack.totalFrames, 3);
			assert.deepEqual(requests.at(-1), {
				command: 'stackTrace', args: { threadId: 2, startFrame: 1, levels: 1 }
			});
			const names = await call('list_variable_names', { frameId });
			assert.match(names, /jobCount/);
			assert.doesNotMatch(names, /\b17\b/);
			assert.match(await call('get_variables_values', { frameId, variableNames: ['jobCount'] }), /jobCount: 17/);
			assert.match(await call('evaluate_expression', { frameId, expression: 'jobCount' }), /frame 0/);
			assert.match(await call('evaluate_expression', { expression: 'jobCount' }), /frame 8/);
			assert.equal(executor['threadId'], 1);
			rejectVariables = true;
			assert.match(await call('get_variables_values', { frameId, variableNames: ['jobCount'] }, true), /Thread is unavailable/);
			executor['emitState']();
			const nextStack = JSON.parse(await call('get_thread_stack', { threadId: 2 }));
			assert.notEqual(nextStack.frames[0].frameId, frameId);
			const count = requests.length;
			assert.match(await call('evaluate_expression', { frameId, expression: 'jobCount' }, true), /fresh frameId/);
			assert.equal(requests.length, count);
		} finally {
			await client.close();
			await server.close();
		}
	});
});

suite('CLI explicit execution snapshots (#157)', () => {
	test('reports a stopped session with no selected thread as paused', async () => {
		const executor = new CliDebuggingExecutor();
		executor['state'] = 'stopped';
		executor['stopSequence'] = 1;
		const state = await executor.getCurrentDebugState();
		assert.equal(state.isPaused(), true);
		assert.equal(state.stopSequence, 1);
		assert.equal(state.frameId, null);
		assert.equal(state.threadId, null);
	});

	test('an empty stack preserves paused status and clears a previously cached frame', async () => {
		const executor = new CliDebuggingExecutor();
		executor['state'] = 'stopped';
		executor['stopSequence'] = 2;
		executor['threadId'] = 0;
		executor['frameId'] = 9;
		Object.defineProperty(executor, 'client', {
			value: {
				request: async (command: string, args: { threadId: number }) => {
					assert.equal(command, 'stackTrace');
					assert.equal(args.threadId, 0);
					return { stackFrames: [], totalFrames: 0 };
				}
			}
		});
		const state = await executor.getCurrentDebugState();
		assert.equal(state.paused, true);
		assert.equal(state.stopSequence, 2);
		assert.equal(state.frameId, null);
		assert.equal(executor.getActiveFrameId(), undefined);
	});

	test('running state never supplies a stale stopped frame', async () => {
		const executor = new CliDebuggingExecutor();
		executor['state'] = 'running';
		executor['stopSequence'] = 1;
		executor['frameId'] = 0;
		const state = await executor.getCurrentDebugState();
		assert.equal(state.sessionActive, true);
		assert.equal(state.paused, false);
		assert.equal(state.stopSequence, null);
		assert.equal(state.frameId, null);
		assert.equal(executor.getActiveFrameId(), undefined);
	});

	for (const transition of ['continued', 'terminated', 'restopped']) {
		test(`${transition} during stack lookup discards stale response frames`, async () => {
			const executor = new CliDebuggingExecutor();
			executor['state'] = 'stopped';
			executor['stopSequence'] = 1;
			executor['threadId'] = 0;
			Object.defineProperty(executor, 'client', {
				value: {
					request: async () => {
						executor['state'] = transition === 'terminated' ? 'terminated' : 'running';
						executor['emitState']();
						if (transition === 'restopped') {
							executor['state'] = 'stopped';
							executor['stopSequence']++;
							executor['emitState']();
						}
						return { stackFrames: [{ id: 0, name: 'main' }] };
					}
				}
			});
			const state = await executor.getCurrentDebugState();
			assert.equal(state.sessionActive, transition !== 'terminated');
			assert.equal(state.paused, transition === 'restopped');
			assert.equal(state.frameId, null);
			assert.equal(state.stopSequence, transition === 'restopped' ? 2 : null);
			assert.equal(executor.getActiveFrameId(), undefined);
		});
	}
});
