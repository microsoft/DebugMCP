// Copyright (c) Microsoft Corporation.

import { randomUUID } from 'node:crypto';

export interface IThreadStackQuery {
	threadId: number;
	startFrame?: number;
	levels?: number;
}

interface IInspectionContext {
	isCurrent(): boolean;
	request(command: string, args?: Record<string, unknown>): Promise<unknown>;
}

interface IAdapterFrame {
	id: number;
	name: string;
	source?: { path?: string; name?: string };
	line?: number;
	column?: number;
}

export class ThreadInspection {
	private context?: IInspectionContext;
	private readonly frameIds = new Map<number, string>();
	private readonly adapterIds = new Map<string, number>();

	public async listThreads(context: IInspectionContext) {
		const result = await this.request<{ threads?: { id: number; name?: string }[] }>(context, 'list threads', 'threads');
		assertCurrent(context);
		if (!Array.isArray(result?.threads)) {
			throw new Error('The debug adapter did not return a thread list.');
		}
		return { threads: result.threads.map(({ id, name }) => ({ id, name })) };
	}

	public async getThreadStack(context: IInspectionContext, { threadId, startFrame = 0, levels = 50 }: IThreadStackQuery) {
		const result = await this.request<{ stackFrames?: IAdapterFrame[]; totalFrames?: number }>(
			context, `read the stack for thread ${threadId}`, 'stackTrace', { threadId, startFrame, levels }
		);
		assertCurrent(context);
		if (!Array.isArray(result?.stackFrames)) {
			throw new Error(`The debug adapter did not return a stack for thread ${threadId}.`);
		}
		if (!this.context?.isCurrent()) {
			this.frameIds.clear();
			this.adapterIds.clear();
			this.context = context;
		}
		const frames = result.stackFrames.slice(0, levels).map(frame => {
			let frameId = this.frameIds.get(frame.id);
			if (frameId === undefined) {
				frameId = randomUUID();
				this.frameIds.set(frame.id, frameId);
				this.adapterIds.set(frameId, frame.id);
			}
			return {
				frameId,
				name: frame.name,
				source: frame.source?.path ?? frame.source?.name,
				line: frame.line || undefined,
				column: frame.column || undefined
			};
		});
		return { threadId, startFrame, frames, totalFrames: result.totalFrames };
	}

	public resolveFrame(frameId: string) {
		const context = this.context;
		const adapterId = this.adapterIds.get(frameId);
		if (!context?.isCurrent() || adapterId === undefined) {
			throw new Error(`Frame ${frameId} is unavailable. Pause execution and fetch a fresh frameId with get_thread_stack.`);
		}
		return { frameId: adapterId, assertCurrent: () => assertCurrent(context) };
	}

	private async request<T>(
		context: IInspectionContext, action: string, command: string, args?: Record<string, unknown>
	): Promise<T> {
		let result: unknown;
		try {
			result = await context.request(command, args);
		} catch (error) {
			assertCurrent(context);
			throw new Error(`Could not ${action}. The adapter may not support '${command}': ${error}`);
		}
		return result as T;
	}
}

function assertCurrent(context: IInspectionContext): void {
	if (!context.isCurrent()) {
		throw new Error('Debug execution or the active session changed. Pause execution and fetch a fresh thread stack.');
	}
}
