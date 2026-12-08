import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, before, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { build, preview } from 'vite';
import { launchChrome, runCleanupSteps, waitForCdpEvent } from '../scripts/performance/cdp.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const visualEvidenceDirectory = process.env.PDFART_VISUAL_EVIDENCE_DIR;
let browser;
let outputDirectory;
let emptyPdfPath;
let longNamePdfPath;
let hundredPagePdfPath;
let nonPdfPath;
let pdfPath;
let splitPdfPath;
let secondPdfPath;
let server;
let url;

before(async () => {
    outputDirectory = await mkdtemp(path.join(tmpdir(), 'pdfart-browser-'));
    const pdf = await PDFDocument.create();
    pdf.addPage([200, 200]);
    pdf.addPage([300, 200]);
    pdfPath = path.join(outputDirectory, 'fixture.pdf');
    const pdfBytes = await pdf.save();
    await writeFile(pdfPath, pdfBytes);
    emptyPdfPath = path.join(outputDirectory, 'empty.pdf');
    await writeFile(emptyPdfPath, new Uint8Array());
    longNamePdfPath = path.join(outputDirectory, `${'a'.repeat(180)}.pdf`);
    await writeFile(longNamePdfPath, pdfBytes);
    const hundredPagePdf = await PDFDocument.create();
    for (let page = 1; page <= 100; page++) hundredPagePdf.addPage([200 + page, 200]);
    hundredPagePdfPath = path.join(outputDirectory, '자료.pdf');
    await writeFile(hundredPagePdfPath, await hundredPagePdf.save());
    nonPdfPath = path.join(outputDirectory, 'not-a-pdf.pdf');
    await writeFile(nonPdfPath, 'private-file-marker-not-a-pdf');
    splitPdfPath = path.join(outputDirectory, 'split-fixture.pdf');
    await writeFile(splitPdfPath, pdfBytes);
    const secondPdf = await PDFDocument.create();
    secondPdf.addPage([400, 200]);
    secondPdfPath = path.join(outputDirectory, 'second.pdf');
    await writeFile(secondPdfPath, await secondPdf.save());

    await build({ root: projectRoot, logLevel: 'silent', build: { outDir: path.join(outputDirectory, 'dist') } });
    server = await preview({
        root: projectRoot,
        logLevel: 'silent',
        build: { outDir: path.join(outputDirectory, 'dist') },
        preview: { host: '127.0.0.1', port: 0 },
    });
    const address = server.httpServer.address();
    url = `http://127.0.0.1:${address.port}/`;
    browser = await launchChrome();
    await browser.send('Page.enable');
    await browser.send('Page.bringToFront');
    await browser.send('Network.enable');
    await browser.send('Network.setCacheDisabled', { cacheDisabled: true });
});

after(async () => {
    const cleanupTrace = (status, stage, error) => {
        if (process.env.PDFART_TEST_CLEANUP_DIAGNOSTICS !== '1') return;
        process.stderr.write(`${JSON.stringify({
            timestamp: new Date().toISOString(),
            status,
            stage,
            activeResources: process.getActiveResourcesInfo(),
            ...(error ? { error: error.stack ?? error.message } : {}),
        })}\n`);
    };
    const cleanupStage = async (stage, operation) => {
        cleanupTrace('START', stage);
        try {
            await operation();
            cleanupTrace('END', stage);
        } catch (error) {
            cleanupTrace('FAIL', stage, error);
            throw error;
        }
    };

    await runCleanupSteps([
        () => cleanupStage('browser.close', () => browser?.close()),
        () => cleanupStage('server.close', () => server?.close()),
        () => cleanupStage('output.rm', () => rm(outputDirectory, { recursive: true, force: true })),
    ]);
    cleanupTrace('END', 'after');
});

const navigate = async (address = url) => {
    const loaded = waitForCdpEvent(browser, 'Page.loadEventFired', { timeoutMs: 10000 });
    const navigation = browser.send('Page.navigate', { url: address });
    try {
        await Promise.all([navigation, loaded]);
    } finally {
        loaded.cancel(new Error('Page.navigate scope ended'));
    }
};

const upload = async (selector, files) => {
    const { root } = await browser.send('DOM.getDocument');
    const { nodeId } = await browser.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    assert.ok(nodeId, `Expected file input ${selector}`);
    await browser.send('DOM.setFileInputFiles', { nodeId, files: Array.isArray(files) ? files : [files] });
};

const clickButton = text => browser.evaluate(`
    [...document.querySelectorAll('button, nav a')].find(control => control.textContent.includes(${JSON.stringify(text)}))?.click()
`);

const pointAt = async selector => {
    const position = await browser.evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return null;
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    })()`);
    assert.ok(position, `Expected a pointer target for ${selector}`);
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
    return position;
};

const clickAt = async selector => {
    const position = await pointAt(selector);
    for (const type of ['mousePressed', 'mouseReleased']) {
        await browser.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...position });
    }
};

const assertEnlargedPreview = async (thumbnailSelector, expectedRatio) => {
    await browser.waitForExpression(`(() => {
        const popup = document.querySelector('dialog[open] :is(img, canvas)');
        const thumbnail = document.querySelector(${JSON.stringify(thumbnailSelector)});
        return popup && (popup.naturalWidth ?? popup.width) > thumbnail.naturalWidth && popup.clientWidth > thumbnail.clientWidth;
    })()`);
    const ratio = await browser.evaluate(`(() => {
        const image = document.querySelector('dialog[open] :is(img, canvas)');
        return (image.naturalWidth ?? image.width) / (image.naturalHeight ?? image.height);
    })()`);
    assert.ok(Math.abs(ratio - expectedRatio) < 0.01, `Expected image ratio ${expectedRatio}, saw ${ratio}`);
};

const setTextInput = value => browser.evaluate(`
    (() => {
        const input = document.querySelector('input[id^=split-range-]');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
    })()
`);

const setInputValue = (selector, value) => browser.evaluate(`
    (() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (!input) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
    })()
`);

const setViewport = async (width, height) => {
    const mobile = width < 768;
    await browser.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile,
    });
    await browser.send('Emulation.setEmulatedMedia', {
        features: [
            { name: 'hover', value: mobile ? 'none' : 'hover' },
            { name: 'pointer', value: mobile ? 'coarse' : 'fine' },
        ],
    });
};

const captureVisualEvidence = async (name) => {
    if (!visualEvidenceDirectory) return;
    await mkdir(visualEvidenceDirectory, { recursive: true });
    await browser.waitForExpression("document.getAnimations().every(animation => animation.playState !== 'running')");
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(visualEvidenceDirectory, `${name}.png`), Buffer.from(data, 'base64'));
};

const readStyleContract = () => browser.evaluate(`
    (() => {
        const heading = document.querySelector('h1');
        const tabList = heading.closest('div').querySelector('nav');
        const panels = [...document.querySelectorAll('main, body *')].filter(element =>
            element.classList?.contains('min-h-[500px]')
        );
        const previewSurface = panels[1]?.querySelector('.shadow-inner');
        const badge = panels[0]?.querySelector('.rounded-full.border');
        const style = element => element ? getComputedStyle(element) : null;
        const rect = element => element ? element.getBoundingClientRect().toJSON() : null;

        return {
            viewport: { width: innerWidth, height: innerHeight },
            body: { backgroundColor: style(document.querySelector('#root > div')).backgroundColor },
            tabs: {
                borderRadius: style(tabList).borderRadius,
                borderTopWidth: style(tabList).borderTopWidth,
                boxShadow: style(tabList).boxShadow,
                linkCursor: style(tabList.querySelector('a')).cursor,
            },
            panels: panels.map(panel => rect(panel)),
            previewSurface: {
                borderRadius: style(previewSurface).borderRadius,
                boxShadow: style(previewSurface).boxShadow,
            },
            badge: badge ? {
                borderColor: style(badge).borderColor,
                borderTopWidth: style(badge).borderTopWidth,
            } : null,
        };
    })()
