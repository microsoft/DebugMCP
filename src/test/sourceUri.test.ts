// Copyright (c) Microsoft Corporation.

import * as assert from 'assert';
import { isSourceUri, sourceFileName } from '../utils/sourceUri';

suite('Source URI handling', () => {
	test('does not mistake a Windows drive letter for a URI scheme', () => {
		assert.strictEqual(isSourceUri('C:\\workspace\\src\\main.ts'), false);
		assert.strictEqual(isSourceUri('al-preview://allang/app/Table/18/Customer.dal'), true);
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
