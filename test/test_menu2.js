const fs = require('fs');
const path = require('path');
const vm = require('vm');

const MAIN = path.join(__dirname, '..', 'AutoPack', 'main.js');
let src = fs.readFileSync(MAIN, 'utf8');
src = src.replace(/try\s*\{\s*main\(\);\s*\}\s*catch\s*\(e\)\s*\{\s*logError\([\s\S]*?\}\s*$/, '');
if (/main\(\);/.test(src)) throw new Error('bootstrap not removed');

const forms = [];
const sandbox = {
    console,
    logger: { info() {}, warn() {}, error() {} },
    log: { info() {}, warn() {}, error() {} },
    JSON, Math, Date, String, Number, Boolean, Array, Object,
    parseInt, parseFloat, isNaN, RegExp, Error, Uint8Array,
};
sandbox.mc = {
    newSimpleForm() {
        return {
            title: '', content: '', buttons: [], kind: 'simple',
            setTitle(t) { this.title = t; return this; },
            setContent(c) { this.content = c; return this; },
            addButton(t) { this.buttons.push(t); return this; }
        };
    },
    newCustomForm() {
        return {
            title: '', switches: [], submit: '', kind: 'custom',
            setTitle(t) { this.title = t; return this; },
            addSwitch(label, def) { this.switches.push({ label, def: !!def }); return this; },
            setSubmitButton(t) { this.submit = t; return this; }
        };
    },
    listen() {},
    newCommand() { throw new Error('native command unavailable'); },
    regPlayerCmd() {},
    regConsoleCmd() {}
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'main.js' });

/* avoid file IO when setSelected applies the world json */
sandbox.applyWorldJson = function () { return []; };
sandbox.saveState = function () { };
sandbox.buildReport = function () { };
sandbox.logReport = function () { };

sandbox.CFG = { ACCESS_MODE: 'all', WHITELIST: [], COMMAND: 'mypack' };
sandbox.WORLD = { name: 'Bedrock level', dir: 'worlds/Bedrock level', valid: true };
sandbox.ANALYSIS = { done: true, at: 'now', stack: [], unknown: [] };
sandbox.APPLY = { wroteThisStartup: false, changed: [] };

function rec(uuid, name, selected, vers, type) {
    type = type || 'behavior';
    const base = type === 'resource' ? 'development_resource_packs/' : 'development_behavior_packs/';
    const versions = {};
    for (const v of vers) {
        versions[v] = { version: v.split('.').map(Number), path: base + name + (v === '2.0.0' ? '_v200' : ''), source: 'development', priority: 1, lastSeen: '', missing: false };
    }
    return {
        uuid, name, type, selected, auto: false, everSelected: true,
        versions, status: 'loaded', statusDetail: '日志路径：' + Object.values(versions)[0].path,
        statusAt: 'now', pendingRestart: false, loadedVersion: selected, loadedPath: Object.values(versions)[0].path
    };
}
const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const R = '33333333-3333-3333-3333-333333333333';
sandbox.STATE = { version: 2, world: 'Bedrock level', uuids: {} };
sandbox.STATE.uuids[A] = rec(A, 'PackA', '2.0.0', ['2.0.0', '1.0.0']);
sandbox.STATE.uuids[B] = rec(B, 'PackB', '1.0.0', ['1.0.0']);
sandbox.STATE.uuids[R] = rec(R, 'PackR', '1.0.0', ['1.0.0'], 'resource');

const player = {
    name: 'Tester', xuid: '12345',
    isOP() { return false; },
    tell(m) { console.log('TELL:', m); },
    sendForm(fm, cb) { forms.push({ fm, cb }); }
};

function lastForm(tag) {
    const f = forms.pop();
    if (!f) throw new Error('no form for ' + tag);
    console.log(tag, '| title=', f.fm.title, '| kind=', f.fm.kind, '| buttons=', f.fm.buttons ? f.fm.buttons.length : '-', '| switches=', f.fm.switches ? f.fm.switches.length : '-');
    return f;
}
function grayIn(f, tag) {
    const parts = [f.fm.title, f.fm.content || ''].concat(f.fm.buttons || []).concat((f.fm.switches || []).map(s => s.label));
    for (const p of parts) {
        if (/§[78]/.test(p)) throw new Error(tag + ' contains gray code: ' + p);
    }
}
function assert(cond, msg) { if (!cond) throw new Error('ASSERT FAILED: ' + msg); }

