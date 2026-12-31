// Copyright (c) Microsoft Corporation.

import * as vscode from 'vscode';
import { isSourceUri } from './sourceUri';

/** Preserve virtual-document schemes while retaining native path behavior. */
export function toSourceUri(source: string): vscode.Uri {
	return isSourceUri(source) ? vscode.Uri.parse(source, true) : vscode.Uri.file(source);
}

/**
 * The text DebugMCP reports for a source location and accepts back unchanged:
 * the native path for a file on disk, the canonical URI string for anything else.
 */
export function toSourceText(uri: vscode.Uri): string {
	return uri.scheme === 'file' ? uri.fsPath : uri.toString();
}