`);

const waitForDownload = async (directory, extension = '.pdf') => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
        const files = await readdir(directory);
        const filename = files.find(name => name.endsWith(extension));
        if (filename && !files.some(name => name.endsWith('.crdownload'))) {
            const downloadedPath = path.join(directory, filename);
            // Chrome can reserve the final filename with a zero-byte file while the download starts.
            if ((await stat(downloadedPath)).size > 0) return downloadedPath;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Timed out waiting for a download');
};

const openSplit = async (file = hundredPagePdfPath) => {
    await navigate();
    await clickButton('추출 (Split)');
    await upload('input[type=file]:not([multiple])', file);
};

const ranges = () => browser.evaluate("[...document.querySelectorAll('input[id^=split-range-]')].map(input => input.value.trim())");
const focusRange = index => browser.evaluate(`document.querySelectorAll('input[id^=split-range-]')[${index}].focus()`);
const focusedRange = () => browser.evaluate("[...document.querySelectorAll('input[id^=split-range-]')].indexOf(document.activeElement)");
const assertSelectedThumbnails = async expected => {
    const selection = "[...document.querySelectorAll('button[aria-pressed=true] img')].map(image => image.alt)";
    await browser.waitForExpression(`${selection}.join(',') === ${JSON.stringify(expected.join(','))}`);
};

const pasteText = async text => {
    await browser.send('Browser.grantPermissions', {
        origin: new URL(url).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });
    await browser.send('Page.bringToFront');
    await browser.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`);
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86 });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', modifiers: 2, windowsVirtualKeyCode: 86 });
};

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const observeNextWorkerTermination = () => {
    let workerId;
    let resolveCreated;
    let resolveDestroyed;
    const created = new Promise(resolve => { resolveCreated = resolve; });
    const destroyed = new Promise(resolve => { resolveDestroyed = resolve; });
    const offCreated = browser.on('Target.targetCreated', ({ targetInfo }) => {
        if (workerId || targetInfo.type !== 'worker') return;
        workerId = targetInfo.targetId;
        resolveCreated(workerId);
    });
    const offDestroyed = browser.on('Target.targetDestroyed', ({ targetId }) => {
        if (targetId === workerId) resolveDestroyed(targetId);
    });
    return {
        created,
        destroyed,
        close: () => { offCreated(); offDestroyed(); },
    };
};

const releasePausedRequest = async request => {
    try {
        await browser.send('Fetch.failRequest', { requestId: request.requestId, errorReason: 'Aborted' });
    } catch {
        // Terminating the Worker may remove the paused request first.
    }
    await browser.send('Fetch.disable');
};

const within = async (promise, timeoutMs, message) => {
    let timer;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); }),
        ]);
    } finally {
        clearTimeout(timer);
    }
};

const readPdfJsRenderOracle = async bytes => {
    const normalizeRenderValue = value => {
        if (Array.isArray(value)) return value.map(normalizeRenderValue);
        if (ArrayBuffer.isView(value)) return [...value];
        if (typeof value === 'string') return value.replace(/g_d\d+_f/g, 'g_d*_f').replace(/^\d+R$/, '*R');
        return value;
    };
    const document = await getDocument({ data: new Uint8Array(bytes), disableWorker: true, useSystemFonts: true, verbosity: 0 }).promise;
    try {
        const page = await document.getPage(1);
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const [text, annotations, operators, outline, attachments, metadata] = await Promise.all([
            page.getTextContent(),
            page.getAnnotations(),
            page.getOperatorList(),
            document.getOutline(),
            document.getAttachments(),
            document.getMetadata(),
        ]);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        return {
            pages: document.numPages,
            text: text.items.map(item => item.str).filter(Boolean),
            annotations: annotations.map(annotation => ({
                subtype: annotation.subtype,
                url: annotation.url ?? null,
                fieldName: annotation.fieldName ?? null,
                fieldValue: annotation.fieldValue ?? null,
            })),
            operatorFunctions: [...operators.fnArray],
            operatorArguments: operators.argsArray.map(args => normalizeRenderValue(args ?? null)),
            outline: outline?.map(item => item.title) ?? [],
            attachments: Object.fromEntries(Object.entries(attachments ?? {}).map(([name, attachment]) => [
                name,
                sha256(attachment.content),
            ])),
            pageSize: [page.view[2] - page.view[0], page.view[3] - page.view[1]],
            rotationDegrees: page.rotate,
            title: metadata.info.Title,
            renderedPngSha256: createHash('sha256').update(canvas.toBuffer('image/png')).digest('hex'),
        };
    } finally {
        await document.destroy();
    }
};

it('completes repeated same-URL navigation without losing the load event', async () => {
    await navigate();
    await navigate();

    assert.equal(await browser.evaluate("document.readyState === 'complete' && document.querySelector('h1')?.textContent.includes('PDFart')"), true);
});

it('opens shared tab links and follows reload, back and forward navigation', async () => {
    const panels = {
        images: 'input[aria-label="PDF로 변환할 이미지"]',
        unlock: 'input[data-mode="unlock"]',
        split: 'input[aria-label="추출할 원본 PDF"]',
        merge: 'input[type="file"][multiple][accept=".pdf"]',
    };
    const hasPanel = tab => `Boolean(document.querySelector(${JSON.stringify(panels[tab])}))`;
    for (const tab of Object.keys(panels)) {
        await navigate(`${url}?tab=${tab}`);
        await browser.waitForExpression(hasPanel(tab));
        assert.equal(await browser.evaluate("document.querySelector('nav a[aria-current=page]').href"), `${url}?tab=${tab}`);
    }
    await navigate(`${url}?from=test&tab=unknown`);
    await browser.waitForExpression(hasPanel('merge'));
    await clickAt('nav a[href*="tab=images"]');
    await browser.waitForExpression(hasPanel('images'));
    const sharedUrl = await browser.evaluate('location.href');
    assert.equal(new URL(sharedUrl).searchParams.get('tab'), 'images');
    assert.equal(new URL(sharedUrl).searchParams.get('from'), 'test');
    await navigate(sharedUrl);
    await browser.waitForExpression(hasPanel('images'));
    await clickAt('nav a[href*="tab=split"]');
    await browser.waitForExpression(hasPanel('split'));
    await browser.evaluate('history.back()');
    await browser.waitForExpression(hasPanel('images'));
    await browser.evaluate('history.forward()');
    await browser.waitForExpression(hasPanel('split'));
});

it('does not request a PDF engine while the page is empty', async () => {
    const requests = [];
    const off = browser.on('Network.requestWillBeSent', ({ request }) => requests.push(request.url));
    await navigate();
    await new Promise(resolve => setTimeout(resolve, 200));
    off();

    assert.equal(requests.some(request => /pdf(?:Manager|Renderer|\.worker)/.test(request)), false, requests.join('\n'));
});

it('offers an isolated, accessible password-unlock panel without eager engine loading', async () => {
    await navigate();
    const requests = [];
    const unsubscribe = browser.on('Network.requestWillBeSent', ({ request }) => requests.push(request.url));
    try {
        await clickButton('비밀번호 해제');
        await upload('input[type=file][data-mode=unlock]', pdfPath);
        const state = await browser.evaluate(`(() => {
            const password = document.querySelector('input[type=password]');
            const file = document.querySelector('input[type=file][data-mode=unlock]');
            const toggle = [...document.querySelectorAll('button')].find(button => button.getAttribute('aria-label')?.includes('비밀번호'));
            return {
                password: password && { autocomplete: password.autocomplete, spellcheck: password.spellcheck },
                file: Boolean(file),
                toggle: Boolean(toggle),
                previewDisabled: document.body.textContent.includes('비밀번호 해제에서는 미리보기를 제공하지 않습니다'),
                horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            };
        })()`);
        assert.deepEqual(state, {
            password: { autocomplete: 'off', spellcheck: false },
            file: true,
            toggle: true,
            previewDisabled: true,
            horizontalOverflow: false,
        });
        assert.equal(requests.some(request => /qpdf|pdfUnlock|pdfManager|pdfRenderer|pdf\.worker/.test(request)), false, requests.join('\n'));
    } finally {
        unsubscribe();
    }
});

it('rejects a line break before a single-line password can be silently changed', async () => {
    await navigate();
    await clickButton('비밀번호 해제');
    await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf'));
    const accepted = await browser.evaluate(`(() => {
        const input = document.querySelector('#unlock-password');
        input.focus();
        const event = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', { value: { getData: () => 'first\\nsecond' } });
        return input.dispatchEvent(event);
    })()`);
    assert.equal(accepted, false);
    assert.equal(await browser.evaluate(`document.querySelector('[role=alert]')?.textContent.includes('줄바꿈')`), true);
    assert.equal(await browser.evaluate(`document.querySelector('#unlock-password').value`), '');
});

it('shows a preview loading failure and recovers its loading state', async () => {
    await browser.send('Network.setBlockedURLs', { urls: ['*pdfRenderer*'] });
    await navigate();
    await upload('input[type=file][multiple]', pdfPath);

    await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('미리보기')");
    assert.equal(await browser.evaluate("document.body.textContent.includes('미리보기 불러오는 중')"), false);
    await browser.send('Network.setBlockedURLs', { urls: [] });
});

it('recovers the preview in an open tab across a deployment and retains the file and ranges', async () => {
    const live = path.join(outputDirectory, 'dist');
    const manifestPath = path.join(live, 'preview-assets-v1.json');
    const originalManifest = await readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(originalManifest);
    const renderer = manifest['src/utils/pdfRenderer.js'];
    const originalFile = renderer.file;
    const nextFile = originalFile.replace('pdfRenderer-', 'pdfRenderer-next-');
    await navigate();
    await clickButton('추출 (Split)');
    const opened = await browser.evaluate('performance.timeOrigin');
    // Replace the deployed asset after the tab has loaded its original import URL.
    await rename(path.join(live, originalFile), path.join(live, nextFile));
    try {
        renderer.file = nextFile;
        await writeFile(manifestPath, JSON.stringify(manifest));
        await upload('input[type=file]:not([multiple])', splitPdfPath);
        await setTextInput('1|2');
        await browser.waitForExpression(`document.querySelector('img[alt="Page 2"]')?.naturalWidth > 0`);
        assert.equal(await browser.evaluate('performance.timeOrigin'), opened);
        assert.deepEqual(await ranges(), ['1', '2']);
        await assertSelectedThumbnails(['Page 2']);
        assert.equal(await browser.evaluate("document.body.innerText.includes('split-fixture.pdf')"), true);
        assert.equal(await browser.evaluate("performance.getEntriesByType('resource').some(entry => entry.name.includes('/pdfRenderer-next-'))"), true);
    } finally {
        await rename(path.join(live, nextFile), path.join(live, originalFile));
        await writeFile(manifestPath, originalManifest);
    }
});