try {
    sandbox.dispatch(player, ['menu']);
    const main = lastForm('MAIN');
    grayIn(main, 'MAIN');
    assert(main.fm.buttons.length === 6, 'main should have 6 buttons');
    assert(main.fm.buttons[0].includes('行为包'), 'bp button missing');
    assert(main.fm.buttons[1].includes('资源包'), 'rp button missing');
    assert(main.fm.buttons[2].includes('批量管理'), 'batch-all button missing');
    assert(main.fm.buttons[3].includes('扫描与导入'), 'scan/import button missing');
    assert(main.fm.buttons[4].includes('状态报告'), 'report button missing');
    assert(main.fm.content.includes('导入目录'), 'import dir hint missing');

    /* batch management for all packs, labelled [BP]/[RP] */
    main.cb(player, 2);
    const batchAll = lastForm('BATCH_ALL');
    grayIn(batchAll, 'BATCH_ALL');
    assert(batchAll.fm.switches.length === 4, 'all-pack batch should have 4 switches');
    assert(batchAll.fm.switches.some(s => s.label.startsWith('[BP]') && s.label.includes('PackA')), 'missing [BP] label');
    assert(batchAll.fm.switches.some(s => s.label.startsWith('[RP]') && s.label.includes('PackR')), 'missing [RP] label');
    assert(batchAll.fm.switches.some(s => s.label.includes('\\development_resource_packs\\PackR')), 'RP path missing in switch label');

    sandbox.dispatch(player, ['menu']);
    const mainType = lastForm('MAIN_TYPE');
    mainType.cb(player, 0);
    const typeMenu = lastForm('TYPE');
    grayIn(typeMenu, 'TYPE');
    assert(typeMenu.fm.buttons.length === 4, 'type menu should have 4 buttons');
    assert(typeMenu.fm.buttons[0].includes('包列表'), 'type list missing');
    assert(typeMenu.fm.buttons[1].includes('批量管理'), 'type batch missing');
    typeMenu.cb(player, 0);
    const list = lastForm('LIST');
    grayIn(list, 'LIST');
    assert(list.fm.buttons[0].includes('（\\development_behavior_packs\\'), 'list button should show path');
    list.cb(player, 0);
    const detail = lastForm('DETAIL');
    grayIn(detail, 'DETAIL');
    assert(detail.fm.content.includes('（\\development_behavior_packs\\'), 'detail should show path');

    sandbox.dispatch(player, ['menu']);
    const main2 = lastForm('MAIN2');
    main2.cb(player, 0);
    const type2 = lastForm('TYPE2');
    type2.cb(player, 1);
    const batch = lastForm('BATCH');
    grayIn(batch, 'BATCH');
    assert(batch.fm.switches.length === 3, 'batch should have 3 switches');
    const sw = (b, name, ver) => b.fm.switches.find(s => s.label.includes(name) && s.label.includes(' v' + ver));
    assert(sw(batch, 'PackA', '2.0.0').def === true, 'A v2 default on');
    assert(sw(batch, 'PackA', '1.0.0').def === false, 'A v1 default off');
    assert(sw(batch, 'PackB', '1.0.0').def === true, 'B v1 default on');
    assert(batch.fm.switches[0].label.includes('\\development_behavior_packs\\PackA'), 'path missing in switch label');

    /* both A versions on -> conflict */
    batch.cb(player, [true, true, true]);
    const conflict = lastForm('CONFLICT');
    grayIn(conflict, 'CONFLICT');
    assert(conflict.fm.title.includes('冲突'), 'conflict title');
    assert(conflict.fm.content.includes('PackA'), 'conflict content');
    conflict.cb(player, 0);
    const result = lastForm('RESULT');
    grayIn(result, 'RESULT');
    assert(sandbox.STATE.uuids[A].selected === null, 'A should be off after conflict');
    assert(sandbox.STATE.uuids[B].selected === '1.0.0', 'B should stay on');

    result.cb(player, 0);
    const batch2 = lastForm('BATCH2');
    assert(sw(batch2, 'PackA', '2.0.0').def === false && sw(batch2, 'PackA', '1.0.0').def === false, 'A switches off');
    assert(sw(batch2, 'PackB', '1.0.0').def === true, 'B still on');

    /* turn B off, no conflict */
    batch2.cb(player, [false, false, false]);
    const result2 = lastForm('RESULT2');
    assert(sandbox.STATE.uuids[B].selected === null, 'B should be off');

    /* scan & import form through main-menu id 3 */
    sandbox.runImport = () => ({ archives: 1, packs: [{ name: 'PackC', version: '1.0.0', path: 'development_behavior_packs/PackC' }], skipped: [], errors: [] });
    sandbox.doRescan = () => [1];
    sandbox.dispatch(player, ['menu']);
    const mainScan = lastForm('MAIN_SCAN');
    mainScan.cb(player, 3);
    const scan = lastForm('SCAN');
    grayIn(scan, 'SCAN');
    assert(scan.fm.buttons.length === 3, 'scan form should have 3 buttons');
    assert(scan.fm.content.includes('PackC'), 'scan form should list imported pack');
    assert(scan.fm.content.includes('世界配置已更新'), 'scan form should show rescan result');
    console.log('BATCH TEST OK');
} catch (e) {
    console.log('BATCH TEST FAILED:', e && e.stack ? e.stack : e);
    process.exit(1);
}
