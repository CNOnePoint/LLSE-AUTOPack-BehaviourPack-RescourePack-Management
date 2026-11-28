const fs = require('fs');
const path = require('path');
const vm = require('vm');

const TMP = path.join(__dirname, '.tmp');
const ROOT = path.join(TMP, 'root');
const FIX = path.join(__dirname, 'fixtures', 'import');
const MAIN = path.join(__dirname, '..', 'AutoPack', 'main.js');

/* fresh fixture tree: two archives in mypack/, expected output under development_* */
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(path.join(ROOT, 'mypack'), { recursive: true });
fs.copyFileSync(path.join(FIX, 'mypack', 'single.mcpack'), path.join(ROOT, 'mypack', 'single.mcpack'));
fs.copyFileSync(path.join(FIX, 'mypack', 'multi.mcaddon'), path.join(ROOT, 'mypack', 'multi.mcaddon'));

let src = fs.readFileSync(MAIN, 'utf8');
src = src.replace(/try\s*\{\s*main\(\);\s*\}\s*catch\s*\(e\)\s*\{\s*logError\([\s\S]*?\}\s*$/, '');
if (/main\(\);/.test(src)) throw new Error('bootstrap not removed');

function resolve(p) {
    p = String(p || '').replace(/\\/g, '/');
    if (p.indexOf('./') === 0) p = p.slice(2);
    if (/^[A-Za-z]:/.test(p) || p.charAt(0) === '/') return p;
    return path.join(ROOT, p);
}
function FakeFile(p, mode, isBinary) {
    this.path = resolve(p);
    this.mode = mode;
    this.isBinary = isBinary;
    this.readAllSync = () => {
        const b = fs.readFileSync(this.path);
        return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    };
    this.writeSync = (buf) => {
        if (typeof buf === 'string') fs.writeFileSync(this.path, Buffer.from(buf, 'utf8'));
        else if (Buffer.isBuffer(buf)) fs.writeFileSync(this.path, buf);
        else fs.writeFileSync(this.path, Buffer.from(buf));
        return true;
    };
    this.close = () => {};
}
FakeFile.ReadMode = 0;
FakeFile.WriteMode = 1;
FakeFile.checkIsDir = (p) => { try { return fs.statSync(resolve(p)).isDirectory(); } catch (e) { return false; } };
FakeFile.getFilesList = (p) => { try { return fs.readdirSync(resolve(p)); } catch (e) { return []; } };
FakeFile.exists = (p) => fs.existsSync(resolve(p));
FakeFile.createDir = (p) => { try { fs.mkdirSync(resolve(p), { recursive: true }); return true; } catch (e) { return false; } };
FakeFile.delete = (p) => { try { fs.rmSync(resolve(p), { recursive: true, force: true }); return true; } catch (e) { return false; } };
FakeFile.rename = (a, b) => { try { fs.renameSync(resolve(a), resolve(b)); return true; } catch (e) { return false; } };
FakeFile.getFileSize = (p) => { try { return fs.statSync(resolve(p)).size; } catch (e) { return 0; } };

const sandbox = {
    console,
    logger: { info() {}, warn() {}, error() {} },
    log: { info() {}, warn() {}, error() {} },
    JSON, Math, Date, String, Number, Boolean, Array, Object,
    parseInt, parseFloat, isNaN, RegExp, Error, Uint8Array, ArrayBuffer,
    File: FakeFile,
    data: {
        toBase64(buf) { return Buffer.from(buf).toString('base64'); },
        fromBase64(s) { const b = Buffer.from(s, 'base64'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }
    }
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'main.js' });

sandbox.CFG = {
    SERVER_ROOT: ROOT, IMPORT_ENABLED: true, IMPORT_DIR: 'mypack',
    IMPORT_DONE: 'rename', IMPORT_RENAME_SUFFIX: '.imported',
    ACCESS_MODE: 'all', WHITELIST: [], COMMAND: 'mypack'
};

function assert(cond, msg) { if (!cond) throw new Error('ASSERT FAILED: ' + msg); }

try {
    const res = sandbox.runImport(null, false, true);
    console.log('packs:', res.packs.map(p => p.type + ':' + p.name + ' v' + p.version + ' @' + p.path).join(' | '));
    console.log('skipped:', res.skipped.length, 'errors:', res.errors.join('; '));
    assert(res.packs.length === 3, 'should import 3 packs, got ' + res.packs.length);
    assert(res.errors.length === 0, 'no errors expected');

    const bpFile = path.join(ROOT, 'development_behavior_packs', 'ZipTest', 'functions', 'zip_test.mcfunction');
    assert(fs.existsSync(bpFile), 'ZipTest function missing');
    assert(fs.readFileSync(bpFile, 'utf8').includes('say zip test ok'), 'ZipTest content wrong');

    const bp2 = path.join(ROOT, 'development_behavior_packs', 'ImportBP', 'functions', 'hello.mcfunction');
    assert(fs.existsSync(bp2), 'ImportBP function missing');
    assert(fs.readFileSync(bp2, 'utf8').includes('say imported bp ok'), 'ImportBP content wrong');

    const rpFile = path.join(ROOT, 'development_resource_packs', 'ImportRP', 'textures', 'dummy.bin');
    assert(fs.existsSync(rpFile), 'ImportRP binary file missing');
    const srcBin = fs.readFileSync(path.join(FIX, 'src', 'rp', 'textures', 'dummy.bin'));
    const dstBin = fs.readFileSync(rpFile);
    assert(srcBin.length === dstBin.length && Buffer.compare(srcBin, dstBin) === 0, 'binary file mismatch');

    assert(fs.existsSync(path.join(ROOT, 'mypack', 'single.mcpack.imported')), 'single archive not renamed');
    assert(fs.existsSync(path.join(ROOT, 'mypack', 'multi.mcaddon.imported')), 'multi archive not renamed');
    assert(!fs.existsSync(path.join(ROOT, 'mypack', 'single.mcpack')), 'single archive still present');

    const again = sandbox.runImport(null, false, true);
    assert(again.packs.length === 0, 'second run should not import again');
    console.log('IMPORT TEST OK');
    fs.rmSync(TMP, { recursive: true, force: true });
} catch (e) {
    console.log('IMPORT TEST FAILED:', e && e.stack ? e.stack : e);
    process.exit(1);
}