it('renders merge and split previews after their first deferred engine load', async () => {
    await navigate();
    await upload('input[type=file][multiple]', pdfPath);
    await browser.waitForExpression("document.querySelector('img[alt=\"Preview 0\"]')?.src.startsWith('data:image/png')");

    await clickButton('추출 (Split)');
    await upload('input[type=file]:not([multiple])', splitPdfPath);
    try {
        await browser.waitForExpression("document.querySelector('img[alt=\"Page 2\"]')?.src.startsWith('data:image/png')");
    } catch (error) {
        error.message += `\nPage text: ${await browser.evaluate('document.body.textContent')}`;
        throw error;
    }
});

it('ignores a stale preview import failure after switching modes', async () => {
    await navigate();
    await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*pdfRenderer*', requestStage: 'Request' }] });
    const paused = new Promise(resolve => {
        const off = browser.on('Fetch.requestPaused', event => {
            off();
            resolve(event);
        });
    });
    await upload('input[type=file][multiple]', pdfPath);
    const request = await paused;
    await clickButton('추출 (Split)');
    await browser.send('Fetch.failRequest', { requestId: request.requestId, errorReason: 'Failed' });
    await browser.send('Fetch.disable');
    await new Promise(resolve => setTimeout(resolve, 200));

    assert.equal(await browser.evaluate("document.querySelector('[role=alert]')?.textContent ?? ''"), '');
    assert.equal(await browser.evaluate("document.body.textContent.includes('파일을 선택하면 페이지 미리보기가 표시됩니다.')"), true);
});

it('downloads merged and split PDFs through the deferred action engine', async () => {
    const downloadDirectory = path.join(outputDirectory, 'downloads');
    await mkdir(downloadDirectory);
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDirectory });

    await navigate();
    await upload('input[type=file][multiple]', [pdfPath, secondPdfPath]);
    await setInputValue('input[name=outputFilename]', '병합 결과.pdf');
    await clickButton('병합 다운로드');
    const mergedPath = await waitForDownload(downloadDirectory);
    assert.equal(path.basename(mergedPath), '병합 결과.pdf');
    const merged = await PDFDocument.load(await readFile(mergedPath));
    assert.deepEqual(merged.getPages().map(page => page.getWidth()), [200, 300, 400]);

    await rm(downloadDirectory, { recursive: true, force: true });
    await mkdir(downloadDirectory);
    await clickButton('추출 (Split)');
    await upload('input[type=file]:not([multiple])', splitPdfPath);
    await setTextInput('2');
    await setInputValue('input[name=outputFilename]', '선택한 쪽');
    await clickButton('추출 다운로드');
    const splitPath = await waitForDownload(downloadDirectory);
    assert.equal(path.basename(splitPath), '선택한 쪽.pdf');
    const split = await PDFDocument.load(await readFile(splitPath));
    assert.deepEqual(split.getPages().map(page => page.getWidth()), [300]);
});

it('saves images in live preview order as one named PDF', async () => {
    await setViewport(1280, 1000);
    const inputs = [];
    for (const [filename, mime, color, width, height] of [
        ['가로.png', 'image/png', 'red', 80, 40],
        ['세로.jpg', 'image/jpeg', 'blue', 40, 80],
        ['정사각.webp', 'image/webp', 'green', 60, 60],
    ]) {
        const canvas = createCanvas(width, height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
        const imagePath = path.join(outputDirectory, filename);
        await writeFile(imagePath, canvas.toBuffer(mime));
        inputs.push(imagePath);
    }
    await navigate();
    await clickButton('이미지 → PDF');
    const picker = 'input[aria-label="PDF로 변환할 이미지"]';
    await upload(picker, inputs.slice(0, 2));
    await upload(picker, inputs[2]);
    const list = 'ol[aria-label="이미지 순서"]';
    const order = () => browser.evaluate(`[...document.querySelectorAll('${list} img')].map(image => image.alt)`);
    await browser.waitForExpression(`document.querySelectorAll('${list} img').length === 3 && [...document.querySelectorAll('${list} img')].every(image => image.naturalWidth > 0)`);
    assert.deepEqual(await order(), ['가로.png', '세로.jpg', '정사각.webp']);
    const destination = await pointAt(`${list} img[alt="가로.png"]`);
    const source = await pointAt(`${list} img[alt="정사각.webp"]`);
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...source });
    for (const fraction of [0.1, 0.5, 0.95, 1]) {
        await browser.send('Input.dispatchMouseEvent', {
            type: 'mouseMoved', button: 'left', buttons: 1,
            x: source.x + fraction * (destination.x - source.x),
            y: source.y + fraction * (destination.y - source.y),
        });
    }
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...destination });
    assert.deepEqual(await order(), ['정사각.webp', '가로.png', '세로.jpg']);
    assert.equal(await browser.evaluate("Boolean(document.querySelector('dialog[open]'))"), false);
    await browser.evaluate("document.querySelector('button[aria-label=\"세로.jpg 앞으로 이동\"]').click()");
    assert.deepEqual(await order(), ['정사각.webp', '세로.jpg', '가로.png']);
    const directory = await mkdtemp(path.join(outputDirectory, 'image-download-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await setInputValue('input[name=outputFilename]', '앨범.pdf');
    await captureVisualEvidence('desktop-image-pdf');
    await clickButton('PDF 다운로드');
    const downloaded = await waitForDownload(directory);
    assert.equal(path.basename(downloaded), '앨범.pdf');
    const result = await getDocument({ data: new Uint8Array(await readFile(downloaded)), verbosity: 0 }).promise;
    try {
        assert.equal(result.numPages, 3);
        for (const [i, [ratio, rgb]] of [[1, [0, 128, 0]], [0.5, [0, 0, 255]], [2, [255, 0, 0]]].entries()) {
            const page = await result.getPage(i + 1);
            const viewport = page.getViewport({ scale: 1 });
            assert.equal(viewport.width / viewport.height, ratio);
            const ctx = createCanvas(viewport.width, viewport.height).getContext('2d');
            await page.render({ canvasContext: ctx, viewport }).promise;
            const pixel = ctx.getImageData(viewport.width / 2, viewport.height / 2, 1, 1).data;
            assert.ok(rgb.every((v, channel) => Math.abs(pixel[channel] - v) <= 5), `page ${i + 1}: ${pixel}`);
        }
    } finally {
        await result.destroy();
    }
});

