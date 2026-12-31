// Copyright (c) Microsoft Corporation.

// Host-neutral helpers for source locations given as text. This module is also
// bundled into the standalone CLI, so it must not depend on the `vscode` module;
// conversions to and from `vscode.Uri` live in `vscodeSourceUri.ts`.

/**
 * True when a source location is a URI rather than a native filesystem path.
 *
 * The drive letter in a Windows path looks like a URI scheme, so explicitly
 * exclude drive-letter paths before applying the generic scheme check.
 */
export function isSourceUri(source: string): boolean {
	if (/^[a-zA-Z]:[\\/]/.test(source)) {
		return false;
	}
	return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(source);
}

/**
 * File name to display for a source location given as a native path or a URI
 * string. Percent-escapes in a URI are decoded, so `My%20Object.dal` reads as
 * `My Object.dal`.
 */
export function sourceFileName(source: string): string {
	if (!isSourceUri(source)) {
		return source.split(/[/\\]/).pop() ?? '';
	}
	const name = source.replace(/[?#].*$/, '').split('/').pop() ?? '';
	try {
		return decodeURIComponent(name);
	} catch {
		return name;
	}
}
