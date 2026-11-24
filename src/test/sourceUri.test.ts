// Copyright (c) Microsoft Corporation.

import * as assert from 'assert';
import * as path from 'path';
import { isSourceUri, sourceFileName } from '../utils/sourceUri';
import { toSourceText, toSourceUri } from '../utils/vscodeSourceUri';

suite('Source URI handling', () => {
	test('preserves an AL virtual .dal document URI', () => {
		const source = 'al-preview://AlLang/437dbf0e84ff417a965ded2bb9650972/Table/18/Customer.dal';
		const uri = toSourceUri(source);

		assert.strictEqual(isSourceUri(source), true);
		assert.strictEqual(uri.scheme, 'al-preview');
		assert.strictEqual(uri.authority, 'AlLang');
		assert.strictEqual(uri.path, '/437dbf0e84ff417a965ded2bb9650972/Table/18/Customer.dal');
		assert.strictEqual(
			uri.toString(),
			'al-preview://allang/437dbf0e84ff417a965ded2bb9650972/Table/18/Customer.dal'
		);
	});

	test('keeps native filesystem paths as file URIs', () => {
		const source = path.join(path.sep, 'workspace', 'src', 'main.ts');
		const uri = toSourceUri(source);

		assert.strictEqual(isSourceUri(source), false);
		assert.strictEqual(uri.scheme, 'file');
		assert.strictEqual(uri.fsPath, source);
	});

	test('does not mistake a Windows drive letter for a URI scheme', () => {
		assert.strictEqual(isSourceUri('C:\\workspace\\src\\main.ts'), false);
	});

	test('reports a file on disk by its native path and a virtual document by its URI', () => {
		const file = path.join(path.sep, 'workspace', 'src', 'main.ts');
		assert.strictEqual(toSourceText(toSourceUri(file)), file);
		assert.strictEqual(toSourceText(toSourceUri(`file://${file.split(path.sep).join('/')}`)), file);
		assert.strictEqual(
			toSourceText(toSourceUri('al-preview://AlLang/app/Codeunit/51000/EXW Warehouse Service.dal')),
			'al-preview://allang/app/Codeunit/51000/EXW%20Warehouse%20Service.dal'
		);
	});

	test('different spellings of one virtual-document URI have the same text', () => {
		const spellings = [
			'al-preview://AlLang/app/Codeunit/51000/EXW Warehouse Service.dal',
			'al-preview://allang/app/Codeunit/51000/EXW%20Warehouse%20Service.dal',
			'al-preview://allang/app/Codeunit/51000/EXW Warehouse%20Service.dal'
		];
		assert.strictEqual(new Set(spellings.map(spelling => toSourceText(toSourceUri(spelling)))).size, 1);
	});

	test('shows a readable file name for paths and URIs', () => {
		assert.strictEqual(sourceFileName('/workspace/src/main.ts'), 'main.ts');
		assert.strictEqual(sourceFileName('C:\\workspace\\src\\main.ts'), 'main.ts');
		assert.strictEqual(
			sourceFileName('al-preview://allang/app/Codeunit/51000/EXW%20Warehouse%20Service.dal'),
			'EXW Warehouse Service.dal'
		);
		assert.strictEqual(sourceFileName('debug:/generated/eval%20code.js?session=1&ref=7'), 'eval code.js');
		assert.strictEqual(sourceFileName('al-preview://allang/app/Table/18/100%.dal'), '100%.dal');
	});
});