it('renames and numbers images, then exports a stable numeric name sort', async () => {
    await navigate();
    await clickButton('이미지 → PDF');
    const files = [];
    for (const width of [11, 12, 13, 14]) {
        const file = path.join(outputDirectory, `source-${width}.png`);
        await writeFile(file, createCanvas(width, 20).toBuffer('image/png'));
        files.push(file);
    }
    await upload('input[aria-label="PDF로 변환할 이미지"]', files);
    await browser.waitForExpression("document.querySelectorAll('ol[aria-label=\"이미지 순서\"] img').length === 4 && !document.querySelector('[role=status]')");
    const names = () => browser.evaluate("[...document.querySelectorAll('ol li img')].map(img => img.alt)");
    await clickButton('번호로 이름 변경');
    assert.deepEqual(await names(), ['1', '2', '3', '4']);
    const field = page => `input[aria-label="${page}페이지 이미지 이름"]`;
    await clickAt(field(1));
    await setInputValue(field(1), '  ');
    await browser.evaluate('document.activeElement.blur()');
    assert.equal((await names())[0], 'source-11.png');
    for (const [i, label] of ['사진 10', '사진 2', '사진 1', '사진 2'].entries()) {
        await setInputValue(field(i + 1), label);
    }
    await clickButton('이름순 정렬');
    assert.deepEqual(await names(), ['사진 1', '사진 2', '사진 2', '사진 10']);
    await clickAt('button[aria-label="사진 1 확대"]');
    await browser.waitForExpression("document.querySelector('dialog[open] h2')?.textContent === '사진 1'");
    await clickAt('dialog[open] button[aria-label="닫기"]');
    const directory = await mkdtemp(path.join(outputDirectory, 'image-name-sort-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await clickButton('PDF 다운로드');
    const pdf = await PDFDocument.load(await readFile(await waitForDownload(directory)));
    assert.deepEqual(pdf.getPages().map(page => page.getWidth()), [13, 12, 14, 11]);
});

it('auto-scrolls the image list during a held drag from last to first and back', async () => {
    await setViewport(1280, 800);
    await navigate();
    await clickButton('이미지 → PDF');
    const files = [];
    const png = createCanvas(12, 12).toBuffer('image/png');
    for (let i = 1; i <= 10; i++) {
        const file = path.join(outputDirectory, `drag-${i}.png`);
        await writeFile(file, png);
        files.push(file);
    }
    await upload('input[aria-label="PDF로 변환할 이미지"]', files);
    const list = 'ol[aria-label="이미지 순서"]';
    const node = `document.querySelector('${list}')`;
    await browser.waitForExpression(`${node}?.children.length === 10`);
    await browser.evaluate(`${node}.scrollIntoView({ block: 'center' }); ${node}.scrollTop = ${node}.scrollHeight`);
    const initialOrder = files.map(file => path.basename(file));
    for (const toTop of [true, false]) {
        const source = await pointAt(`${list} img[alt="drag-10.png"]`);
        const destination = await browser.evaluate(`(() => {
            const list = ${node};
            const edge = list.getBoundingClientRect();
            const card = list.${toTop ? 'firstElementChild' : 'lastElementChild'}.getBoundingClientRect();
            return { x: card.left + card.width / 2, y: ${toTop ? 'edge.top + 36' : 'edge.bottom - 36'} };
        })()`);
        assert.ok(await browser.evaluate(`${node}.scrollHeight - ${node}.clientHeight > 200`));
        await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...source });
        try {
            for (const fraction of [0.1, 0.5, 1]) {
                await browser.send('Input.dispatchMouseEvent', {
                    type: 'mouseMoved', button: 'left', buttons: 1,
                    x: source.x + fraction * (destination.x - source.x),
                    y: source.y + fraction * (destination.y - source.y),
                });
            }
            await browser.waitForExpression(toTop ? `${node}.scrollTop <= 1`
                : `${node}.scrollHeight - ${node}.clientHeight - ${node}.scrollTop <= 1`);
        } finally {
            await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...destination });
        }
        const order = await browser.evaluate(`[...${node}.querySelectorAll('img')].map(image => image.alt)`);
        assert.deepEqual(order, toTop ? ['drag-10.png', ...initialOrder.slice(0, -1)] : initialOrder);
        assert.equal(await browser.evaluate("Boolean(document.querySelector('dialog[open]'))"), false);
    }
});

