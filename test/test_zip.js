const fs = require('fs');
const path = require('path');
const vm = require('vm');

const MAIN = path.join(__dirname, '..', 'AutoPack', 'main.js');
const FIXTURES = path.join(__dirname, 'fixtures', 'ziptest');

let src = fs.readFileSync(MAIN, 'utf8');
src = src.replace(/try\s*\{\s*main\(\);\s*\}\s*catch\s*\(e\)\s*\{\s*logError\([\s\S]*?\}\s*$/, '');
if (/main\(\);/.test(src)) throw new Error('bootstrap not removed');

const sandbox = {
    console,
    logger: { info() {}, warn() {}, error() {} },
    log: { info() {}, warn() {}, error() {} },
    JSON, Math, Date, String, Number, Boolean, Array, Object,
    parseInt, parseFloat, isNaN, RegExp, Error, Uint8Array,
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'main.js' });

function assert(cond, msg) { if (!cond) throw new Error('ASSERT FAILED: ' + msg); }
function decode(bytes) { return Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/, ''); }

for (const name of ['test_deflate.mcpack', 'test_store.mcpack']) {
    const raw = fs.readFileSync(path.join(FIXTURES, name));
    const bytes = Array.from(raw);
    const r = sandbox.zZipRead(bytes);
    assert(r && r.ok, name + ' zipRead failed: ' + (r && r.message));
    const names = r.entries.map(e => e.name.replace(/\\/g, '/'));
    console.log(name, 'entries=', names.join(', '));
    assert(names.includes('manifest.json'), name + ' missing manifest');
    assert(names.includes('functions/zip_test.mcfunction'), name + ' missing function file');
    const mf = r.entries.find(e => e.name.replace(/\\/g, '/') === 'manifest.json');
    const json = JSON.parse(decode(mf.data));
    assert(json.header.name === 'ZipTest', name + ' manifest content wrong');
    const fn = r.entries.find(e => e.name.replace(/\\/g, '/') === 'functions/zip_test.mcfunction');
    assert(decode(fn.data).includes('say zip test ok'), name + ' function content wrong');
}
console.log('ZIP TEST OK');
