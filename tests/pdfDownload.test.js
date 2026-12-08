import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { downloadExtractedPdfs, downloadPdf } from '../src/utils/pdfDownload.js';

describe('downloadPdf', () => {
    it('clicks one PDF download and revokes its object URL', () => {
        const calls = [];
        const link = {
            click: () => calls.push('click'),
            remove: () => calls.push('remove'),
        };
        const documentRef = {
            body: { append: value => calls.push(['append', value]) },
            createElement: tag => {
                assert.equal(tag, 'a');
                return link;
            },
        };
        const urlApi = {
            createObjectURL: blob => {
                assert.equal(blob.type, 'application/pdf');
                return 'blob:pdfart-test';
            },
            revokeObjectURL: url => calls.push(['revoke', url]),
        };

        downloadPdf(new Uint8Array([1, 2, 3]), 'sample-unlocked.pdf', { documentRef, urlApi });

        assert.equal(link.href, 'blob:pdfart-test');
        assert.equal(link.download, 'sample-unlocked.pdf');
        assert.deepEqual(calls, [
            ['append', link],
            'click',
            'remove',
            ['revoke', 'blob:pdfart-test'],
        ]);
    });

    it('revokes the object URL even when the synthetic click fails', () => {
        const revoked = [];
        const documentRef = {
            body: { append: () => {} },
            createElement: () => ({ click: () => { throw new Error('blocked'); }, remove: () => {} }),
        };
        const urlApi = {
            createObjectURL: () => 'blob:must-revoke',
            revokeObjectURL: url => revoked.push(url),
        };

        assert.throws(
            () => downloadPdf(new Uint8Array([1]), 'sample.pdf', { documentRef, urlApi }),
            /blocked/,
        );
        assert.deepEqual(revoked, ['blob:must-revoke']);
    });
});

describe('downloadExtractedPdfs', () => {
    // Capture the browser download boundary while keeping real Blob and archive bytes.
    const captureDownload = () => {
        const links = [];
        const blobs = [];
        const revoked = [];
        const documentRef = {
            body: { append() {} },
            createElement() {
                return { click() { links.push(this); }, remove() { this.removed = true; } };
            },
        };
        const urlApi = {
            createObjectURL(blob) { blobs.push(blob); return 'blob:extract'; },
            revokeObjectURL(url) { revoked.push(url); },
        };
        return { links, blobs, revoked, options: { documentRef, urlApi } };
    };

    it('downloads a single result directly with the existing timestamped PDF name', async () => {
        const { links, blobs, revoked, options } = captureDownload();
        await downloadExtractedPdfs([Uint8Array.of(1, 2)], '자료.pdf', options);
        assert.equal(links.length, 1);
        assert.match(links[0].download, /^extracted-\d+\.pdf$/);
        assert.equal(blobs[0].type, 'application/pdf');
        assert.deepEqual(new Uint8Array(await blobs[0].arrayBuffer()), Uint8Array.of(1, 2));
        assert.ok(links[0].removed);
        assert.deepEqual(revoked, ['blob:extract']);
    });

    it('stores numbered results in order in one ZIP and cleans up its link', async () => {
        const { links, blobs, revoked, options } = captureDownload();
        const results = [Uint8Array.of(3, 5), Uint8Array.of(2, 8)];
        await downloadExtractedPdfs(results, '자료.최종.PDF', options);
        assert.equal(links.length, 1);
        assert.equal(links[0].download, '자료.최종-추출.zip');
        assert.equal(blobs[0].type, 'application/zip');
        const { unzipSync } = await import('fflate');
        const methods = [];
        const files = unzipSync(new Uint8Array(await blobs[0].arrayBuffer()), {
            filter(entry) { methods.push(entry.compression); return true; },
        });
        assert.deepEqual(Object.keys(files), ['자료.최종-01.pdf', '자료.최종-02.pdf']);
        assert.deepEqual(Object.values(files), results);
        assert.deepEqual(methods, [0, 0]);
        assert.ok(links[0].removed);
        assert.deepEqual(revoked, ['blob:extract']);
    });

    it('cancels a pending archive when its source changes', async () => {
        const { links, options } = captureDownload();
        const controller = new AbortController();
        const results = [Uint8Array.of(1), Uint8Array.of(2)];
        const pending = downloadExtractedPdfs(results, 'old.pdf', {
            ...options, signal: controller.signal,
        });
        controller.abort();
        await assert.rejects(pending, { name: 'AbortError' });
        assert.deepEqual(links, []);
    });
});