it('decodes a real HEIC locally and preserves full-resolution colors in the PDF', async () => {
    await navigate();
    await clickButton('이미지 → PDF');
    const fixture = path.join(projectRoot, 'tests', 'fixtures', 'two-colors.heic');
    await upload('input[aria-label="PDF로 변환할 이미지"]', fixture);
    await browser.waitForExpression("document.querySelector('ol img')?.naturalWidth > 0 || document.querySelector('[role=alert]')");
    assert.equal(await browser.evaluate("document.querySelector('[role=alert]')?.textContent ?? ''"), '');
    assert.equal(await browser.evaluate("document.querySelector('ol img').naturalWidth"), 320);
    await clickAt('button[aria-label="two-colors.heic 확대"]');
    await assertEnlargedPreview('ol img', 640 / 360);
    assert.equal(await browser.evaluate("document.querySelector('dialog[open] canvas').width"), 640);
    await clickAt('dialog[open] button[aria-label="닫기"]');
    const directory = await mkdtemp(path.join(outputDirectory, 'heic-download-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await clickButton('PDF 다운로드');
    const result = await getDocument({ data: new Uint8Array(await readFile(await waitForDownload(directory))), verbosity: 0 }).promise;
    try {
        assert.equal(result.numPages, 1);
        const page = await result.getPage(1);
        assert.deepEqual(page.view, [0, 0, 640, 360]);
        const canvas = createCanvas(640, 360);
        const context = canvas.getContext('2d');
        await page.render({ canvasContext: context, viewport: page.getViewport({ scale: 1 }) }).promise;
        for (const [x, rgb] of [[160, [240, 20, 30]], [480, [10, 80, 240]]]) {
            const actual = context.getImageData(x, 180, 1, 1).data;
            assert.ok(rgb.every((value, channel) => Math.abs(value - actual[channel]) < 10), `unexpected HEIC pixel ${actual}`);
        }
    } finally {
        await result.destroy();
    }
});

it('accepts a new mobile image drop immediately after cancelling a pending import', async () => {
    await setViewport(390, 844);
    try {
        await navigate();
        await clickButton('이미지 → PDF');
        await browser.evaluate(`(async () => {
            const canvas = document.createElement('canvas');
            canvas.width = 40;
            canvas.height = 20;
            const blob = await new Promise(resolve => canvas.toBlob(resolve));
            const decode = window.createImageBitmap.bind(window);
            window.createImageBitmap = async (file, ...args) => {
                if (file.name === '대기.png') await new Promise(resolve => { window.finishDecode = resolve; });
                return decode(file, ...args);
            };
            window.dropImages = names => {
                const dataTransfer = new DataTransfer();
                for (const name of names) dataTransfer.items.add(new File([name.endsWith('.png') ? blob : 'invalid'], name));
                document.querySelector('input[type=file]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
            };
            window.dropImages(['대기.png']);
        })()`);
        await browser.waitForExpression("typeof window.finishDecode === 'function'");
        await clickButton('취소');
        await browser.evaluate("window.dropImages(['미지원.txt', '새 이미지.png'])");
        await browser.evaluate('window.finishDecode()');
        await browser.waitForExpression("document.querySelector('img[alt=\"새 이미지.png\"]')?.naturalWidth > 0");
        assert.equal(await browser.evaluate("document.querySelectorAll('ol[aria-label=\"이미지 순서\"] li').length"), 1);
        assert.match(await browser.evaluate("document.querySelector('[role=alert]').textContent"), /미지원\.txt/);
        assert.equal(await browser.evaluate('document.documentElement.scrollWidth > innerWidth'), false);
        await captureVisualEvidence('mobile-image-pdf');
        const directory = await mkdtemp(path.join(outputDirectory, 'image-default-'));
        await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
        await clickButton('PDF 다운로드');
        assert.equal(path.basename(await waitForDownload(directory)), '이미지.pdf');
        await browser.evaluate("document.querySelector('button[aria-label=\"새 이미지.png 삭제\"]').click()");
        assert.equal(await browser.evaluate("Boolean(document.querySelector('ol[aria-label=\"이미지 순서\"]'))"), false);
    } finally {
        await setViewport(1280, 1000);
    }
});

it('splits a typed pipe and inserts pasted ranges at the active file', async () => {
    await openSplit();
    await focusRange(0);
    await browser.send('Input.insertText', { text: '1' });
    await browser.send('Input.insertText', { text: '|' });
    assert.deepEqual(await ranges(), ['1', '']);
    assert.equal(await focusedRange(), 1);
    await clickButton('파일 추가');
    assert.equal(await focusedRange(), 2);
    await browser.send('Input.insertText', { text: '9' });
    await focusRange(1);
    await pasteText('4|7');
    await browser.waitForExpression("document.querySelectorAll('input[id^=split-range-]').length === 4");
    assert.deepEqual(await ranges(), ['1', '4', '7', '9']);
    assert.equal(await focusedRange(), 2);
    await browser.evaluate(`document.querySelector('[aria-label="파일 1 삭제"]').click()`);
    assert.deepEqual(await ranges(), ['4', '7', '9']);
    await browser.waitForExpression("document.body.innerText.includes('파일 2 미리보기')");
    await browser.evaluate(`document.querySelector('[aria-label="파일 2 삭제"]').click()`);
    assert.deepEqual(await ranges(), ['4', '9']);
    assert.equal(await focusedRange(), 1);
    await browser.evaluate(`document.querySelector('[aria-label="파일 2 삭제"]').click()`);
    assert.deepEqual(await ranges(), ['4']);
    assert.equal(await focusedRange(), 0);
    await setTextInput('19');
    await browser.evaluate('document.activeElement.setSelectionRange(1, 1)');
    await browser.send('Input.insertText', { text: '|' });
    assert.deepEqual(await ranges(), ['1', '9']);
    await browser.send('Input.insertText', { text: '2' });
    assert.deepEqual(await ranges(), ['1', '29']);
});

it('keeps the thumbnail selection synchronized with only the active file', async () => {
    await openSplit(splitPdfPath);
    await setTextInput('1|2');
    await browser.waitForExpression(`document.querySelector('img[alt="Page 2"]')?.complete`);
    await assertSelectedThumbnails(['Page 2']);
    await focusRange(0);
    await assertSelectedThumbnails(['Page 1']);
    const pageButton = `document.querySelector('img[alt="Page 2"]').closest('button')`;
    await browser.evaluate(`${pageButton}.focus()`);
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await assertSelectedThumbnails(['Page 1', 'Page 2']);
    const afterAdding = await ranges();
    assert.equal(afterAdding[1], '2');
    await browser.evaluate(`${pageButton}.click()`);
    assert.deepEqual(await ranges(), afterAdding);
    await setTextInput('1');
    await assertSelectedThumbnails(['Page 1']);
    await focusRange(1);
    await assertSelectedThumbnails(['Page 2']);
});

it('focuses the first invalid output and downloads nothing for empty or out-of-range files', async () => {
    const directory = await mkdtemp(path.join(outputDirectory, 'invalid-split-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    for (const [input, count] of [['1||3', 3], ['1|', 2], ['1|101', 2]]) {
        await openSplit(splitPdfPath);
        await setTextInput(input);
        await clickButton(`PDF ${count}개 추출 (ZIP)`);
        await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('파일 2')");
        assert.equal(await focusedRange(), 1);
        assert.match(await browser.evaluate("document.querySelector('[role=alert]').textContent"), /유효한 페이지/);
        assert.deepEqual(await readdir(directory), []);
    }
});

it('validates typed ranges against the source and extracts after the preview engine fails', async () => {
    const directory = await mkdtemp(path.join(outputDirectory, 'no-split-preview-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await browser.send('Network.setBlockedURLs', { urls: ['*pdfRenderer*'] });
    try {
        await openSplit(splitPdfPath);
        await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('미리보기')");
        await setTextInput('1|3');
        await clickButton('PDF 2개 추출 (ZIP)');
        await browser.waitForExpression("[...document.querySelectorAll('[role=alert]')].some(alert => alert.textContent.includes('파일 2'))");
        assert.equal(await focusedRange(), 1);
        assert.deepEqual(await readdir(directory), []);
        await browser.evaluate(`document.querySelector('[aria-label="파일 2 삭제"]').click()`);
        await setTextInput('2');
        await clickButton('추출 다운로드');
        const result = await PDFDocument.load(await readFile(await waitForDownload(directory)));
        assert.deepEqual(result.getPages().map(page => page.getWidth()), [300]);
    } finally {
        await browser.send('Network.setBlockedURLs', { urls: [] });
    }
});

it('resets output ranges when replacing the source by picker or drop', async () => {
    await openSplit();
    await setTextInput('1|2');
    assert.deepEqual(await ranges(), ['1', '2']);
    await upload('input[type=file]:not([multiple])', splitPdfPath);
    assert.deepEqual(await ranges(), ['']);
    await setTextInput('2|1');
    const replacement = (await readFile(secondPdfPath)).toString('base64');
    await browser.evaluate(`(() => {
        const transfer = new DataTransfer();
        const bytes = Uint8Array.from(atob(${JSON.stringify(replacement)}), character => character.charCodeAt(0));
        transfer.items.add(new File([bytes], 'dropped.pdf', { type: 'application/pdf' }));
        document.querySelector('input[type=file]').dispatchEvent(new DragEvent('drop', {
            bubbles: true, cancelable: true, dataTransfer: transfer,
        }));
    })()`);
    assert.deepEqual(await ranges(), ['']);
    assert.equal(await browser.evaluate("document.body.innerText.includes('dropped.pdf')"), true);
    await browser.waitForExpression(`document.querySelector('img[alt="Page 1"]')?.complete`);
    await assertSelectedThumbnails([]);
});

it('downloads one ZIP with the two named PDFs and their requested source pages in order', async () => {
    await openSplit();
    const directory = await mkdtemp(path.join(outputDirectory, 'split-zip-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await focusRange(0);
    await pasteText('1-3, 5-10 | 1-3, 11-13');
    await browser.waitForExpression("document.querySelectorAll('input[id^=split-range-]').length === 2");
    assert.deepEqual(await ranges(), ['1-3, 5-10', '1-3, 11-13']);
    await clickButton('PDF 2개 추출 (ZIP)');
    const archivePath = await waitForDownload(directory, '.zip');
    assert.deepEqual(await readdir(directory), ['자료-추출.zip']);
    const { unzipSync } = await import('fflate');
    const entries = unzipSync(await readFile(archivePath));
    assert.deepEqual(Object.keys(entries), ['자료-01.pdf', '자료-02.pdf']);
    const sourcePageNumbers = async bytes => (await PDFDocument.load(bytes)).getPages().map(page => page.getWidth() - 200);
    assert.deepEqual(await sourcePageNumbers(entries['자료-01.pdf']), [1, 2, 3, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(await sourcePageNumbers(entries['자료-02.pdf']), [1, 2, 3, 11, 12, 13]);
});

it('uses the chosen extraction name for the archive and numbered entries', async () => {
    await openSplit(splitPdfPath);
    await browser.evaluate("document.querySelector('input[name=outputFilename]').focus()");
    await setInputValue('input[name=outputFilename]', '워크숍.pdf');
    await focusRange(0);
    await setTextInput('2|1');
    assert.equal(await browser.evaluate("document.querySelector('input[name=outputFilename]').value"), '워크숍');
    const directory = await mkdtemp(path.join(outputDirectory, 'named-split-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await clickButton('PDF 2개 추출 (ZIP)');
    const archive = await waitForDownload(directory, '.zip');
    assert.equal(path.basename(archive), '워크숍.zip');
    const { unzipSync } = await import('fflate');
    assert.deepEqual(Object.keys(unzipSync(await readFile(archive))), ['워크숍-01.pdf', '워크숍-02.pdf']);
});

it('scrolls to the final preview page on mobile and extracts the selected range', async () => {
    await setViewport(390, 844);
    try {
        await openSplit();
        await browser.waitForExpression(`document.querySelector('img[alt="Page 1"]')?.complete`);
        const viewport = "document.querySelector('[aria-label=\"페이지 미리보기 목록\"]')";
        assert.ok(await browser.evaluate(`${viewport}?.scrollHeight > ${viewport}?.clientHeight`));
        const windowOffset = await browser.evaluate('window.scrollY');
        await browser.evaluate(`${viewport}.scrollTop = ${viewport}.scrollHeight`);
        await browser.waitForExpression(`document.querySelector('img[alt="Page 100"]')?.complete`);
        assert.equal(await browser.evaluate('window.scrollY'), windowOffset);
        assert.equal(await browser.evaluate("Boolean(document.querySelector('img[alt=\"Page 1\"]'))"), false);
        await setTextInput('90-100');
        assert.match(await browser.evaluate('document.body.innerText'), /11페이지/);
        assert.equal(await browser.evaluate("document.querySelector('img[alt=\"Page 100\"]').closest('button').getAttribute('aria-pressed')"), 'true');
        await clickButton('파일 추가');
        assert.equal(await focusedRange(), 1);
        assert.match(await browser.evaluate('document.body.innerText'), /파일 2 미리보기/);
        assert.match(await browser.evaluate('document.body.innerText'), /PDF 2개 추출 \(ZIP\)/);
        assert.equal(await browser.evaluate('document.documentElement.scrollWidth > document.documentElement.clientWidth'), false);
        await browser.evaluate(`document.querySelector('[aria-label="파일 2 삭제"]').click()`);
        const directory = await mkdtemp(path.join(outputDirectory, 'beyond-thumbnails-'));
        await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
        await clickButton('추출 다운로드');
        const result = await PDFDocument.load(await readFile(await waitForDownload(directory)));
        assert.deepEqual(result.getPages().map(page => page.getWidth() - 200), [90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100]);
    } finally {
        await setViewport(1280, 1000);
    }
});

it('zooms the last extraction page without adding it to the active range', async () => {
    await setViewport(1280, 1000);
    await openSplit();
    const firstPage = 'button[data-page="1"]';
    await browser.waitForExpression(`document.querySelector('${firstPage} img')?.naturalWidth > 0`);
    await clickAt(firstPage);
    assert.deepEqual(await ranges(), ['1']);

    await setInputValue('input[aria-label="이동할 페이지"]', '100');
    await clickButton('페이지 이동');
    const lastPage = 'button[data-page="100"]';
    await browser.waitForExpression(`document.querySelector('${lastPage} img')?.naturalWidth > 0`);
    const zoomButton = 'button[aria-label="100페이지 확대 보기"]';
    assert.ok(await browser.evaluate(`Boolean(document.querySelector('${zoomButton}'))`), 'Expected a separate zoom action on page 100');
    await browser.evaluate('document.activeElement.blur()');
    await pointAt('h1');
    if (await browser.evaluate("matchMedia('(hover: hover) and (pointer: fine)').matches")) {
        await browser.waitForExpression(`getComputedStyle(document.querySelector('${zoomButton}')).opacity === '0'`);
    }
    await pointAt(lastPage);
    await browser.waitForExpression(`Number(getComputedStyle(document.querySelector('${zoomButton}')).opacity) > 0.9`);
    await clickAt(zoomButton);
    await assertEnlargedPreview(`${lastPage} img`, 1.5);
    assert.deepEqual(await ranges(), ['1']);
    for (const type of ['keyDown', 'keyUp']) {
        await browser.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    await browser.waitForExpression("!document.querySelector('dialog[open]')");
    assert.ok(await browser.evaluate(`document.activeElement.matches('${zoomButton}')`));
    await clickAt(lastPage);
    assert.deepEqual(await ranges(), ['1, 100']);
});

for (const mode of ['merge', 'image']) {
    it(`zooms the selected ${mode} preview from its portrait card`, async () => {
        await setViewport(1280, 1000);
        await navigate();
        const filename = mode === 'merge' ? 'second.pdf' : 'red-first-frame.png';
        const thumbnail = mode === 'merge' ? 'img[alt="Preview 1"]' : 'img[alt="red-first-frame.png"]';
        if (mode === 'merge') {
            await upload('input[type=file][multiple]', [pdfPath, secondPdfPath]);
        } else {
            await clickButton('이미지 → PDF');
            await upload('input[aria-label="PDF로 변환할 이미지"]', path.join(projectRoot, 'tests/fixtures', filename));
        }
        await browser.waitForExpression(`document.querySelector('${thumbnail}')?.naturalWidth > 0`);
        const button = `button[aria-label="${filename} 확대"]`;
        await pointAt(thumbnail);
        await clickAt(button);
        await assertEnlargedPreview(thumbnail, 2);
        if (mode === 'image') {
            // The APNG turns blue after 10 ms and plays only once. The PDF keeps its red first frame.
            await new Promise(resolve => setTimeout(resolve, 150));
            const clip = await browser.evaluate(`(() => {
                const rect = document.querySelector('dialog[open] :is(img, canvas)').getBoundingClientRect();
                return { x: Math.floor(scrollX + rect.left + rect.width / 2), y: Math.floor(scrollY + rect.top + rect.height / 2), width: 1, height: 1, scale: 1 };
            })()`);
            const { data } = await browser.send('Page.captureScreenshot', { format: 'png', clip });
            const context = createCanvas(1, 1).getContext('2d');
            context.drawImage(await loadImage(Buffer.from(data, 'base64')), 0, 0);
            assert.deepEqual([...context.getImageData(0, 0, 1, 1).data], [255, 0, 0, 255], 'Expected the PDF first frame in the zoom preview');
        }
        await clickAt('dialog[open] button[aria-label="닫기"]');
        await browser.waitForExpression("!document.querySelector('dialog[open]')");
        assert.ok(await browser.evaluate(`(() => {
            const rect = document.querySelector('${thumbnail}').closest('.preview-sheet')?.getBoundingClientRect();
            return rect && rect.height > rect.width;
        })()`), 'Expected a portrait frame around the landscape preview');
    });
}

it('jumps directly across a thousand pages with a bounded thumbnail list and preserves selections', async () => {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 1000; i++) pdf.addPage([200, 300]);
    const largePath = path.join(outputDirectory, 'thousand.pdf');
    await writeFile(largePath, await pdf.save());
    await openSplit(largePath);
    const jump = async page => {
        await setInputValue('input[aria-label="이동할 페이지"]', String(page));
        await clickButton('페이지 이동');
        await browser.waitForExpression(`document.querySelector('img[alt="Page ${page}"]')?.complete`);
    };
    await browser.waitForExpression(`document.querySelector('img[alt="Page 1"]')?.complete`);
    await browser.evaluate(`(() => {
        window.thumbnailRenders = 0;
        const encode = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = function (...args) {
            window.thumbnailRenders++;
            return encode.apply(this, args);
        };
    })()`);
    await jump(1000);
    assert.ok(await browser.evaluate('window.thumbnailRenders < 60'));
    assert.ok(await browser.evaluate("document.querySelectorAll('button[aria-pressed]').length < 60"));
    await browser.evaluate("document.querySelector('button[aria-label=\"1000페이지\"]').click()");
    assert.deepEqual(await ranges(), ['1000']);
    await jump(1);
    assert.equal(await browser.evaluate("Boolean(document.querySelector('button[aria-label=\"1000페이지\"]'))"), false);
    await jump(1000);
    assert.equal(await browser.evaluate("document.querySelector('button[aria-label=\"1000페이지\"]').getAttribute('aria-pressed')"), 'true');
});

it('rejects a wrong password, clears it, then downloads a real unencrypted preserved PDF on retry', async () => {
    await navigate();
    const downloadDirectory = await mkdtemp(path.join(outputDirectory, 'unlock-download-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDirectory });
    await clickButton('비밀번호 해제');
    const sourcePath = path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf');
    const sourceBefore = await readFile(sourcePath);
    const manifest = JSON.parse(await readFile(path.join(projectRoot, 'tests/fixtures/unlock/manifest.json'), 'utf8'));
    assert.equal(sha256(sourceBefore), manifest.fixtures['aes128.pdf'].sha256);
    await upload('input[type=file][data-mode=unlock]', sourcePath);

    await setInputValue('#unlock-password', 'wrong-public-password');
    await clickButton('비밀번호 해제 다운로드');
    await browser.waitForExpression(`document.body.textContent.includes('비밀번호가 올바르지 않습니다')`, 10000);
    assert.equal(await browser.evaluate(`document.querySelector('#unlock-password').value`), '');
    assert.deepEqual(await readdir(downloadDirectory), []);

    await setInputValue('#unlock-password', 'public-AES128-pass');
    await setInputValue('input[name=outputFilename]', '열린 문서');
    await clickButton('비밀번호 해제 다운로드');
    const downloadedPath = await waitForDownload(downloadDirectory);
    assert.equal(path.basename(downloadedPath), '열린 문서.pdf');
    const unlocked = await PDFDocument.load(await readFile(downloadedPath));
    assert.equal(unlocked.isEncrypted, false);
    assert.equal(unlocked.getPageCount(), 1);
    assert.equal(unlocked.getTitle(), 'PDFart synthetic unlock fidelity fixture');
    assert.equal(unlocked.getForm().getTextField('synthetic.name').getText(), 'fixture-value');
    assert.deepEqual(unlocked.getPages().map(page => [page.getWidth(), page.getHeight(), page.getRotation().angle]), [
        [...manifest.expectedContent.pageSize, manifest.expectedContent.rotationDegrees],
    ]);
    const [plainOracle, unlockedOracle] = await Promise.all([
        readPdfJsRenderOracle(await readFile(path.join(projectRoot, 'tests/fixtures/unlock/complex-plain.pdf'))),
        readPdfJsRenderOracle(await readFile(downloadedPath)),
    ]);
    assert.deepEqual(unlockedOracle, plainOracle, 'PDF.js must produce the same complete render command/content oracle');
    assert.deepEqual(unlockedOracle.attachments, {
        [manifest.expectedContent.attachment.name]: manifest.expectedContent.attachment.sha256,
    });
    assert.deepEqual(unlockedOracle.pageSize, manifest.expectedContent.pageSize);
    assert.equal(unlockedOracle.rotationDegrees, manifest.expectedContent.rotationDegrees);
    assert.equal(sha256(await readFile(sourcePath)), sha256(sourceBefore), 'the selected source file must remain byte-identical');
    assert.equal(await browser.evaluate(`document.querySelector('#unlock-password').value`), '');
});

it('terminates a cancelled real Worker, produces no late download, and recovers on the next job', async () => {
    await navigate();
    const directory = await mkdtemp(path.join(outputDirectory, 'unlock-cancel-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await clickButton('비밀번호 해제');
    await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes256-r6.pdf'));
    await setInputValue('#unlock-password', 'public-R6-pass');
    await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*qpdf-core*.wasm*', requestStage: 'Request' }] });
    const paused = new Promise(resolve => {
        const off = browser.on('Fetch.requestPaused', event => { off(); resolve(event); });
    });
    await clickButton('비밀번호 해제 다운로드');
    const request = await paused;
    await clickButton('취소');
    try {
        await browser.send('Fetch.failRequest', { requestId: request.requestId, errorReason: 'Aborted' });
    } catch {
        // Terminating the Worker may remove the paused request before CDP releases it.
    }
    await browser.send('Fetch.disable');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.deepEqual(await readdir(directory), []);
    assert.equal(await browser.evaluate(`document.querySelector('#unlock-password').value`), '');

    await setInputValue('#unlock-password', 'public-R6-pass');
    await clickButton('비밀번호 해제 다운로드');
    const downloadedPath = await waitForDownload(directory);
    assert.equal((await PDFDocument.load(await readFile(downloadedPath))).isEncrypted, false);
});

it('terminates a paused real Worker on tab switch, suppresses late effects, and completes the next job', async () => {
    await navigate();
    const directory = await mkdtemp(path.join(outputDirectory, 'unlock-tab-switch-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await browser.send('Target.setDiscoverTargets', { discover: true });
    const lifecycle = observeNextWorkerTermination();
    try {
        await clickButton('비밀번호 해제');
        await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes256-r6.pdf'));
        await setInputValue('#unlock-password', 'public-R6-pass');
        await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*qpdf-core*.wasm*', requestStage: 'Request' }] });
        const paused = new Promise(resolve => {
            const off = browser.on('Fetch.requestPaused', event => { off(); resolve(event); });
        });
        await clickButton('비밀번호 해제 다운로드');
        const [request] = await Promise.all([paused, lifecycle.created]);
        await clickButton('병합 (Merge)');
        await within(lifecycle.destroyed, 2000, 'tab switch did not terminate the paused Worker');
        await releasePausedRequest(request);
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.deepEqual(await readdir(directory), []);
        assert.equal(await browser.evaluate("document.querySelector('[role=alert]')?.textContent ?? ''"), '');
        assert.equal(await browser.evaluate("Boolean(document.querySelector('#unlock-password'))"), false);

        await clickButton('비밀번호 해제');
        await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes256-r6.pdf'));
        await setInputValue('#unlock-password', 'public-R6-pass');
        await clickButton('비밀번호 해제 다운로드');
        assert.equal((await PDFDocument.load(await readFile(await waitForDownload(directory)))).isEncrypted, false);
    } finally {
        lifecycle.close();
        await browser.send('Fetch.disable').catch(() => {});
        await browser.send('Target.setDiscoverTargets', { discover: false });
    }
});

it('terminates a paused real Worker on file replacement, clears secrets, and completes the replacement job', async () => {
    await navigate();
    const directory = await mkdtemp(path.join(outputDirectory, 'unlock-file-replace-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await browser.send('Target.setDiscoverTargets', { discover: true });
    const lifecycle = observeNextWorkerTermination();
    try {
        await clickButton('비밀번호 해제');
        await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes256-r6.pdf'));
        await setInputValue('#unlock-password', 'public-R6-pass');
        await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*qpdf-core*.wasm*', requestStage: 'Request' }] });
        const paused = new Promise(resolve => {
            const off = browser.on('Fetch.requestPaused', event => { off(); resolve(event); });
        });
        await clickButton('비밀번호 해제 다운로드');
        const [request] = await Promise.all([paused, lifecycle.created]);
        await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes256-r5.pdf'));
        await within(lifecycle.destroyed, 2000, 'file replacement did not terminate the paused Worker');
        await releasePausedRequest(request);
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.deepEqual(await readdir(directory), []);
        assert.equal(await browser.evaluate("document.querySelector('#unlock-password').value"), '');
        assert.equal(await browser.evaluate("document.body.textContent.includes('aes256-r5.pdf')"), true);
        assert.equal(await browser.evaluate("document.querySelector('[role=alert]')?.textContent ?? ''"), '');

        await setInputValue('#unlock-password', 'public-R5-pass');
        await clickButton('비밀번호 해제 다운로드');
        assert.equal((await PDFDocument.load(await readFile(await waitForDownload(directory)))).isEncrypted, false);
    } finally {
        lifecycle.close();
        await browser.send('Fetch.disable').catch(() => {});
        await browser.send('Target.setDiscoverTargets', { discover: false });
    }
});

it('unlocks the supported matrix while allowing only expected static GET assets and no secret sinks', async () => {
    const fixtures = [
        ['aes256-r5.pdf', 'public-R5-pass'],
        ['aes256-r6.pdf', 'public-R6-pass'],
        ['rc4-128.pdf', 'public-RC4-128-pass'],
        ['rc4-40.pdf', 'public-RC4-40-pass'],
        ['unicode-spaces.pdf', '  한글 암호 🔐  '],
    ];
    const pageRequests = [];
    const workerRequests = [];
    const consoleValues = [];
    const exceptions = [];
    const socketTransports = [];
    let workerAttached = false;
    const offPageRequest = browser.on('Network.requestWillBeSent', event => pageRequests.push(event.request));
    const offPageConsole = browser.on('Runtime.consoleAPICalled', event => consoleValues.push(event.args));
    const offPageException = browser.on('Runtime.exceptionThrown', event => exceptions.push(event.exceptionDetails));
    const offPageSocket = browser.on('Network.webSocketCreated', event => socketTransports.push(event));
    const offPageTransport = browser.on('Network.webTransportCreated', event => socketTransports.push(event));
    const offWorkerMessage = browser.on('Target.receivedMessageFromTarget', event => {
        const message = JSON.parse(event.message);
        if (message.method === 'Network.requestWillBeSent') workerRequests.push(message.params.request);
        if (message.method === 'Runtime.consoleAPICalled') consoleValues.push(message.params.args);
        if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails);
        if (message.method === 'Network.webSocketCreated' || message.method === 'Network.webTransportCreated') {
            socketTransports.push(message.params);
        }
    });
    const offAttached = browser.on('Target.attachedToTarget', async event => {
        if (event.targetInfo.type !== 'worker') return;
        workerAttached = true;
        for (const [id, method] of [[1, 'Network.enable'], [2, 'Runtime.enable'], [3, 'Runtime.runIfWaitingForDebugger']]) {
            await browser.send('Target.sendMessageToTarget', {
                sessionId: event.sessionId,
                message: JSON.stringify({ id, method }),
            });
        }
    });

    await browser.send('Runtime.enable');
    await browser.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
    try {
        for (const [index, [filename, password]] of fixtures.entries()) {
            await navigate();
            const directory = await mkdtemp(path.join(outputDirectory, `unlock-matrix-${index}-`));
            await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
            await clickButton('비밀번호 해제');
            await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock', filename));
            await setInputValue('#unlock-password', password);
            await clickButton('비밀번호 해제 다운로드');
            const downloadedPath = await waitForDownload(directory);
            const unlocked = await PDFDocument.load(await readFile(downloadedPath));
            assert.equal(unlocked.isEncrypted, false);
            assert.equal(unlocked.getTitle(), 'PDFart synthetic unlock fidelity fixture');
        }
    } finally {
        await browser.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: false });
        offAttached();
        offWorkerMessage();
        offPageConsole();
        offPageException();
        offPageSocket();
        offPageTransport();
        offPageRequest();
    }

    assert.equal(workerAttached, true, 'the Worker observer must attach before privacy assertions count');
    assert.equal(workerRequests.some(request => /qpdf-core-.*\.js$/.test(request.url)), true, JSON.stringify(workerRequests));
    assert.equal(workerRequests.some(request => /qpdf-core-.*\.wasm$/.test(request.url)), true, JSON.stringify(workerRequests));
    const allRequests = [...pageRequests, ...workerRequests];
    const expectedAsset = /^\/(?:$|index\.html$|favicon\.svg$|assets\/(?:index|pdfUnlocker|pdfDownload|pdfUnlock\.worker|qpdf-core)-[^/]+\.(?:js|css|wasm)$)/;
    for (const request of allRequests) {
        const parsed = new URL(request.url);
        assert.equal(parsed.origin, new URL(url).origin, request.url);
        assert.equal(request.method, 'GET', JSON.stringify(request));
        assert.equal(parsed.search, '', request.url);
        assert.equal(parsed.hash, '', request.url);
        assert.equal(request.postData, undefined, JSON.stringify(request));
        assert.match(parsed.pathname, expectedAsset, request.url);
    }
    assert.deepEqual(socketTransports, []);
    assert.deepEqual(exceptions, []);
    const storage = await browser.evaluate(`(async () => ({
        local: Object.entries(localStorage),
        session: Object.entries(sessionStorage),
        indexedDb: indexedDB.databases ? await indexedDB.databases() : []
    }))()`);
    assert.deepEqual(storage, { local: [], session: [], indexedDb: [] });
    const captured = JSON.stringify({ allRequests, consoleValues, exceptions, socketTransports, storage });
    for (const marker of [
        ...fixtures.flat(),
        '한글 암호',
        'fixture-value',
        'PDFart unlock fidelity text',
    ]) {
        assert.doesNotMatch(captured, new RegExp(marker));
    }
});

it('returns fixed errors for plaintext, permissions-only, non-PDF, truncated, and unsupported inputs without a download', async () => {
    const cases = [
        { file: path.join(projectRoot, 'tests/fixtures/unlock/complex-plain.pdf'), password: 'public', message: '이미 비밀번호가 없는 PDF' },
        { file: path.join(projectRoot, 'tests/fixtures/unlock/owner-only.pdf'), password: 'public-owner', message: '권한 제한 문서' },
        { file: nonPdfPath, password: 'public', message: '손상되었거나 올바른 PDF' },
        { file: path.join(projectRoot, 'tests/fixtures/unlock/malformed-recoverable.pdf'), password: 'public', message: '문서 경고' },
        { file: path.join(projectRoot, 'tests/fixtures/unlock/unsupported-handler.pdf'), password: 'public', message: '지원하지 않는 PDF 암호화' },
    ];

    for (const [index, fixture] of cases.entries()) {
        await navigate();
        const directory = await mkdtemp(path.join(outputDirectory, `unlock-reject-${index}-`));
        await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
        await clickButton('비밀번호 해제');
        await upload('input[type=file][data-mode=unlock]', fixture.file);
        await setInputValue('#unlock-password', fixture.password);
        await clickButton('비밀번호 해제 다운로드');
        await browser.waitForExpression(`document.body.textContent.includes(${JSON.stringify(fixture.message)})`, 10000);
        assert.deepEqual(await readdir(directory), []);
    }
});

it('discards the previous file and password on empty or multiple-file replacement', async () => {
    await navigate();
    await clickButton('비밀번호 해제');
    const inputSelector = 'input[type=file][data-mode=unlock]';
    await upload(inputSelector, path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf'));
    await setInputValue('#unlock-password', 'must-clear');
    await upload(inputSelector, emptyPdfPath);
    assert.equal(await browser.evaluate(`document.body.textContent.includes('aes128.pdf')`), false);
    assert.equal(await browser.evaluate(`Boolean(document.querySelector('#unlock-password'))`), false);

    await upload(inputSelector, path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf'));
    await setInputValue('#unlock-password', 'must-clear-again');
    await browser.evaluate(`(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(['%PDF-1.7'], 'first.pdf', { type: 'application/pdf' }));
        transfer.items.add(new File(['%PDF-1.7'], 'second.pdf', { type: 'application/pdf' }));
        document.querySelector(${JSON.stringify(inputSelector)}).parentElement.dispatchEvent(
            new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
        );
    })()`);
    assert.equal(await browser.evaluate(`document.body.textContent.includes('aes128.pdf')`), false);
    assert.equal(await browser.evaluate(`Boolean(document.querySelector('#unlock-password'))`), false);
    assert.equal(await browser.evaluate(`document.querySelector('[role=alert]')?.textContent.includes('한 개만')`), true);
});

it('shows an action import failure and clears the processing state', async () => {
    await browser.send('Network.setBlockedURLs', { urls: ['*pdfManager*'] });
    await navigate();
    await upload('input[type=file][multiple]', [pdfPath, secondPdfPath]);
    await clickButton('병합 다운로드');
    await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('PDF 병합')");

    assert.equal(await browser.evaluate("document.body.textContent.includes('처리 중...')"), false);
    await browser.send('Network.setBlockedURLs', { urls: [] });
});

it('classifies a blocked unlock facade as a reload-required engine error and recovers after reload', async () => {
    const directory = await mkdtemp(path.join(outputDirectory, 'unlock-import-failure-'));
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    await browser.send('Network.setBlockedURLs', { urls: ['*pdfUnlocker*'] });
    await navigate();
    await clickButton('비밀번호 해제');
    await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf'));
    await setInputValue('#unlock-password', 'public-AES128-pass');
    await clickButton('비밀번호 해제 다운로드');
    await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('새로고침')", 10000);
    assert.equal(await browser.evaluate("document.body.textContent.includes('로컬에서 처리 중')"), false);
    assert.equal(await browser.evaluate("document.querySelector('#unlock-password').value"), '');
    assert.deepEqual(await readdir(directory), []);

    await browser.send('Network.setBlockedURLs', { urls: [] });
    await setInputValue('#unlock-password', 'public-AES128-pass');
    await clickButton('비밀번호 해제 다운로드');
    // Browsers may cache a failed module load or fetch it again once the network recovers.
    await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('새로고침') || document.body.textContent.includes('암호 없는 사본을 다운로드했습니다.')", 10000);
    if (await browser.evaluate("Boolean(document.querySelector('[role=alert]'))")) {
        assert.deepEqual(await readdir(directory), []);
    } else {
        const retryDownload = await waitForDownload(directory);
        assert.equal((await PDFDocument.load(await readFile(retryDownload))).isEncrypted, false);
        await rm(retryDownload);
    }

    await navigate();
    await clickButton('비밀번호 해제');
    await upload('input[type=file][data-mode=unlock]', path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf'));
    await setInputValue('#unlock-password', 'public-AES128-pass');
    await clickButton('비밀번호 해제 다운로드');
    assert.equal((await PDFDocument.load(await readFile(await waitForDownload(directory)))).isEncrypted, false);
});

it('clears a failed merge message when switching to split mode', async () => {
    await browser.send('Network.setBlockedURLs', { urls: ['*pdfManager*'] });
    await navigate();
    await upload('input[type=file][multiple]', [pdfPath, secondPdfPath]);
    await clickButton('병합 다운로드');
    await browser.waitForExpression("document.querySelector('[role=alert]')?.textContent.includes('PDF 병합')");
    await browser.send('Network.setBlockedURLs', { urls: [] });

    await clickButton('추출 (Split)');
    assert.equal(await browser.evaluate("document.querySelector('[role=alert]')?.textContent ?? ''"), '');
});

it('preserves the production layout and visual utility contract', async () => {
    const contracts = {};

    for (const viewport of [
        { name: 'desktop', width: 1280, height: 1000 },
        { name: 'mobile', width: 390, height: 844 },
    ]) {
        await setViewport(viewport.width, viewport.height);
        await navigate();
        await captureVisualEvidence(`${viewport.name}-merge-empty`);

        const emptyMerge = await readStyleContract();
        assert.equal(emptyMerge.body.backgroundColor, 'rgb(241, 245, 249)');
        assert.equal(emptyMerge.tabs.borderRadius, '16px');
        assert.equal(emptyMerge.tabs.borderTopWidth, '1px');
        assert.notEqual(emptyMerge.tabs.boxShadow, 'none');
        assert.equal(emptyMerge.tabs.linkCursor, 'pointer');
        assert.equal(emptyMerge.previewSurface.borderRadius, '16px');
        assert.notEqual(emptyMerge.previewSurface.boxShadow, 'none');
        assert.equal(emptyMerge.panels.length, 2);
        if (viewport.name === 'desktop') {
            assert.ok(Math.abs(emptyMerge.panels[0].top - emptyMerge.panels[1].top) < 1);
            assert.ok(emptyMerge.panels[1].left > emptyMerge.panels[0].right);
        } else {
            assert.ok(emptyMerge.panels[1].top > emptyMerge.panels[0].bottom);
        }

        await upload('input[type=file][multiple]', [pdfPath, secondPdfPath]);
        await browser.waitForExpression("document.querySelector('img[alt=\"Preview 1\"]')?.complete");
        await captureVisualEvidence(`${viewport.name}-merge-loaded`);
        const loadedMerge = await readStyleContract();
        assert.deepEqual(loadedMerge.badge, {
            borderColor: 'rgb(229, 231, 235)',
            borderTopWidth: '1px',
        });

        await clickButton('추출 (Split)');
        await new Promise(resolve => setTimeout(resolve, 250));
        await captureVisualEvidence(`${viewport.name}-split-empty`);
        await upload('input[type=file]:not([multiple])', splitPdfPath);
        await browser.waitForExpression("document.querySelector('img[alt=\"Page 2\"]')?.complete");
        const hoverTarget = await browser.evaluate(`
            (() => {
                const target = document.querySelector('img[alt="Page 1"]').closest('.group');
                target.scrollIntoView({ block: 'center', inline: 'center' });
                const { left, top, width, height } = target.getBoundingClientRect();
                return { x: left + width / 2, y: top + height / 2 };
            })()
        `);
        await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...hoverTarget });
        await new Promise(resolve => setTimeout(resolve, 250));
        const hoverBackground = await browser.evaluate("getComputedStyle(document.querySelector('img[alt=\"Page 1\"]').closest('.group').lastElementChild).backgroundColor");
        if (viewport.name === 'desktop') {
            assert.equal(hoverBackground, 'rgba(147, 51, 234, 0.1)');
        }
        await captureVisualEvidence(`${viewport.name}-split-loaded${viewport.name === 'desktop' ? '-hover' : ''}`);

        await setTextInput('1|2');
        assert.deepEqual(await ranges(), ['1', '2']);
        assert.match(await browser.evaluate('document.body.innerText'), /파일 2 미리보기/);
        await browser.evaluate("document.querySelector('input[id^=split-range-]').scrollIntoView({ block: 'center' })");
        await captureVisualEvidence(`${viewport.name}-split-multiple`);

        await clickButton('비밀번호 해제');
        await upload('input[type=file][data-mode=unlock]', viewport.name === 'mobile'
            ? longNamePdfPath
            : path.join(projectRoot, 'tests/fixtures/unlock/aes128.pdf'));
        await captureVisualEvidence(`${viewport.name}-unlock-loaded`);
        assert.equal(await browser.evaluate(`document.documentElement.scrollWidth > document.documentElement.clientWidth`), false);
        assert.equal(await browser.evaluate(`document.querySelector('label[for=unlock-password]')?.textContent.includes('비밀번호')`), true);

        await clickButton('개인정보처리방침');
        await browser.waitForExpression("document.querySelector('.fixed.inset-0') !== null");
        const modalStyle = await browser.evaluate(`
            (() => {
                const overlay = document.querySelector('.fixed.inset-0');
                const dialog = overlay.firstElementChild;
                return {
                    overlayBackground: getComputedStyle(overlay).backgroundColor,
                    backdropFilter: getComputedStyle(overlay).backdropFilter,
                    dialogBorderRadius: getComputedStyle(dialog).borderRadius,
                };
            })()
        `);
        assert.match(modalStyle.overlayBackground, /^(?:rgba\(0, 0, 0, 0\.5\)|oklab\(0 0 0 \/ 0\.5\))$/);
        assert.equal(modalStyle.backdropFilter, 'blur(4px)');
        assert.equal(modalStyle.dialogBorderRadius, '16px');
        await captureVisualEvidence(`${viewport.name}-privacy-modal`);

        contracts[viewport.name] = { emptyMerge, loadedMerge, hoverBackground, modalStyle };
    }

    if (visualEvidenceDirectory) {
        await writeFile(
            path.join(visualEvidenceDirectory, 'computed-styles.json'),
            `${JSON.stringify(contracts, null, 2)}\n`,
        );
    }
});

