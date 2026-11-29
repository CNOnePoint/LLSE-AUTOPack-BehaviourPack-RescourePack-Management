/* eslint-disable */
"use strict";

/* ============================================================================
 * AutoPack —— 世界行为包 / 资源包自动加载与管理（LeviLamina LLSE QuickJS 插件）
 *
 * 功能：
 *   1. onLoad 时扫描 世界目录 / development_* / 服务器根目录 下的所有包；
 *   2. 用一个 state 文件记录每个 UUID 的选择（单选：一个 UUID 只能开一个版本），
 *      首次发现默认启用最新版本；
 *   3. 按选择写入世界目录的 world_behavior_packs.json / world_resource_packs.json，
 *      未托管的条目原样保留；
 *   4. onServerStarted 后解析 latest.log 的 Pack Stack，逐包报告
 *      加载成功 / 加载失败 / 缺失 / 需要重启；
 *   5. /mypack 菜单（名称可配）：行为包 / 资源包 → 包列表 → 版本单选、
 *      路径、状态、开关；
 *   6. 控制台子命令：status / list / rescan / apply / toggle / test / reload。
 *
 * 配置：plugins/AutoPack/config.json
 * 状态：plugins/AutoPack/packs.json
 * 报告：plugins/AutoPack/last_report.txt
 * ========================================================================== */

var PLUGIN_TITLE = "自动包管理";
var PLUGIN_VERSION = "1.1.2";
var PLUGIN_DIR = "./plugins/AutoPack/";
var CONFIG_PATH = PLUGIN_DIR + "config.json";
var STATE_PATH = PLUGIN_DIR + "packs.json";
var REPORT_PATH = PLUGIN_DIR + "last_report.txt";
var TAG = "[AutoPack] ";

var TYPE_BP = "behavior";
var TYPE_RP = "resource";
var TYPE_LABEL = { behavior: "行为包", resource: "资源包" };
var TYPE_SHORT = { behavior: "BP", resource: "RP" };
var TYPE_FILE = {
    behavior: "world_behavior_packs.json",
    resource: "world_resource_packs.json"
};
var TYPE_DIRS = {
    behavior: ["behavior_packs", "development_behavior_packs"],
    resource: ["resource_packs", "development_resource_packs"]
};
var SOURCE_LABEL = { world: "世界", development: "开发", server: "服务器" };

var STATUS_LABEL = {
    loaded: "加载成功",
    written: "已写入",
    failed: "加载失败",
    missing: "缺失",
    pending: "需要重启",
    disabled: "未启用",
    unknown: "未判定"
};
var STATUS_COLOR = {
    loaded: "§a",
    written: "§b",
    failed: "§c",
    missing: "§e",
    pending: "§6",
    disabled: "§f",
    unknown: "§f"
};
var STATUS_ICON = {
    loaded: "§a●",
    written: "§b●",
    failed: "§c●",
    missing: "§e●",
    pending: "§6●",
    disabled: "§f○",
    unknown: "§f○"
};

var SUBS = ["help", "menu", "status", "list", "rescan", "apply", "toggle", "import", "test", "reload", "formtest"];

var DEFAULT_CONFIG = {
    /* 玩家菜单/命令的名称，改完重载服务器生效 */
    "COMMAND": "mypack",
    /* 服务器根目录；插件通常就在 <服务器根>/plugins/AutoPack/ */
    "SERVER_ROOT": ".",
    /* 留空 = 读 server.properties 的 level-name */
    "WORLD_NAME": "",
    /* 包栈日志；留空 = ./logs/latest.log */
    "LOG_FILE": "./logs/latest.log",
    /* 扫描范围 */
    "SCAN_WORLD_DIRS": true,
    "SCAN_SERVER_DIRS": true,
    "SCAN_DEVELOPMENT_DIRS": true,
    /* 按目录名前缀排除官方包/编辑器包 */
    "EXCLUDE_PREFIXES": [
        "vanilla", "chemistry", "editor", "experimental_",
        "server_editor_library", "education", "persona"
    ],
    /* all = 所有成员可用；whitelist = 仅白名单 + OP；op = 仅 OP */
    "ACCESS_MODE": "all",
    "WHITELIST": [],
    /* 启动时自动把选择写入世界 JSON（关掉后只能手动 /mypack apply） */
    "AUTO_APPLY": true,
    /* 可选：启动后自动执行一次 /function <名字> 做加载自检 */
    "SELF_TEST_ON_START": false,
    "SELF_TEST_FUNCTION": "",
    /* 包导入：把 .mcaddon/.mcpack 放进这个目录，启动/重扫时自动解压到 development_* */
    "IMPORT_ENABLED": true,
    "IMPORT_DIR": "mypack",
    /* keep = 保留原文件；rename = 改名为 xxx.imported；delete = 导入后删除 */
    "IMPORT_DONE": "rename",
    "IMPORT_RENAME_SUFFIX": ".imported",
    /* 只支持 development（解压到 development_behavior_packs / development_resource_packs） */
    "IMPORT_TARGET": "development",
    /* 日志里暂时没有 Pack Stack 时的重试 */
    "ANALYZE_RETRY_TIMES": 20,
    "ANALYZE_RETRY_MS": 3000,
    "DEBUG": false
};

var CFG = null;
var STATE = null;
var WORLD = { name: "", dir: "", valid: false };
var SCAN = { byUuid: {}, skipped: [], filtered: 0, dirs: [] };
var APPLY = { wroteThisStartup: false, changed: [], lastChanged: [] };
var ANALYSIS = {
    done: false, found: false, none: false, stack: [], unknown: [],
    raw: "", at: "", error: "", attempts: 0
};
var LAST_REPORT = { at: "", lines: [] };
var TICK = { count: 0, analyzeAt: -1 };
var CMD_STATE = { native: false, output: null };
var BATCH_FORMS = {};
var BATCH_PENDING = {};
var IMPORT = { at: "", last: null };

/* ---------------------------------------------------------------------------
 * 0. 基础工具 / 日志
 * ------------------------------------------------------------------------- */

function logRaw(level, msg) {
    try {
        if (typeof logger !== "undefined" && logger && typeof logger[level] === "function") { logger[level](msg); return; }
    } catch (e) { }
    var text = msg;
    try {
        if (typeof log !== "undefined" && log !== null) {
            if (typeof log[level] === "function") { log[level](text); return; }
            if (typeof log === "function") { log(text); return; }
        }
    } catch (e2) { }
    try { if (typeof console !== "undefined" && console && console.log) console.log(text); } catch (e3) { }
}

function logInfo(msg) { logRaw("info", msg); }
function logWarn(msg) { logRaw("warn", "[WARN] " + msg); }
function logError(msg) { logRaw("error", "[ERROR] " + msg); }
function debug(msg) { if (CFG && CFG.DEBUG) logInfo("[DEBUG] " + msg); }

function stripColor(s) {
    return String(s === null || s === undefined ? "" : s).replace(/§[0-9a-fk-orx]/gi, "");
}

function pad2(n) { return (n < 10 ? "0" : "") + n; }

function nowText() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
        " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}

function isoTimestamp() {
    try { return new Date().toISOString(); } catch (e) { return nowText(); }
}

function trimStr(s) {
    return String(s === null || s === undefined ? "" : s).replace(/^\s+|\s+$/g, "");
}

function jsonOf(v) {
    try { return JSON.stringify(v); } catch (e) { return "<" + e + ">"; }
}

function isArray(v) {
    try { return Array.isArray(v); } catch (e) { return false; }
}

function isObj(v) {
    return v !== null && typeof v === "object" && !isArray(v);
}

function utf8ToBytes(str) {
    /* 只在给 File 写非 ASCII 内容时兜底，正常路径直接 writeSync(string) */
    var out = [], i, c;
    for (i = 0; i < str.length; i++) {
        c = str.charCodeAt(i);
        if (c < 0x80) out.push(c);
        else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
        else if (c >= 0xD800 && c <= 0xDBFF) {
            var c2 = str.charCodeAt(++i);
            var cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
            out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
        } else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
    }
    return out;
}

function bytesToUtf8(u8) {
    var out = "", i = 0, n = u8.length;
    while (i < n) {
        var c = u8[i++];
        if (c < 0x80) out += String.fromCharCode(c);
        else if (c < 0xE0) out += String.fromCharCode(((c & 0x1F) << 6) | (u8[i++] & 0x3F));
        else if (c < 0xF0) {
            var c2 = u8[i++], c3 = u8[i++];
            out += String.fromCharCode(((c & 0x0F) << 12) | ((c2 & 0x3F) << 6) | (c3 & 0x3F));
        } else {
            var d2 = u8[i++], d3 = u8[i++], d4 = u8[i++];
            var cp = ((c & 0x07) << 18) | ((d2 & 0x3F) << 12) | ((d3 & 0x3F) << 6) | (d4 & 0x3F);
            cp -= 0x10000;
            out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
        }
    }
    return out;
}

/* ---------------------------------------------------------------------------
 * 1. 文件 / 目录
 * ------------------------------------------------------------------------- */

function rootPrefix() {
    var r = String((CFG && CFG.SERVER_ROOT) || ".").replace(/\\/g, "/").replace(/\/+$/, "");
    if (r === "" || r === ".") return "";
    return r + "/";
}

function rootPath(rel) {
    var r = String(rel === null || rel === undefined ? "" : rel).replace(/^\.\//, "");
    var p = rootPrefix();
    /* 相对路径必须带 ./，否则 File 构造器会去父目录找（实测报
       Fail to create directory of server.properties!） */
    if (p === "") return "./" + r;
    return p + r;
}

function fileExists(path) {
    try {
        if (typeof File !== "undefined" && File && typeof File.exists === "function") return File.exists(path) === true || File.exists(path) === 1;
    } catch (e) { }
    return false;
}

function isDir(path) {
    try {
        if (typeof File !== "undefined" && File && typeof File.checkIsDir === "function") {
            var v = File.checkIsDir(path);
            return v === true || v === 1;
        }
    } catch (e) { }
    return false;
}

function listDir(path) {
    try {
        if (typeof File !== "undefined" && File && typeof File.getFilesList === "function") {
            var arr = File.getFilesList(path);
            if (!arr) return [];
            var out = [], i;
            for (i = 0; i < arr.length; i++) out.push(String(arr[i]));
            return out;
        }
    } catch (e) { debug("列目录失败 " + path + "：" + e); }
    return [];
}

function fileSize(path) {
    try {
        if (typeof File !== "undefined" && File && typeof File.getFileSize === "function") {
            var v = File.getFileSize(path);
            return Number(v) || 0;
        }
    } catch (e) { }
    return 0;
}

function readTextFile(path) {
    try {
        if (typeof File === "undefined" || !File) return null;
        if (typeof File.exists === "function" && !fileExists(path)) return null;
        var f = new File(path, File.ReadMode, true);
        var buf = f.readAllSync();
        f.close();
        if (buf === null || buf === undefined) return null;
        var text = (typeof buf === "string") ? buf : bytesToUtf8(new Uint8Array(buf));
        if (text.length && text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        return text;
    } catch (e) {
        debug("读文件失败 " + path + "：" + e);
        return null;
    }
}

function writeTextFile(path, text) {
    try {
        var f = new File(path, File.WriteMode, true);
        f.writeSync(String(text));
        f.close();
        return true;
    } catch (e) {
        logError("写文件失败 " + path + "：" + e);
        return false;
    }
}

/* ---------------------------------------------------------------------------
 * 1.1 二进制文件 + ZIP 解压
 * 改编自 xyz_v3/src/core/zip.js：纯 JS 的 UTF-8 / Base64 / DEFLATE / ZIP 读取。
 * LSE 0.13.2 的文件对象支持二进制（new File(path, mode, true)），
 * 用 data.toBase64 / data.fromBase64 在 ByteBuffer 与字节数组之间转换。
 * ------------------------------------------------------------------------- */

function bytesFromBuffer(buf) {
    if (buf === null || buf === undefined) return null;
    if (typeof buf === "string") {
        var outS = [], k;
        for (k = 0; k < buf.length; k++) outS.push(buf.charCodeAt(k) & 0xff);
        return outS;
    }
    var isAb = false;
    try { isAb = (typeof ArrayBuffer !== "undefined" && buf instanceof ArrayBuffer); } catch (eAb) { }
    if (isAb) {
        var u8 = new Uint8Array(buf), out = [], i;
        for (i = 0; i < u8.length; i++) out.push(u8[i] & 0xff);
        return out;
    }
    /* LSE 的 ByteBuffer：优先用 data.toBase64 桥接（xyz_v3 已验证） */
    try {
        if (typeof data !== "undefined" && data && typeof data.toBase64 === "function") {
            var b = zBase64Decode(data.toBase64(buf));
            if (b && b.length) return b;
        }
    } catch (e2) { }
    try {
        var u8b = new Uint8Array(buf), outb = [], j;
        for (j = 0; j < u8b.length; j++) outb.push(u8b[j] & 0xff);
        return outb;
    } catch (e3) { }
    return null;
}

function readBinaryFile(path) {
    try {
        if (typeof File === "undefined" || !File) return null;
        if (typeof File.exists === "function" && !fileExists(path)) return null;
        var f = new File(path, File.ReadMode, true);
        var buf = f.readAllSync();
        try { f.close(); } catch (e) { }
        return bytesFromBuffer(buf);
    } catch (e) {
        logError("读二进制文件失败 " + path + "：" + e);
        return null;
    }
}

function writeBinaryFile(path, bytes) {
    try {
        if (typeof data === "undefined" || !data || typeof data.fromBase64 !== "function") {
            logError("当前引擎不支持 data.fromBase64，无法写二进制文件。");
            return false;
        }
        var b64 = zBase64Encode(bytes || []);
        var buf;
        try { buf = data.fromBase64(b64, true); } catch (e) { buf = data.fromBase64(b64); }
        if (!buf) return false;
        var f = new File(path, File.WriteMode, true);
        var ok = f.writeSync(buf);
        try { f.close(); } catch (e2) { }
        return ok !== false;
    } catch (e) {
        logError("写二进制文件失败 " + path + "：" + e);
        return false;
    }
}

function ensureDirPath(path) {
    try {
        if (!path || isDir(path)) return true;
        if (typeof File !== "undefined" && File && typeof File.createDir === "function") {
            return File.createDir(path) !== false;
        }
    } catch (e) {
        debug("创建目录失败 " + path + "：" + e);
    }
    return false;
}

function deleteFile(path) {
    try {
        if (typeof File !== "undefined" && File && typeof File.delete === "function") {
            var r = File.delete(path);
            return r === true || r === 1;
        }
    } catch (e) { debug("删除失败 " + path + "：" + e); }
    return false;
}

function renameFile(from, to) {
    try {
        if (typeof File !== "undefined" && File && typeof File.rename === "function") {
            var r = File.rename(from, to);
            return r === true || r === 1;
        }
    } catch (e) { debug("重命名失败 " + from + " -> " + to + "：" + e); }
    return false;
}

var Z_B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function zUtf8Encode(text) {
    var s = text === undefined || text === null ? "" : String(text);
    var u = utf8ToBytes(s), out = [], i;
    for (i = 0; i < u.length; i++) out.push(u[i] & 0xff);
    return out;
}

function zUtf8Decode(bytes) {
    var b = bytes || [];
    var u = new Uint8Array(b.length), i;
    for (i = 0; i < b.length; i++) u[i] = b[i] & 0xff;
    return bytesToUtf8(u);
}

function zBase64Encode(bytes) {
    var b = bytes || [];
    var out = "", i = 0;
    for (; i + 2 < b.length; i += 3) {
        var n = ((b[i] & 0xff) << 16) | ((b[i + 1] & 0xff) << 8) | (b[i + 2] & 0xff);
        out += Z_B64_CHARS.charAt((n >> 18) & 63) + Z_B64_CHARS.charAt((n >> 12) & 63)
            + Z_B64_CHARS.charAt((n >> 6) & 63) + Z_B64_CHARS.charAt(n & 63);
    }
    var left = b.length - i;
    if (left === 1) {
        var n1 = (b[i] & 0xff) << 16;
        out += Z_B64_CHARS.charAt((n1 >> 18) & 63) + Z_B64_CHARS.charAt((n1 >> 12) & 63) + "==";
    } else if (left === 2) {
        var n2 = ((b[i] & 0xff) << 16) | ((b[i + 1] & 0xff) << 8);
        out += Z_B64_CHARS.charAt((n2 >> 18) & 63) + Z_B64_CHARS.charAt((n2 >> 12) & 63)
            + Z_B64_CHARS.charAt((n2 >> 6) & 63) + "=";
    }
    return out;
}

function zBase64Decode(text) {
    var s = String(text === undefined || text === null ? "" : text).replace(/[^A-Za-z0-9+/=]/g, "");
    var out = [], buf = 0, bits = 0, i;
    for (i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (ch === "=") break;
        var v = Z_B64_CHARS.indexOf(ch);
        if (v < 0) continue;
        buf = (buf << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((buf >> bits) & 0xff);
        }
    }
    return out;
}

/* ---- DEFLATE ---- */
var Z_LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
var Z_LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
var Z_DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
var Z_DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
var Z_CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function zHuffman(lengths, n) {
    var count = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    var i;
    for (i = 0; i < n; i++) count[lengths[i]]++;
    count[0] = 0;
    var offs = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    var total = 0;
    for (i = 1; i < 16; i++) { offs[i] = total; total += count[i]; }
    var symbol = [];
    for (i = 0; i < n; i++) if (lengths[i] !== 0) symbol[offs[lengths[i]]++] = i;
    return { count: count, symbol: symbol };
}

function zInflateRaw(bytes) {
    var src = bytes || [];
    var pos = 0, bitBuf = 0, bitCnt = 0;

    function bits(n) {
        while (bitCnt < n) {
            if (pos >= src.length) throw new Error("数据提前结束");
            bitBuf |= (src[pos++] & 0xff) << bitCnt;
            bitCnt += 8;
        }
        var v = bitBuf & ((1 << n) - 1);
        bitBuf >>>= n;
        bitCnt -= n;
        return v;
    }

    function decode(h) {
        var code = 0, first = 0, index = 0, len;
        for (len = 1; len < 16; len++) {
            code |= bits(1);
            var cnt = h.count[len];
            if (code - cnt < first) return h.symbol[index + (code - first)];
            index += cnt;
            first += cnt;
            first <<= 1;
            code <<= 1;
        }
        throw new Error("哈夫曼码非法");
    }

    var out = [];
    try {
        var last = 0;
        while (last === 0) {
            last = bits(1);
            var type = bits(2);
            if (type === 0) {
                bitBuf = 0;
                bitCnt = 0;
                if (pos + 4 > src.length) throw new Error("存储块头不完整");
                var len = (src[pos] & 0xff) | ((src[pos + 1] & 0xff) << 8);
                pos += 4;
                if (pos + len > src.length) throw new Error("存储块数据不完整");
                var k;
                for (k = 0; k < len; k++) out.push(src[pos + k] & 0xff);
                pos += len;
            } else if (type === 1) {
                var lit = [], dist = [], j;
                for (j = 0; j < 288; j++) lit.push(j < 144 ? 8 : j < 256 ? 9 : j < 280 ? 7 : 8);
                for (j = 0; j < 30; j++) dist.push(5);
                inflateBlock(zHuffman(lit, 288), zHuffman(dist, 30));
            } else if (type === 2) {
                var hlit = bits(5) + 257;
                var hdist = bits(5) + 1;
                var hclen = bits(4) + 4;
                var clen = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
                var i;
                for (i = 0; i < hclen; i++) clen[Z_CLEN_ORDER[i]] = bits(3);
                var ch = zHuffman(clen, 19);
                var lens = [];
                var total = hlit + hdist;
                while (lens.length < total) {
                    var sym = decode(ch);
                    if (sym < 16) {
                        lens.push(sym);
                    } else if (sym === 16) {
                        if (lens.length === 0) throw new Error("重复码出现在开头");
                        var prev = lens[lens.length - 1];
                        var rep = 3 + bits(2);
                        for (i = 0; i < rep; i++) lens.push(prev);
                    } else if (sym === 17) {
                        var rep2 = 3 + bits(3);
                        for (i = 0; i < rep2; i++) lens.push(0);
                    } else {
                        var rep3 = 11 + bits(7);
                        for (i = 0; i < rep3; i++) lens.push(0);
                    }
                }
                var litLens = lens.slice(0, hlit);
                var distLens = lens.slice(hlit, hlit + hdist);
                inflateBlock(zHuffman(litLens, hlit), zHuffman(distLens, hdist));
            } else {
                throw new Error("未知的块类型");
            }
        }
    } catch (e) {
        return { ok: false, data: [], message: String(e && e.message ? e.message : e) };
    }
    return { ok: true, data: out, message: "" };

    function inflateBlock(litH, distH) {
        for (;;) {
            var sym2 = decode(litH);
            if (sym2 < 256) {
                out.push(sym2);
            } else if (sym2 === 256) {
                return;
            } else {
                var li = sym2 - 257;
                if (li >= 29) throw new Error("长度码非法");
                var len2 = Z_LEN_BASE[li] + (Z_LEN_EXTRA[li] > 0 ? bits(Z_LEN_EXTRA[li]) : 0);
                var di = decode(distH);
                if (di >= 30) throw new Error("距离码非法");
                var dist2 = Z_DIST_BASE[di] + (Z_DIST_EXTRA[di] > 0 ? bits(Z_DIST_EXTRA[di]) : 0);
                if (dist2 > out.length) throw new Error("距离超出已解压数据");
                var start = out.length - dist2, ii;
                for (ii = 0; ii < len2; ii++) out.push(out[start + ii]);
            }
        }
    }
}

/* ---- ZIP 读取 ---- */
var Z_SIG_LOCAL = 0x04034b50;
var Z_SIG_CENTRAL = 0x02014b50;
var Z_SIG_EOCD = 0x06054b50;

function zRd16(b, i) { return (b[i] & 0xff) | ((b[i + 1] & 0xff) << 8); }
function zRd32(b, i) {
    return ((b[i] & 0xff) | ((b[i + 1] & 0xff) << 8) | ((b[i + 2] & 0xff) << 16) | ((b[i + 3] & 0xff) << 24)) >>> 0;
}

function zZipRead(bytes) {
    var b = bytes || [];
    try {
        var eocd = -1, i;
        for (i = b.length - 22; i >= 0 && i >= b.length - 22 - 65535; i--) {
            if (zRd32(b, i) === Z_SIG_EOCD) { eocd = i; break; }
        }
        if (eocd < 0) return { ok: false, entries: [], message: "不是有效的 zip（找不到目录结尾）" };

        var total = zRd16(b, eocd + 10);
        var ptr = zRd32(b, eocd + 16);
        var entries = [];
        for (i = 0; i < total; i++) {
            if (ptr + 46 > b.length) return { ok: false, entries: [], message: "zip 目录损坏" };
            if (zRd32(b, ptr) !== Z_SIG_CENTRAL) return { ok: false, entries: [], message: "zip 目录项签名错误" };
            var method = zRd16(b, ptr + 10);
            var compSize = zRd32(b, ptr + 20);
            var nameLen = zRd16(b, ptr + 28);
            var extraLen = zRd16(b, ptr + 30);
            var commentLen = zRd16(b, ptr + 32);
            var localOff = zRd32(b, ptr + 42);
            var name = zUtf8Decode(b.slice(ptr + 46, ptr + 46 + nameLen));
            ptr += 46 + nameLen + extraLen + commentLen;

            if (zRd32(b, localOff) !== Z_SIG_LOCAL) return { ok: false, entries: [], message: "条目头损坏: " + name };
            var lNameLen = zRd16(b, localOff + 26);
            var lExtraLen = zRd16(b, localOff + 28);
            var dataStart = localOff + 30 + lNameLen + lExtraLen;
            var raw = b.slice(dataStart, dataStart + compSize);

            var data;
            if (method === 0) {
                data = raw;
            } else if (method === 8) {
                var inf = zInflateRaw(raw);
                if (!inf.ok) return { ok: false, entries: [], message: "解压失败(" + name + "): " + inf.message };
                data = inf.data;
            } else {
                return { ok: false, entries: [], message: "不支持的压缩方式 " + method + "（" + name + "）" };
            }
            entries.push({ name: name, data: data });
        }
        return { ok: true, entries: entries, message: "" };
    } catch (e) {
        return { ok: false, entries: [], message: String(e && e.message ? e.message : e) };
    }
}

/* ---------------------------------------------------------------------------
 * 2. 配置
 * ------------------------------------------------------------------------- */

function loadConfig() {
    var text = readTextFile(CONFIG_PATH);
    var raw = null;
    if (text) {
        try { raw = JSON.parse(text); } catch (e) {
            logWarn("config.json 解析失败，使用默认配置：" + e);
            writeTextFile(CONFIG_PATH + ".bad", text);
        }
    }
    if (!isObj(raw)) raw = {};
    var cfg = {};
    var k;
    for (k in DEFAULT_CONFIG) {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, k)) continue;
        cfg[k] = (raw[k] === undefined || raw[k] === null) ? DEFAULT_CONFIG[k] : raw[k];
    }
    /* 类型收敛 */
    cfg.COMMAND = trimStr(cfg.COMMAND) || "mypack";
    cfg.COMMAND = cfg.COMMAND.replace(/^\//, "").toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!cfg.COMMAND) cfg.COMMAND = "mypack";
    cfg.SERVER_ROOT = String(cfg.SERVER_ROOT || ".");
    cfg.WORLD_NAME = trimStr(cfg.WORLD_NAME);
    cfg.LOG_FILE = trimStr(cfg.LOG_FILE) || "./logs/latest.log";
    cfg.SCAN_WORLD_DIRS = !!cfg.SCAN_WORLD_DIRS;
    cfg.SCAN_SERVER_DIRS = !!cfg.SCAN_SERVER_DIRS;
    cfg.SCAN_DEVELOPMENT_DIRS = !!cfg.SCAN_DEVELOPMENT_DIRS;
    if (!isArray(cfg.EXCLUDE_PREFIXES)) cfg.EXCLUDE_PREFIXES = DEFAULT_CONFIG.EXCLUDE_PREFIXES.slice();
    cfg.ACCESS_MODE = trimStr(cfg.ACCESS_MODE).toLowerCase();
    if (cfg.ACCESS_MODE !== "all" && cfg.ACCESS_MODE !== "whitelist" && cfg.ACCESS_MODE !== "op") cfg.ACCESS_MODE = "all";
    if (!isArray(cfg.WHITELIST)) cfg.WHITELIST = [];
    cfg.AUTO_APPLY = !!cfg.AUTO_APPLY;
    cfg.SELF_TEST_ON_START = !!cfg.SELF_TEST_ON_START;
    cfg.SELF_TEST_FUNCTION = trimStr(cfg.SELF_TEST_FUNCTION);
    cfg.ANALYZE_RETRY_TIMES = Math.max(0, Math.min(120, parseInt(cfg.ANALYZE_RETRY_TIMES, 10) || 20));
    cfg.ANALYZE_RETRY_MS = Math.max(500, Math.min(30000, parseInt(cfg.ANALYZE_RETRY_MS, 10) || 3000));
    cfg.IMPORT_ENABLED = !!cfg.IMPORT_ENABLED;
    cfg.IMPORT_DIR = trimStr(cfg.IMPORT_DIR) || "mypack";
    cfg.IMPORT_DONE = trimStr(cfg.IMPORT_DONE).toLowerCase();
    if (cfg.IMPORT_DONE !== "keep" && cfg.IMPORT_DONE !== "delete") cfg.IMPORT_DONE = "rename";
    cfg.IMPORT_RENAME_SUFFIX = trimStr(cfg.IMPORT_RENAME_SUFFIX) || ".imported";
    cfg.IMPORT_TARGET = "development";
    cfg.DEBUG = !!cfg.DEBUG;
    CFG = cfg;
    /* 首次生成 / 补全缺失键 */
    if (!text || text.indexOf("\"COMMAND\"") < 0 || text.indexOf("\"IMPORT_DIR\"") < 0) {
        writeTextFile(CONFIG_PATH, JSON.stringify(cfg, null, 4) + "\n");
    }
    return cfg;
}

function isOp(player) {
    if (!player || typeof player.isOP !== "function") return false;
    try {
        var r = player.isOP();
        return r === true || r === 1;
    } catch (e) {
        return false;
    }
}

function accessDenied(player) {
    if (!player) return false;
    if (isOp(player)) return false;
    var mode = (CFG && CFG.ACCESS_MODE) || "all";
    if (mode === "op") return true;
    if (mode !== "whitelist") return false;
    var list = CFG.WHITELIST || [], i;
    var name = "", xuid = "";
    try { name = String(player.name || "").toLowerCase(); } catch (e) { }
    try { xuid = String(player.xuid || "").toLowerCase(); } catch (e2) { }
    for (i = 0; i < list.length; i++) {
        var v = String(list[i] || "").toLowerCase().replace(/^\s+|\s+$/g, "");
        if (!v) continue;
        if ((name && v === name) || (xuid && v === xuid)) return false;
    }
    return true;
}

/* ---------------------------------------------------------------------------
 * 3. 世界
 * ------------------------------------------------------------------------- */

function readLevelName() {
    var text = readTextFile(rootPath("server.properties"));
    if (!text) return "";
    var lines = text.split(/\r?\n/), i;
    for (i = 0; i < lines.length; i++) {
        var ln = lines[i];
        var at = ln.indexOf("=");
        if (at <= 0) continue;
        var key = trimStr(ln.slice(0, at));
        if (key !== "level-name") continue;
        var val = ln.slice(at + 1);
        /* server.properties 是 UTF-8，不转义；直接去空白 */
        return trimStr(val);
    }
    return "";
}

function resolveWorld() {
    var name = trimStr((CFG && CFG.WORLD_NAME) || "");
    if (!name) name = readLevelName();
    if (!name) name = "Bedrock level";
    WORLD.name = name;
    var rel = "worlds/" + name;
    if (!isDir(rootPath(rel)) && isDir(rootPath(name))) rel = name;
    WORLD.dir = rel;
    WORLD.valid = isDir(rootPath(rel));
    if (!WORLD.valid) logError("世界目录不存在：" + rootPath(rel) + "（检查 server.properties 的 level-name 或 WORLD_NAME）");
}

/* ---------------------------------------------------------------------------
 * 4. 版本号
 * ------------------------------------------------------------------------- */

function toVersionArray(v) {
    var out = [0, 0, 0], i;
    if (isArray(v)) {
        for (i = 0; i < 3; i++) out[i] = parseInt(v[i], 10) || 0;
        return out;
    }
    if (typeof v === "number") return [Math.floor(v), 0, 0];
    if (typeof v === "string") {
        var parts = v.replace(/^v/i, "").split(".");
        for (i = 0; i < 3; i++) out[i] = parseInt(parts[i], 10) || 0;
        return out;
    }
    return out;
}

function versionStr(v) {
    return toVersionArray(v).join(".");
}

function compareVersion(a, b) {
    var x = toVersionArray(a), y = toVersionArray(b), i;
    for (i = 0; i < 3; i++) {
        if (x[i] > y[i]) return 1;
        if (x[i] < y[i]) return -1;
    }
    return 0;
}

function versionText(v) {
    return toVersionArray(v).join(".");
}

/* ---------------------------------------------------------------------------
 * 5. 扫描
 * ------------------------------------------------------------------------- */

function isExcludedDir(name) {
    var low = String(name || "").toLowerCase();
    if (!low || low.charAt(0) === ".") return true;
    var pre = (CFG && CFG.EXCLUDE_PREFIXES) || [], i;
    for (i = 0; i < pre.length; i++) {
        var p = String(pre[i] || "").toLowerCase().replace(/^\s+|\s+$/g, "");
        if (p && low.indexOf(p) === 0) return true;
    }
    return false;
}

function loadManifest(packPath) {
    var names = ["manifest.json", "pack_manifest.json"], i;
    for (i = 0; i < names.length; i++) {
        var text = readTextFile(packPath + "/" + names[i]);
        if (text === null) continue;
        var m;
        try { m = JSON.parse(text); } catch (e) {
            return { error: names[i] + " 解析失败：" + e };
        }
        if (!isObj(m)) return { error: names[i] + " 不是对象" };
        var h = m.header || {};
        if (!h.uuid) return { error: names[i] + " 缺少 header.uuid" };
        var uuid = String(h.uuid).toLowerCase().replace(/^\s+|\s+$/g, "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) {
            return { error: names[i] + " 的 header.uuid 格式不对：" + uuid };
        }
        return {
            uuid: uuid,
            name: trimStr(h.name) || null,
            version: toVersionArray(h.version),
            minEngine: h.min_engine_version === undefined ? [0, 0, 0] : toVersionArray(h.min_engine_version),
            formatVersion: m.format_version,
            modules: isArray(m.modules) ? m.modules : []
        };
    }
    return null;
}

function addScannedPack(info) {
    var uuid = info.uuid;
    var entry = SCAN.byUuid[uuid];
    if (!entry) {
        entry = { uuid: uuid, name: info.name, type: info.type, namePriority: 99, versions: {} };
        SCAN.byUuid[uuid] = entry;
    }
    if (entry.type !== info.type) {
        logWarn("同一个 UUID 同时出现在行为包和资源包目录：" + uuid + "（按 " + entry.type + " 处理）");
    }
    if (info.priority <= entry.namePriority) {
        entry.name = info.name;
        entry.namePriority = info.priority;
    }
    var old = entry.versions[info.versionStr];
    if (!old || info.priority < old.priority || (info.priority === old.priority && info.path.length < old.path.length)) {
        entry.versions[info.versionStr] = {
            version: info.version.slice(),
            versionStr: info.versionStr,
            path: info.path,
            source: info.source,
            priority: info.priority,
            minEngine: info.minEngine
        };
    }
}

function scanPackDir(baseRel, type, source, priority) {
    var base = rootPath(baseRel);
    if (!isDir(base)) return;
    SCAN.dirs.push(baseRel);
    var names = listDir(base), i, j;
    for (i = 0; i < names.length; i++) {
        var name = String(names[i] || "");
        if (!name) continue;
        if (isExcludedDir(name)) { SCAN.filtered++; continue; }
        var rel = baseRel + "/" + name;
        var abs = rootPath(rel);
        if (!isDir(abs)) continue;

        var packRel = rel, packAbs = abs;
        var man = loadManifest(abs);
        if (man === null) {
            /* 少数整合包会多套一层目录，向下找一层 */
            var subs = listDir(abs), found = false;
            for (j = 0; j < subs.length && !found; j++) {
                var subName = String(subs[j] || "");
                if (!subName || subName.charAt(0) === ".") continue;
                var subAbs = abs + "/" + subName;
                if (!isDir(subAbs)) continue;
                var m2 = loadManifest(subAbs);
                if (m2 && !m2.error) {
                    man = m2;
                    packRel = rel + "/" + subName;
                    packAbs = subAbs;
                    found = true;
                }
            }
            if (!found) {
                SCAN.skipped.push({ path: packRel, reason: "没有 manifest.json" });
                debug("跳过（无 manifest）：" + packRel);
                continue;
            }
        }
        if (man.error) {
            SCAN.skipped.push({ path: packRel, reason: man.error });
            continue;
        }
        addScannedPack({
            uuid: man.uuid,
            name: man.name || name,
            version: man.version,
            versionStr: versionText(man.version),
            path: packRel,
            source: source,
            priority: priority,
            minEngine: man.minEngine,
            type: type,
            modules: man.modules
        });
        debug("发现包：" + man.name + " v" + versionText(man.version) + " [" + source + "] " + packRel);
    }
}

function scanAll() {
    SCAN = { byUuid: {}, skipped: [], filtered: 0, dirs: [] };
    if (CFG.SCAN_WORLD_DIRS && WORLD.valid) {
        scanPackDir(WORLD.dir + "/behavior_packs", TYPE_BP, "world", 0);
        scanPackDir(WORLD.dir + "/resource_packs", TYPE_RP, "world", 0);
    }
    if (CFG.SCAN_DEVELOPMENT_DIRS) {
        scanPackDir("development_behavior_packs", TYPE_BP, "development", 1);
        scanPackDir("development_resource_packs", TYPE_RP, "development", 1);
    }
    if (CFG.SCAN_SERVER_DIRS) {
        scanPackDir("behavior_packs", TYPE_BP, "server", 2);
        scanPackDir("resource_packs", TYPE_RP, "server", 2);
    }
}

/* ---------------------------------------------------------------------------
 * 6. 状态文件（每个 UUID 一条，selected = 版本号或 null）
 * ------------------------------------------------------------------------- */

function emptyState() {
    return { version: 2, world: "", updatedAt: "", uuids: {} };
}

function normalizeState(raw) {
    var st = emptyState();
    if (!isObj(raw)) return st;
    st.world = String(raw.world || "");
    st.updatedAt = String(raw.updatedAt || "");
    st.uuids = {};

    /* 兼容最早的 v1 结构：packs[uuid] = {enabled, version, ...} */
    if (isObj(raw.uuids)) {
        var ids = Object.keys(raw.uuids), i;
        for (i = 0; i < ids.length; i++) {
            var uuid = ids[i].toLowerCase();
            var rec = raw.uuids[ids[i]];
            if (!isObj(rec) || !isObj(rec.versions)) continue;
            var versions = {}, vs = Object.keys(rec.versions), j;
            for (j = 0; j < vs.length; j++) {
                var vr = rec.versions[vs[j]];
                if (!isObj(vr)) continue;
                versions[vs[j]] = {
                    version: toVersionArray(vr.version),
                    path: String(vr.path || ""),
                    source: String(vr.source || ""),
                    priority: vr.priority === undefined ? 9 : Number(vr.priority),
                    minEngine: toVersionArray(vr.minEngine || [0, 0, 0]),
                    lastSeen: String(vr.lastSeen || ""),
                    missing: !!vr.missing
                };
            }
            var selected = rec.selected === undefined ? null : rec.selected;
            if (selected !== null && !versions[String(selected)]) selected = null;
            st.uuids[uuid] = {
                name: String(rec.name || uuid),
                type: rec.type === TYPE_RP ? TYPE_RP : TYPE_BP,
                selected: selected === null ? null : String(selected),
                auto: rec.auto === undefined ? true : !!rec.auto,
                everSelected: rec.everSelected === undefined ? (selected !== null) : !!rec.everSelected,
                firstSeen: String(rec.firstSeen || ""),
                lastSeen: String(rec.lastSeen || ""),
                versions: versions,
                status: rec.status || "unknown",
                statusDetail: String(rec.statusDetail || ""),
                statusAt: String(rec.statusAt || ""),
                pendingRestart: !!rec.pendingRestart,
                loadedVersion: String(rec.loadedVersion || ""),
                loadedPath: String(rec.loadedPath || "")
            };
        }
        return st;
    }

    if (isObj(raw.packs)) {
        var keys = Object.keys(raw.packs), k;
        for (k = 0; k < keys.length; k++) {
            var u = keys[k].toLowerCase();
            var old = raw.packs[keys[k]];
            if (!isObj(old)) continue;
            var vstr = old.versionStr ? String(old.versionStr) : versionText(old.version || [0, 0, 0]);
            var vers = {};
            vers[vstr] = {
                version: toVersionArray(old.version),
                path: String(old.path || ""),
                source: String(old.source || ""),
                priority: old.priority === undefined ? 9 : Number(old.priority),
                minEngine: [0, 0, 0],
                lastSeen: String(old.lastSeen || ""),
                missing: false
            };
            st.uuids[u] = {
                name: String(old.name || u),
                type: old.type === TYPE_RP ? TYPE_RP : TYPE_BP,
                selected: old.enabled ? vstr : null,
                auto: false,
                everSelected: true,
                firstSeen: String(old.firstSeen || ""),
                lastSeen: String(old.lastSeen || ""),
                versions: vers,
                status: "unknown",
                statusDetail: "",
                statusAt: "",
                pendingRestart: false,
                loadedVersion: "",
                loadedPath: ""
            };
        }
    }
    return st;
}

function loadState() {
    var text = readTextFile(STATE_PATH);
    var raw = null;
    if (text) {
        try { raw = JSON.parse(text); } catch (e) {
            logWarn("packs.json 解析失败，已备份为 packs.json.bad 并重建：" + e);
            writeTextFile(STATE_PATH + ".bad", text);
            raw = null;
        }
    }
    STATE = normalizeState(raw);
    return STATE;
}

function saveState() {
    if (!STATE) return;
    STATE.updatedAt = nowText();
    STATE.world = WORLD.name;
    writeTextFile(STATE_PATH, JSON.stringify(STATE, null, 2) + "\n");
}

function newestVersionKey(rec, includeMissing) {
    var best = null, bestVer = null, keys = Object.keys(rec.versions || {}), i;
    for (i = 0; i < keys.length; i++) {
        var vr = rec.versions[keys[i]];
        if (!vr) continue;
        if (!includeMissing && vr.missing) continue;
        if (bestVer === null || compareVersion(vr.version, bestVer) > 0) {
            bestVer = vr.version.slice();
            best = keys[i];
        }
    }
    return best;
}

function selectedVersionRecord(rec) {
    if (!rec || rec.selected === null || rec.selected === undefined) return null;
    return rec.versions[rec.selected] || null;
}

function enabledCount(type) {
    var groups = 0, enabled = 0, versions = 0, ids = Object.keys(STATE.uuids), i;
    for (i = 0; i < ids.length; i++) {
        var rec = STATE.uuids[ids[i]];
        if (rec.type !== type) continue;
        groups++;
        versions += Object.keys(rec.versions).length;
        var vr = selectedVersionRecord(rec);
        if (vr && !vr.missing) enabled++;
    }
    return { groups: groups, enabled: enabled, versions: versions };
}

/* ---------------------------------------------------------------------------
 * 7. 合并扫描结果到状态
 * ------------------------------------------------------------------------- */

function reconcile() {
    var now = isoTimestamp();
    var stats = { newUuids: 0, newVersions: 0, missingVersions: 0, lostUuids: 0 };
    var ids = Object.keys(SCAN.byUuid), i, j;
    var seen = {};

    for (i = 0; i < ids.length; i++) {
        var uuid = ids[i];
        var sp = SCAN.byUuid[uuid];
        seen[uuid] = true;
        var rec = STATE.uuids[uuid];
        if (!rec) {
            rec = {
                name: sp.name, type: sp.type, selected: null, auto: true, everSelected: false,
                firstSeen: now, lastSeen: now, versions: {},
                status: "unknown", statusDetail: "", statusAt: "", pendingRestart: false,
                loadedVersion: "", loadedPath: ""
            };
            STATE.uuids[uuid] = rec;
            stats.newUuids++;
        }
        if (!rec.name) rec.name = sp.name;
        rec.type = sp.type;
        rec.lastSeen = now;

        var vkeys = Object.keys(sp.versions);
        for (j = 0; j < vkeys.length; j++) {
            var vs = vkeys[j];
            var sv = sp.versions[vs];
            var vr = rec.versions[vs];
            if (!vr) {
                rec.versions[vs] = {
                    version: sv.version.slice(),
                    path: sv.path,
                    source: sv.source,
                    priority: sv.priority,
                    minEngine: sv.minEngine,
                    lastSeen: now,
                    missing: false
                };
                stats.newVersions++;
            } else {
                vr.version = sv.version.slice();
                vr.path = sv.path;
                vr.source = sv.source;
                vr.priority = sv.priority;
                vr.minEngine = sv.minEngine;
                vr.lastSeen = now;
                vr.missing = false;
            }
        }
        var olds = Object.keys(rec.versions);
        for (j = 0; j < olds.length; j++) {
            if (!sp.versions[olds[j]]) {
                if (!rec.versions[olds[j]].missing) stats.missingVersions++;
                rec.versions[olds[j]].missing = true;
            }
        }

        if (rec.selected === undefined) rec.selected = null;
        if (rec.auto === undefined) rec.auto = true;
        if (rec.selected !== null && !rec.versions[rec.selected]) rec.selected = null;

        var newest = newestVersionKey(rec, false);

        /* 首次发现：默认启用最新版本 */
        if (rec.selected === null && rec.everSelected !== true) {
            rec.selected = newest;
            rec.auto = true;
        } else if (rec.auto && newest) {
            /* 自动选择模式：有新版本就切到新的；选中的版本没了就退回现有最新 */
            var cur = rec.selected === null ? null : rec.versions[rec.selected];
            if (cur === null || cur.missing || compareVersion(rec.versions[newest].version, cur.version) > 0) {
                if (cur === null || compareVersion(rec.versions[newest].version, cur.version) > 0 || cur.missing) {
                    rec.selected = newest;
                    rec.auto = true;
                }
            }
        }
        if (rec.selected !== null) rec.everSelected = true;
    }

    var all = Object.keys(STATE.uuids);
    for (i = 0; i < all.length; i++) {
        if (seen[all[i]]) continue;
        var lost = STATE.uuids[all[i]];
        var lv = Object.keys(lost.versions);
        for (j = 0; j < lv.length; j++) lost.versions[lv[j]].missing = true;
        if (!lost.firstMissing) stats.lostUuids++;
        lost.firstMissing = true;
    }

    logInfo("扫描结果：行为包 " + enabledCount(TYPE_BP).groups + " 个 UUID（" +
        enabledCount(TYPE_BP).versions + " 个版本），资源包 " + enabledCount(TYPE_RP).groups +
        " 个 UUID（" + enabledCount(TYPE_RP).versions + " 个版本）；排除官方/编辑器目录 " +
        SCAN.filtered + " 个；跳过 " + SCAN.skipped.length + " 个目录。" +
        (stats.newUuids || stats.newVersions ? " 新增 " + stats.newUuids + " 个 UUID / " + stats.newVersions + " 个版本。" : ""));
    if (SCAN.skipped.length) {
        var sk = [];
        for (i = 0; i < SCAN.skipped.length && i < 6; i++) sk.push(SCAN.skipped[i].path + "（" + SCAN.skipped[i].reason + "）");
        logInfo("跳过的目录：" + sk.join("；") + (SCAN.skipped.length > 6 ? " 等" : ""));
    }
}

/* ---------------------------------------------------------------------------
 * 8. 写入世界包 JSON
 * ------------------------------------------------------------------------- */

function entryId(e) {
    if (!isObj(e)) return "";
    return String(e.pack_id || "").toLowerCase().replace(/^\s+|\s+$/g, "");
}

function normalizeEntriesForKey(arr) {
    var out = [], i;
    if (!isArray(arr)) return out;
    for (i = 0; i < arr.length; i++) {
        var e = arr[i];
        if (!isObj(e)) continue;
        var id = entryId(e);
        if (!id) continue;
        out.push({ pack_id: id, version: toVersionArray(e.version).join(".") });
    }
    out.sort(function (a, b) {
        if (a.pack_id === b.pack_id) return a.version < b.version ? -1 : (a.version > b.version ? 1 : 0);
        return a.pack_id < b.pack_id ? -1 : 1;
    });
    return out;
}

function applyWorldJson() {
    var changed = [];
    APPLY.lastChanged = [];
    if (!WORLD.valid) {
        logWarn("世界目录无效，跳过写入世界包配置。");
        return changed;
    }
    var types = [TYPE_BP, TYPE_RP], t;
    for (t = 0; t < types.length; t++) {
        var type = types[t];
        var rel = WORLD.dir + "/" + TYPE_FILE[type];
        var file = rootPath(rel);
        var text = readTextFile(file);
        var original = [];
        if (text !== null) {
            try {
                var parsed = JSON.parse(text);
                if (isArray(parsed)) original = parsed;
                else logWarn(rel + " 不是数组，按空数组处理。");
            } catch (e) {
                logWarn(rel + " 解析失败，按空数组处理：" + e);
                writeTextFile(file + ".bad", text);
            }
        }

        var foreign = [], managed = [], i;
        var foreignIndex = {};
        for (i = 0; i < original.length; i++) {
            var e = original[i];
            if (!isObj(e)) continue;
            var id = entryId(e);
            if (!id) continue;
            var rec = STATE.uuids[id];
            if (rec && rec.type === type) continue; /* 由本插件重建 */
            var ver = toVersionArray(e.version);
            if (foreignIndex[id] === undefined) {
                foreignIndex[id] = foreign.length;
                foreign.push({ pack_id: e.pack_id, version: ver });
            } else {
                var fi = foreignIndex[id];
                if (compareVersion(ver, foreign[fi].version) > 0) foreign[fi].version = ver;
            }
        }

        var ids = Object.keys(STATE.uuids);
        for (i = 0; i < ids.length; i++) {
            var r = STATE.uuids[ids[i]];
            if (r.type !== type || r.selected === null) continue;
            var vr = r.versions[r.selected];
            if (!vr || vr.missing) continue;
            managed.push({ pack_id: ids[i], version: vr.version.slice() });
        }
        managed.sort(function (a, b) {
            var na = String(STATE.uuids[a.pack_id].name || "").toLowerCase();
            var nb = String(STATE.uuids[b.pack_id].name || "").toLowerCase();
            return na < nb ? -1 : (na > nb ? 1 : 0);
        });

        var desired = foreign.concat(managed);
        if (!original.length && !desired.length) continue;
        if (jsonOf(normalizeEntriesForKey(original)) === jsonOf(normalizeEntriesForKey(desired))) continue;

        if (text !== null) writeTextFile(file + ".autopack.bak", text);
        var outText = JSON.stringify(desired, null, 2) + "\n";
        if (writeTextFile(file, outText)) {
            changed.push(rel + "（" + desired.length + " 条）");
            logInfo("写入 " + rel + "：" + desired.length + " 条（托管 " + managed.length + "，保留 " + foreign.length + "）");
        }
    }
    APPLY.lastChanged = changed;
    if (!changed.length) logInfo("世界包配置无需改动。");
    return changed;
}

/* ---------------------------------------------------------------------------
 * 9. 日志解析 / 状态判定
 * ------------------------------------------------------------------------- */

function readLogText() {
    var path = rootPath(CFG.LOG_FILE || "./logs/latest.log");
    var text = readTextFile(path);
    if (text !== null) return text;
    /* 配置的路径不存在时，退到 logs/latest.log */
    text = readTextFile(rootPath("logs/latest.log"));
    if (text !== null) return text;
    return null;
}

function parsePackLine(line) {
    var e = {
        raw: String(line || ""),
        index: -1,
        uuid: "",
        versionStr: "",
        name: "",
        path: "",
        engineVersion: ""
    };
    var m = e.raw.match(/Pack Stack - \[(\d+)\]/);
    if (m) e.index = parseInt(m[1], 10);
    var idx = e.raw.indexOf("Pack Stack - [");
    var rest = idx >= 0 ? e.raw.slice(idx + 13) : e.raw;
    var mu = rest.match(/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/);
    if (mu) {
        e.uuid = mu[1].toLowerCase();
        var after = rest.slice(rest.indexOf(mu[0]) + mu[0].length);
        var mv = after.match(/^[_\-@\s]*v?(\d+(?:\.\d+){0,3})/);
        if (mv) e.versionStr = mv[1];
    }
    var mp = rest.match(/\[path\]\[([^\]]*)\]/);
    if (mp) e.path = mp[1];
    else {
        var mp2 = rest.match(/((?:worlds[\/\\][^\]\s]+|development_(?:behavior|resource)_packs[\/\\][^\]\s]+|(?:behavior|resource)_packs[\/\\][^\]\s]+)[^\]\s]*)/);
        if (mp2) e.path = mp2[1];
    }
    var mn = rest.match(/\[name\]\[([^\]]*)\]/);
    if (mn) e.name = mn[1];
    else {
        /* 实测格式：[SERVER] Pack Stack - [00][AutoPackTest] [packid_ver][uuid_1.0.0] [path][...] */
        var mn2 = rest.match(/^\[\d+\]\[([^\]]*)\]/);
        if (mn2) e.name = mn2[1];
    }
    return e;
}

function parsePackStack(text) {
    var lines = String(text || "").split(/\r?\n/);
    var idxs = [], i;
    for (i = 0; i < lines.length; i++) {
        if (lines[i].indexOf("Pack Stack - [") >= 0) idxs.push(i);
    }
    if (!idxs.length) {
        for (i = lines.length - 1; i >= 0; i--) {
            if (lines[i].indexOf("Pack Stack - None") >= 0) {
                return { found: true, none: true, entries: [], lines: [lines[i]] };
            }
        }
        return { found: false, none: false, entries: [], lines: [] };
    }
    var last = idxs[idxs.length - 1];
    var start = last;
    for (i = idxs.length - 2; i >= 0; i--) {
        if (idxs[i] >= start - 4) start = idxs[i];
        else break;
    }
    var block = [], entries = [];
    for (i = start; i <= last; i++) {
        if (lines[i].indexOf("Pack Stack - [") < 0) continue;
        block.push(lines[i]);
        entries.push(parsePackLine(lines[i]));
    }
    return { found: true, none: false, entries: entries, lines: block };
}

function findEvidence(text, uuid, name) {
    var lines = String(text || "").split(/\r?\n/), i;
    var lowName = String(name || "").toLowerCase();
    for (i = lines.length - 1; i >= 0 && i > lines.length - 800; i--) {
        var L = lines[i];
        var low = L.toLowerCase();
        if (low.indexOf("pack") < 0) continue;
        var hit = (uuid && low.indexOf(uuid) >= 0) || (lowName && low.indexOf(lowName) >= 0);
        if (!hit) continue;
        if (/(fail|error|invalid|not found|ignored|can only be used|missing|unable|拒绝|失败)/i.test(L)) {
            return trimStr(L).slice(0, 240);
        }
    }
    return "";
}

function loadedEntry(uuid) {
    var stack = ANALYSIS.stack || [], i;
    for (i = 0; i < stack.length; i++) {
        if (stack[i].uuid === uuid) return stack[i];
    }
    return null;
}

function worldJsonHasVersion(uuid, type, ver) {
    var text = readTextFile(rootPath(WORLD.dir + "/" + TYPE_FILE[type]));
    if (text === null) return false;
    var arr;
    try { arr = JSON.parse(text); } catch (e) { return false; }
    if (!isArray(arr)) return false;
    var i;
    for (i = 0; i < arr.length; i++) {
        var e = arr[i];
        if (!isObj(e)) continue;
        if (entryId(e) !== String(uuid).toLowerCase()) continue;
        if (toVersionArray(e.version).join(".") === String(ver)) return true;
    }
    return false;
}

function finishAnalysis(st, text) {
    ANALYSIS.done = true;
    ANALYSIS.found = !!st.found;
    ANALYSIS.none = !!st.none;
    ANALYSIS.stack = st.entries || [];
    ANALYSIS.raw = (st.lines || []).join("\n");
    ANALYSIS.at = nowText();
    ANALYSIS.error = "";
    ANALYSIS.attempts = 0;

    var loaded = {}, i;
    for (i = 0; i < ANALYSIS.stack.length; i++) {
        var le = ANALYSIS.stack[i];
        if (le.uuid && !loaded[le.uuid]) loaded[le.uuid] = le;
    }

    var ids = Object.keys(STATE.uuids);
    for (i = 0; i < ids.length; i++) {
        var uuid = ids[i];
        var rec = STATE.uuids[uuid];
        var vr = selectedVersionRecord(rec);
        var hit = loaded[uuid] || null;
        var status = "unknown", detail = "";

        if (rec.type === TYPE_RP) {
            /* Pack Stack 只记录行为包；资源包由客户端加载，服务端日志不记录。
               这里校验世界配置是否真的写入了选中版本。 */
            if (rec.selected === null) {
                status = "disabled";
                detail = "已关闭";
            } else if (!vr || vr.missing) {
                status = "missing";
                detail = "选中版本 v" + rec.selected + " 在磁盘上找不到";
            } else if (!worldJsonHasVersion(uuid, TYPE_RP, rec.selected)) {
                status = "failed";
                detail = "world_resource_packs.json 里没有选中版本（写入失败或被删除）";
            } else {
                status = "written";
                detail = "世界配置已包含 v" + rec.selected + "；资源包由客户端加载，服务端日志不记录";
            }
            if (rec.pendingRestart && (status === "written" || status === "disabled")) {
                status = "pending";
                detail = rec.selected === null
                    ? "已关闭；重启后不再下发给客户端"
                    : "世界配置已更新；重启后生效（资源包由客户端加载）";
            }
        } else if (!st.found) {
            status = rec.selected === null ? "disabled" : "unknown";
            detail = "日志里没有找到 Pack Stack 记录（检查 LOG_FILE）";
        } else if (rec.selected === null) {
            status = "disabled";
            detail = "已关闭";
            if (hit) {
                status = "pending";
                detail = "已关闭，但日志显示仍在加载；重启后卸载";
            }
        } else if (!vr || vr.missing) {
            status = "missing";
            detail = "选中版本 v" + rec.selected + " 在磁盘上找不到";
        } else if (hit) {
            if (!hit.versionStr) {
                status = "loaded";
                detail = hit.path ? ("日志路径：" + hit.path) : "";
            } else if (hit.versionStr === rec.selected) {
                status = "loaded";
                detail = hit.path ? ("日志路径：" + hit.path) : "";
            } else {
                status = "failed";
                detail = "日志加载的是 v" + hit.versionStr + "，配置选的是 v" + rec.selected;
            }
        } else if (st.none || ANALYSIS.stack.length === 0) {
            if (APPLY.wroteThisStartup) {
                status = "pending";
                detail = "本次启动写入的配置尚未生效（日志无包栈），重启后生效";
            } else {
                status = "failed";
                detail = "日志里没有任何包（Pack Stack - None）";
            }
        } else {
            status = "failed";
            detail = findEvidence(text, uuid, rec.name) || "日志包栈里没有这个包";
        }

        if (rec.pendingRestart && (status === "written" || status === "disabled" || status === "failed")) {
            /* 运行期改过的包，重启前一律显示「需要重启」，避免重新扫描时把待生效状态冲掉。 */
            status = "pending";
        }

        rec.status = status;
        rec.statusDetail = detail;
        rec.statusAt = ANALYSIS.at;
        rec.pendingRestart = rec.pendingRestart || (status === "pending");
        rec.loadedVersion = hit && hit.versionStr ? hit.versionStr : "";
        rec.loadedPath = hit && hit.path ? hit.path : "";
    }

    ANALYSIS.unknown = [];
    for (i = 0; i < ANALYSIS.stack.length; i++) {
        var u = ANALYSIS.stack[i];
        if (u.uuid && !STATE.uuids[u.uuid]) ANALYSIS.unknown.push(u);
    }

    buildReport();
    saveState();
    logReport();
    if (APPLY.wroteThisStartup) {
        logInfo("提示：本次启动写入了世界包配置，若状态为「需要重启」，再重启一次即可生效。");
    }
    if (CFG.SELF_TEST_ON_START) runSelfTest(null, true);
}

function retryAnalysis() {
    if (ANALYSIS.attempts >= CFG.ANALYZE_RETRY_TIMES) {
        logWarn("等待包栈日志超时（" + CFG.ANALYZE_RETRY_TIMES + " 次），状态标记为未判定。可稍后用 /" + CFG.COMMAND + " status 重试。");
        finishAnalysis({ found: false, none: false, entries: [], lines: [] }, readLogText() || "");
        return;
    }
    ANALYSIS.attempts++;
    var ticks = Math.max(1, Math.ceil(CFG.ANALYZE_RETRY_MS / 50));
    TICK.analyzeAt = TICK.count + ticks;
    logInfo("日志里暂时没有 Pack Stack，稍后重试（" + ANALYSIS.attempts + "/" + CFG.ANALYZE_RETRY_TIMES + "）。");
}

function tryAnalyze(manual) {
    var text = readLogText();
    if (text === null) {
        if (manual) {
            finishAnalysis({ found: false, none: false, entries: [], lines: [] }, "");
            logWarn("读不到日志文件：" + rootPath(CFG.LOG_FILE));
            return;
        }
        retryAnalysis();
        return;
    }
    var st = parsePackStack(text);
    if (!st.found && !manual) {
        retryAnalysis();
        return;
    }
    if (!st.found && manual) {
        logWarn("日志里没有 Pack Stack 记录。");
    }
    finishAnalysis(st, text);
}

/* ---------------------------------------------------------------------------
 * 10. 报告
 * ------------------------------------------------------------------------- */

function statusLabel(s) { return STATUS_LABEL[s] || STATUS_LABEL.unknown; }
function statusIcon(s) { return STATUS_ICON[s] || STATUS_ICON.unknown; }
function statusColor(s) { return STATUS_COLOR[s] || STATUS_COLOR.unknown; }

function nameWithVersion(rec) {
    var n = String(rec.name || "");
    if (rec.selected === null) return n;
    var suf = " v" + rec.selected;
    if (n.length >= suf.length && n.toLowerCase().slice(-suf.length) === suf.toLowerCase()) return n;
    return n + suf;
}

/* 把扫描用的相对路径显示成 Windows 风格：\development_behavior_packs\AutoPackTest */
function displayPath(p) {
    var s = String(p || "").replace(/\//g, "\\");
    if (s && s.charAt(0) !== "\\") s = "\\" + s;
    return s;
}

/* 选中版本的路径；关闭状态则退回最新版本的路径，保证列表里每个包都能看到位置 */
function packPathForDisplay(rec) {
    var vr = selectedVersionRecord(rec);
    if (!vr) {
        var keys = Object.keys(rec.versions).sort(function (a, b) {
            return -compareVersion(rec.versions[a].version, rec.versions[b].version);
        });
        if (keys.length) vr = rec.versions[keys[0]];
    }
    return vr && vr.path ? displayPath(vr.path) : "";
}

function sortedRecords(type) {
    var out = [], ids = Object.keys(STATE.uuids), i;
    for (i = 0; i < ids.length; i++) {
        var rec = STATE.uuids[ids[i]];
        if (rec.type === type) { rec.uuid = ids[i]; out.push(rec); }
    }
    var order = { loaded: 0, written: 1, pending: 2, failed: 3, missing: 4, unknown: 5, disabled: 6 };
    out.sort(function (a, b) {
        var oa = order[a.status] === undefined ? 9 : order[a.status];
        var ob = order[b.status] === undefined ? 9 : order[b.status];
        if (oa !== ob) return oa - ob;
        var na = String(a.name || "").toLowerCase(), nb = String(b.name || "").toLowerCase();
        return na < nb ? -1 : (na > nb ? 1 : 0);
    });
    return out;
}

function buildReport() {
    var lines = [];
    lines.push("§6===== " + PLUGIN_TITLE + " 包加载状态 =====");
    lines.push("§7世界：§f" + WORLD.name + " §8(" + WORLD.dir + ")");
    if (APPLY.wroteThisStartup) lines.push("§7本次启动写入：§f" + APPLY.changed.join("，"));
    else lines.push("§7本次启动写入：§f无改动");
    if (ANALYSIS.error) lines.push("§c日志判定：§f" + ANALYSIS.error);
    else if (!ANALYSIS.done) lines.push("§6日志判定：§f尚未核对");

    var types = [TYPE_BP, TYPE_RP], t;
    for (t = 0; t < types.length; t++) {
        var type = types[t];
        var arr = sortedRecords(type);
        var c = { loaded: 0, written: 0, failed: 0, missing: 0, pending: 0, disabled: 0, unknown: 0 };
        var enabled = 0, i;
        for (i = 0; i < arr.length; i++) {
            var s = arr[i].status || "unknown";
            c[s] = (c[s] || 0) + 1;
            if (arr[i].selected !== null) enabled++;
        }
        lines.push("");
        lines.push("§e" + TYPE_LABEL[type] + " §7(" + arr.length + " 个 UUID，启用 " + enabled + ")：" +
            "§a成功 " + c.loaded + (type === TYPE_RP ? "  §b已写入 " + c.written : "") +
            "  §c失败 " + c.failed + "  §e缺失 " + c.missing +
            "  §6需重启 " + c.pending + "  §8未启用 " + c.disabled);
        for (i = 0; i < arr.length; i++) {
            var rec = arr[i];
            var vr = selectedVersionRecord(rec);
            var plainName = nameWithVersion(rec);
            var extra = "";
            if (rec.statusDetail) extra = " §7- " + rec.statusDetail;
            lines.push("  " + statusIcon(rec.status) + " §f" + plainName + " §8[" + statusLabel(rec.status) + "]" +
                (vr && vr.path ? " §8" + vr.path : "") + extra);
            var vkeys = Object.keys(rec.versions).sort(function (a, b) {
                return -compareVersion(STATE.uuids[rec.uuid].versions[a].version, STATE.uuids[rec.uuid].versions[b].version);
            });
            if (vkeys.length > 1) {
                var parts = [];
                for (var k = 0; k < vkeys.length; k++) {
                    var vv = rec.versions[vkeys[k]];
                    parts.push((vkeys[k] === rec.selected ? "●" : "○") + " v" + vkeys[k] + (vv.missing ? "（缺失）" : "") + " " + vv.path);
                }
                lines.push("      §8" + parts.join("  |  "));
            }
        }
    }

    if (ANALYSIS.unknown.length) {
        lines.push("");
        lines.push("§7日志中另有 " + ANALYSIS.unknown.length + " 个未托管包（保留，不由本插件管理）：");
        for (var q = 0; q < ANALYSIS.unknown.length; q++) {
            var ue = ANALYSIS.unknown[q];
            lines.push("  §8" + (ue.uuid || "?") + " v" + (ue.versionStr || "?") + " " + (ue.path || ""));
        }
    }
    lines.push("");
    lines.push("§8提示：/" + CFG.COMMAND + " 打开菜单；同一 UUID 只能选一个版本。");
    LAST_REPORT = { at: nowText(), lines: lines };
    return lines;
}

function logReport() {
    var i;
    logInfo("-------------------- 包加载状态 --------------------");
    for (i = 0; i < LAST_REPORT.lines.length; i++) logInfo(stripColor(LAST_REPORT.lines[i]));
    logInfo("----------------------------------------------------");
    writeReportFile();
}

function writeReportFile() {
    var out = [];
    out.push(PLUGIN_TITLE + " 报告 · 时间：" + nowText());
    out.push("");
    var i;
    for (i = 0; i < LAST_REPORT.lines.length; i++) out.push(stripColor(LAST_REPORT.lines[i]));
    out.push("");
    out.push("---- Pack Stack 原始行 ----");
    out.push(ANALYSIS.raw || "（无）");
    writeTextFile(REPORT_PATH, out.join("\n") + "\n");
}

function reportLines() {
    if (!LAST_REPORT.lines.length) buildReport();
    return LAST_REPORT.lines;
}

/* ---------------------------------------------------------------------------
 * 11. 选择 / 开关
 * ------------------------------------------------------------------------- */

function setSelected(uuid, ver) {
    var rec = STATE.uuids[uuid];
    if (!rec) return null;
    if (ver !== null && !rec.versions[ver]) return null;
    rec.selected = ver;
    rec.auto = false;
    if (ver !== null) rec.everSelected = true;
    applyWorldJson();
    var hit = loadedEntry(uuid);
    var res = { status: "disabled", detail: "已关闭", pending: false };
    if (rec.type === TYPE_RP) {
        if (ver === null) {
            res.status = "pending";
            res.detail = "已关闭；重启后不再下发给客户端";
            res.pending = true;
        } else if (rec.versions[ver].missing) {
            res.status = "missing";
            res.detail = "选中版本在磁盘上找不到";
        } else if (!worldJsonHasVersion(uuid, TYPE_RP, ver)) {
            res.status = "failed";
            res.detail = "世界配置写入失败（world_resource_packs.json 里没有该版本）";
        } else {
            res.status = "pending";
            res.detail = "世界配置已更新；重启后生效（资源包由客户端加载）";
            res.pending = true;
        }
    } else if (ver === null) {
        if (hit) {
            res.status = "pending";
            res.detail = "已关闭，日志显示仍在加载；重启后卸载";
            res.pending = true;
        }
    } else {
        var vr = rec.versions[ver];
        if (vr.missing) {
            res.status = "missing";
            res.detail = "选中版本在磁盘上找不到";
        } else if (hit) {
            if (!hit.versionStr || hit.versionStr === ver) {
                res.status = "loaded";
                res.detail = "日志已加载";
            } else {
                res.status = "pending";
                res.detail = "当前加载 v" + hit.versionStr + "，重启后切换到 v" + ver;
                res.pending = true;
            }
        } else {
            res.status = "pending";
            res.detail = "配置已更新，重启服务器后生效";
            res.pending = true;
        }
    }
    rec.status = res.status;
    rec.statusDetail = res.detail;
    rec.statusAt = nowText();
    rec.pendingRestart = res.pending;
    saveState();
    buildReport();
    logInfo("选择变更：" + rec.name + " -> " + (ver === null ? "关闭" : ("v" + ver)) +
        "（" + statusLabel(res.status) + "）");
    return res;
}

/* ---------------------------------------------------------------------------
 * 12. 菜单
 * ------------------------------------------------------------------------- */

function canOpenForm(player) {
    return typeof mc !== "undefined" && mc && typeof mc.newSimpleForm === "function" && player && typeof player.sendForm === "function";
}

function showMain(player) {
    if (!player) return;
    if (accessDenied(player)) { player.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。"); return; }
    if (!canOpenForm(player)) { player.tell("§c当前引擎不支持表单，请用 /" + CFG.COMMAND + " status 查看。"); return; }
    var bp = enabledCount(TYPE_BP), rp = enabledCount(TYPE_RP);
    var fm = mc.newSimpleForm();
    fm.setTitle("§l" + PLUGIN_TITLE + " §r§e包管理");
    var pending = listImportArchives().length;
    fm.setContent(
        "§f世界：§e" + WORLD.name + "\n" +
        "§f行为包：§a" + bp.enabled + "§f/§e" + bp.groups + " §f启用（§e" + bp.versions + "§f 个版本）\n" +
        "§f资源包：§a" + rp.enabled + "§f/§e" + rp.groups + " §f启用（§e" + rp.versions + "§f 个版本）\n" +
        "§f状态核对：§e" + (ANALYSIS.done ? ANALYSIS.at : "尚未核对（启动后自动核对）") + "\n" +
        "§f导入目录：§e" + importDirRel() + " §f(§e" + pending + "§f 个待导入)\n\n" +
        "§f进入行为包/资源包可管理版本与批量开关；「批量管理」直接管理全部包（开关标签以 [BP]/[RP] 区分）；「扫描与导入」会解压 mypack 并重新扫描世界配置。"
    );
    fm.addButton("§e行为包 §f(" + bp.enabled + "/" + bp.groups + ")");
    fm.addButton("§e资源包 §f(" + rp.enabled + "/" + rp.groups + ")");
    fm.addButton("§e批量管理（全部包） §f[BP]/[RP]");
    fm.addButton("§e扫描与导入 §f(mypack " + pending + ")");
    fm.addButton("§e查看状态报告");
    fm.addButton("§c关闭");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        if (id === 0) showTypeMenu(pl, TYPE_BP);
        else if (id === 1) showTypeMenu(pl, TYPE_RP);
        else if (id === 2) showBatch(pl, "");
        else if (id === 3) scanImportForm(pl);
        else if (id === 4) showReport(pl);
    });
}

function showTypeMenu(player, type) {
    if (!player) return;
    type = (type === TYPE_RP) ? TYPE_RP : TYPE_BP;
    if (accessDenied(player)) { player.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。"); return; }
    if (!canOpenForm(player)) return;
    var cnt = enabledCount(type);
    var fm = mc.newSimpleForm();
    fm.setTitle("§l" + TYPE_LABEL[type] + " §r§e管理");
    fm.setContent(
        "§f世界：§e" + WORLD.name + "\n" +
        "§f" + TYPE_LABEL[type] + "：§a" + cnt.enabled + "§f/§e" + cnt.groups + " §f启用（§e" + cnt.versions + "§f 个版本）\n\n" +
        "§f“包列表”查看每个包的版本、路径与加载状态；“批量管理”用开关一次调整所有版本。"
    );
    var actions = [];
    actions.push({ a: "list" }); fm.addButton("§e包列表 §f(" + cnt.groups + ")");
    actions.push({ a: "batch" }); fm.addButton("§e批量管理（开关）");
    actions.push({ a: "main" }); fm.addButton("§e返回主菜单");
    actions.push({ a: "close" }); fm.addButton("§c关闭");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        var act = actions[id];
        if (!act) return;
        if (act.a === "list") showList(pl, type, 0);
        else if (act.a === "batch") showBatch(pl, type);
        else if (act.a === "main") showMain(pl);
    });
}

function showList(player, type, page) {
    if (!player) return;
    if (accessDenied(player)) { player.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。"); return; }
    if (!canOpenForm(player)) return;
    var arr = sortedRecords(type);
    var perPage = 7;
    var pages = Math.max(1, Math.ceil(arr.length / perPage));
    page = Math.max(0, Math.min(Number(page) || 0, pages - 1));
    var slice = arr.slice(page * perPage, (page + 1) * perPage);
    var actions = [];
    var fm = mc.newSimpleForm();
    fm.setTitle("§l" + TYPE_LABEL[type] + " §r§e(" + (page + 1) + "/" + pages + ")");
    fm.setContent(arr.length ?
        ("§f共 §e" + arr.length + " §f个 UUID。点击一行查看所有版本并选择（单选）。") :
        ("§f没有扫描到" + TYPE_LABEL[type] + "。"));
    var i;
    for (i = 0; i < slice.length; i++) {
        var rec = slice[i];
        var pathTxt = packPathForDisplay(rec);
        actions.push({ a: "detail", uuid: rec.uuid });
        fm.addButton(statusIcon(rec.status) + " §f" + nameWithVersion(rec) +
            " §f[" + statusLabel(rec.status) + "]" + (pathTxt ? " §b（" + pathTxt + "）" : ""));
    }
    if (page > 0) { actions.push({ a: "page", page: page - 1 }); fm.addButton("§e← 上一页"); }
    if (page < pages - 1) { actions.push({ a: "page", page: page + 1 }); fm.addButton("§e下一页 →"); }
    actions.push({ a: "type" });
    fm.addButton("§e返回" + TYPE_LABEL[type] + "菜单");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        var act = actions[id];
        if (!act) return;
        if (act.a === "detail") showDetail(pl, act.uuid);
        else if (act.a === "page") showList(pl, type, act.page);
        else if (act.a === "type") showTypeMenu(pl, type);
        else showMain(pl);
    });
}

function showDetail(player, uuid) {
    if (!player) return;
    if (accessDenied(player)) { player.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。"); return; }
    if (!canOpenForm(player)) return;
    var rec = STATE.uuids[uuid];
    if (!rec) { player.tell("§c这个包已经不在配置里了。"); showList(player, TYPE_BP, 0); return; }
    var actions = [];
    var fm = mc.newSimpleForm();
    fm.setTitle("§l" + nameWithVersion(rec));
    var vkeys = Object.keys(rec.versions).sort(function (a, b) {
        return -compareVersion(rec.versions[a].version, rec.versions[b].version);
    });
    var content = [];
    content.push("§f类型：§e" + TYPE_LABEL[rec.type]);
    content.push("§fUUID：§e" + uuid);
    content.push("§f状态：" + statusColor(rec.status) + statusLabel(rec.status));
    if (rec.statusDetail) content.push("§f说明：§e" + rec.statusDetail);
    content.push("§f当前选择：§e" + (rec.selected ? ("v" + rec.selected) : "未启用"));
    content.push("");
    content.push("§f版本（单选，同一 UUID 只能开一个）：");
    var i;
    for (i = 0; i < vkeys.length; i++) {
        var vs = vkeys[i], vr = rec.versions[vs];
        var mark = rec.selected === vs ? "§a●" : "§f○";
        var st = rec.selected === vs ? (" §f[" + statusLabel(rec.status) + "]") : (vr.missing ? " §c[缺失]" : "");
        content.push("  " + mark + " §fv" + vs + st + " §b（" + displayPath(vr.path) + "） §f(" + (SOURCE_LABEL[vr.source] || vr.source) + ")");
    }
    fm.setContent(content.join("\n"));
    for (i = 0; i < vkeys.length; i++) {
        var vk = vkeys[i];
        if (rec.selected === vk) fm.addButton("§a● v" + vk + " §f（当前）");
        else fm.addButton("§e○ 选择 v" + vk + (rec.versions[vk].missing ? " §c(缺失)" : ""));
        actions.push({ a: "select", ver: vk });
    }
    if (rec.selected !== null) {
        fm.addButton("§c关闭此包（不加载）");
        actions.push({ a: "off" });
    }
    fm.addButton("§e返回列表");
    actions.push({ a: "back" });
    fm.addButton("§e关闭");
    actions.push({ a: "close" });

    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        var act = actions[id];
        if (!act) return;
        if (act.a === "select") {
            var res = setSelected(uuid, act.ver);
            if (res) pl.tell("§a已选择 §f" + rec.name + " v" + act.ver + "§a，状态：" + statusColor(res.status) + statusLabel(res.status) +
                (res.detail ? "§e（" + res.detail + "）" : ""));
            showDetail(pl, uuid);
        } else if (act.a === "off") {
            var res2 = setSelected(uuid, null);
            if (res2) pl.tell("§a已关闭 §f" + rec.name + "§a，状态：" + statusColor(res2.status) + statusLabel(res2.status) +
                (res2.detail ? "§e（" + res2.detail + "）" : ""));
            showDetail(pl, uuid);
        } else if (act.a === "back") showList(pl, rec.type, 0);
    });
}

/* ---------------------------------------------------------------------------
 * 12.1 批量管理（CustomForm 开关）
 * ------------------------------------------------------------------------- */

function playerKey(p) {
    if (!p) return "?";
    return String(p.xuid || p.name || "?");
}

function batchItems(type) {
    var items = [], types = type ? [type] : [TYPE_BP, TYPE_RP], t, i, j;
    for (t = 0; t < types.length; t++) {
        var arr = sortedRecords(types[t]);
        for (i = 0; i < arr.length; i++) {
            var rec = arr[i];
            var vkeys = Object.keys(rec.versions).sort(function (a, b) {
                return -compareVersion(rec.versions[a].version, rec.versions[b].version);
            });
            for (j = 0; j < vkeys.length; j++) {
                var vk = vkeys[j], vr = rec.versions[vk];
                items.push({
                    uuid: rec.uuid, ver: vk, type: rec.type, name: rec.name,
                    path: vr.path, missing: !!vr.missing, on: rec.selected === vk
                });
            }
        }
    }
    return items;
}

function batchLabel(it) {
    return "[" + TYPE_SHORT[it.type] + "] " + it.name + " v" + it.ver +
        (it.missing ? " [缺失]" : "") + "（" + displayPath(it.path) + "）";
}

function batchFormKey(p, type) {
    return playerKey(p) + "|" + (type || "all");
}

function showBatch(player, type) {
    if (!player) return;
    type = (type === TYPE_BP || type === TYPE_RP) ? type : "";
    if (accessDenied(player)) { player.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。"); return; }
    if (typeof mc === "undefined" || !mc || typeof mc.newCustomForm !== "function") {
        player.tell("§c当前引擎不支持开关表单。");
        return;
    }
    var items = batchItems(type);
    if (!items.length) { player.tell("§e没有扫描到可管理的" + (type ? TYPE_LABEL[type] : "包") + "。"); return; }
    var fm = mc.newCustomForm();
    fm.setTitle(type ? (TYPE_LABEL[type] + "批量管理（开关）") : "批量管理（全部包）");
    if (typeof fm.setSubmitButton === "function") fm.setSubmitButton("保存开关");
    if (typeof fm.addSwitch !== "function") { player.tell("§c当前引擎不支持开关控件。"); return; }
    var i;
    for (i = 0; i < items.length; i++) fm.addSwitch(batchLabel(items[i]), !!items[i].on);
    var key = batchFormKey(player, type);
    BATCH_FORMS[key] = { items: items, type: type };
    player.sendForm(fm, function (pl, data) { onBatchSubmit(pl, data, key); });
}

function buildBatchPlan(items, data) {
    var groups = {}, order = [], i;
    for (i = 0; i < items.length; i++) {
        var it = items[i];
        if (!groups[it.uuid]) {
            groups[it.uuid] = { uuid: it.uuid, name: it.name, type: it.type, items: [], on: [] };
            order.push(it.uuid);
        }
        groups[it.uuid].items.push(it);
        if (data[i]) groups[it.uuid].on.push(it.ver);
    }
    var conflicts = [];
    for (i = 0; i < order.length; i++) {
        var g = groups[order[i]];
        if (g.on.length > 1) conflicts.push({ uuid: g.uuid, name: g.name, on: g.on.slice() });
    }
    return { groups: groups, order: order, conflicts: conflicts };
}

function applyBatchPlan(plan) {
    var changed = 0, i;
    for (i = 0; i < plan.order.length; i++) {
        var uuid = plan.order[i], g = plan.groups[uuid], rec = STATE.uuids[uuid];
        if (!rec) continue;
        if (g.on.length > 1) {
            if (rec.selected !== null) { setSelected(uuid, null); changed++; }
        } else if (g.on.length === 1) {
            if (rec.selected !== g.on[0]) { setSelected(uuid, g.on[0]); changed++; }
        } else if (rec.selected !== null) {
            setSelected(uuid, null);
            changed++;
        }
    }
    saveState();
    buildReport();
    return { changed: changed, conflicts: plan.conflicts };
}

function showBatchConflict(player, conflicts, type) {
    var fm = mc.newSimpleForm();
    fm.setTitle("§l批量管理 §r§c冲突");
    var lines = ["§c以下 UUID 同时开启了多个版本：", ""];
    var i;
    for (i = 0; i < conflicts.length; i++) {
        lines.push("§f" + conflicts[i].name + "：§e" + conflicts[i].on.join("、"));
    }
    lines.push("", "§f继续保存会把它们的开关全部关闭；§a其余包按当前开关保存。");
    fm.setContent(lines.join("\n"));
    fm.addButton("§e继续保存（冲突包全部关）");
    fm.addButton("§c取消（不修改）");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) { delete BATCH_PENDING[batchFormKey(pl, type)]; return; }
        var key = batchFormKey(pl, type);
        var pending = BATCH_PENDING[key];
        delete BATCH_PENDING[key];
        if (id === 0 && pending) {
            showBatchResult(pl, applyBatchPlan(pending.plan), pending.type);
        } else {
            showBatch(pl, type);
        }
    });
}

function showBatchResult(player, res, type) {
    var fm = mc.newSimpleForm();
    fm.setTitle("§l批量管理 §r§e结果");
    var lines = [];
    var i;
    if (res.conflicts && res.conflicts.length) {
        lines.push("§c冲突包已全部关闭：");
        for (i = 0; i < res.conflicts.length; i++) {
            lines.push("  §f" + res.conflicts[i].name + "：§e" + res.conflicts[i].on.join("、"));
        }
        lines.push("");
    }
    lines.push(res.changed ? ("§a已保存开关：§e" + res.changed + " §a项变化，重启后生效。") : "§f开关没有变化。");
    fm.setContent(lines.join("\n"));
    fm.addButton("§e返回批量管理");
    fm.addButton("§e返回主菜单");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        if (id === 0) showBatch(pl, type); else showMain(pl);
    });
}

function onBatchSubmit(player, data, key) {
    if (!player) return;
    var ctx = BATCH_FORMS[key];
    delete BATCH_FORMS[key];
    if (!ctx) { showBatch(player, ""); return; }
    if (!data || !data.length) return;
    if (data.length !== ctx.items.length) {
        player.tell("§c表单数据不一致，请重试。");
        showBatch(player, ctx.type);
        return;
    }
    var plan = buildBatchPlan(ctx.items, data);
    if (plan.conflicts.length) {
        BATCH_PENDING[key] = { plan: plan, type: ctx.type };
        showBatchConflict(player, plan.conflicts, ctx.type);
        return;
    }
    showBatchResult(player, applyBatchPlan(plan), ctx.type);
}

function showReport(player) {
    if (!player) return;
    if (!canOpenForm(player)) return;
    if (!ANALYSIS.done) tryAnalyze(true);
    var lines = reportLines();
    var text = [];
    var i;
    for (i = 0; i < lines.length; i++) text.push(stripColor(lines[i]));
    var fm = mc.newSimpleForm();
    fm.setTitle("§l包加载状态");
    fm.setContent(text.join("\n").slice(0, 2800));
    fm.addButton("§e返回");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        showMain(pl);
    });
}

/* ---------------------------------------------------------------------------
 * 13. 回复 / 命令
 * ------------------------------------------------------------------------- */

function reply(sender, msg) {
    if (sender) {
        try { sender.tell(msg); return; } catch (e) { }
    }
    var out = CMD_STATE.output;
    if (out) {
        try {
            if (typeof out.success === "function") { out.success(stripColor(msg)); return; }
            if (typeof out.addMessage === "function") { out.addMessage(stripColor(msg)); return; }
        } catch (e2) { }
    }
    logInfo(stripColor(msg));
}

function replyLines(sender, lines) {
    if (!lines) return;
    var buf = [], chars = 0, i;
    for (i = 0; i < lines.length; i++) {
        var t = lines[i];
        if (t === null || t === undefined || t === "") continue;
        if (buf.length >= 8 || (chars + t.length > 700 && buf.length)) {
            reply(sender, buf.join("\n"));
            buf = [];
            chars = 0;
        }
        buf.push(t);
        chars += t.length + 1;
    }
    if (buf.length) reply(sender, buf.join("\n"));
}

function helpLines() {
    var n = CFG.COMMAND;
    return [
        "§6" + PLUGIN_TITLE + " §7v" + PLUGIN_VERSION + " §8(" + WORLD.name + ")",
        "§f/" + n + " §7打开管理菜单（玩家）",
        "§f/" + n + " status §7查看所有包的加载状态",
        "§f/" + n + " list [behavior|resource] §7列出包与版本",
        "§f/" + n + " rescan §7重新扫描并写入世界配置",
        "§f/" + n + " apply §7只把当前选择写入世界配置",
        "§f/" + n + " toggle <名称|UUID> [on|off|版本] §7切换选择",
        "§f/" + n + " import §7从导入目录解压 .mcaddon/.mcpack",
        "§f/" + n + " test §7执行自检函数（config 的 SELF_TEST_FUNCTION）",
        "§f/" + n + " reload §7重载 config.json 并重新扫描"
    ];
}

function normalizeArgs(args) {
    var out = [], i;
    if (!args) return out;
    if (typeof args === "string") {
        var parts = args.split(/\s+/);
        for (i = 0; i < parts.length; i++) if (parts[i]) out.push(parts[i]);
        return out;
    }
    for (i = 0; i < args.length; i++) {
        if (args[i] === null || args[i] === undefined) continue;
        var s = String(args[i]);
        if (s !== "") out.push(s);
    }
    return out;
}

function findUuids(target) {
    var t = String(target || "").toLowerCase().replace(/^\s+|\s+$/g, "");
    if (!t) return [];
    var exact = [], prefix = [], nameExact = [], namePart = [];
    var ids = Object.keys(STATE.uuids), i;
    for (i = 0; i < ids.length; i++) {
        var uuid = ids[i], rec = STATE.uuids[uuid];
        var nm = String(rec.name || "").toLowerCase();
        if (uuid === t) exact.push(uuid);
        else if (uuid.indexOf(t) === 0) prefix.push(uuid);
        else if (nm === t) nameExact.push(uuid);
        else if (nm.indexOf(t) >= 0) namePart.push(uuid);
    }
    if (exact.length) return exact;
    if (nameExact.length) return nameExact;
    if (prefix.length) return prefix;
    return namePart;
}

function doRescan() {
    scanAll();
    reconcile();
    var changed = applyWorldJson();
    APPLY.wroteThisStartup = changed.length > 0 ? APPLY.wroteThisStartup : APPLY.wroteThisStartup;
    saveState();
    tryAnalyze(true);
    return changed;
}

/* ---------------------------------------------------------------------------
 * 11.1 导入 mypack（.mcaddon/.mcpack）
 * ------------------------------------------------------------------------- */

function importDirRel() {
    var d = trimStr(CFG.IMPORT_DIR) || "mypack";
    return d.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function importDirPath() {
    return rootPath(importDirRel());
}

function listImportArchives() {
    var dir = importDirPath();
    if (!isDir(dir)) return [];
    var names = listDir(dir), out = [], i;
    for (i = 0; i < names.length; i++) {
        var n = String(names[i] || "");
        if (!n) continue;
        var low = n.toLowerCase();
        if (!/\.(mcaddon|mcpack|zip)$/.test(low)) continue;
        var full = dir.replace(/\/+$/, "") + "/" + n;
        if (isDir(full)) continue;
        out.push({ name: n, path: full });
    }
    out.sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    return out;
}

function normZipName(name) {
    return String(name || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function zipBaseName(name) {
    var n = normZipName(name);
    var i = n.lastIndexOf("/");
    return i < 0 ? n : n.slice(i + 1);
}

function safeZipRel(rel) {
    if (!rel) return "";
    if (rel.charAt(0) === "/") return "";
    if (/^[a-zA-Z]:/.test(rel)) return "";
    var parts = rel.split("/"), out = [], i;
    for (i = 0; i < parts.length; i++) {
        var p = parts[i];
        if (!p || p === ".") continue;
        if (p === "..") return "";
        out.push(p);
    }
    return out.join("/");
}

function isJunkZipEntry(rel) {
    var low = rel.toLowerCase();
    return low.indexOf("__macosx/") === 0 || low === ".ds_store" || low === "thumbs.db" ||
        low === "desktop.ini" || low.indexOf(".git/") === 0;
}

function packTypeFromManifest(m) {
    var mods = (m && m.modules) || [], i;
    var hasData = false, hasRes = false;
    for (i = 0; i < mods.length; i++) {
        var t = String((mods[i] && mods[i].type) || "").toLowerCase();
        if (t === "data") hasData = true;
        else if (t === "resources") hasRes = true;
    }
    if (hasRes && !hasData) return TYPE_RP;
    if (hasRes && hasData) logWarn("manifest 同时含 data/resources 模块，按行为包处理。");
    return TYPE_BP;
}

function safePackFolderName(name) {
    var s = String(name || "").replace(/[\\/:*?"<>|]/g, "_").replace(/[\x00-\x1f]/g, "")
        .replace(/\s+/g, " ").replace(/^\.+|\.+$/g, "").replace(/^\s+|\s+$/g, "");
    if (!s) s = "pack";
    if (s.length > 48) s = s.slice(0, 48).replace(/[ .]+$/g, "");
    return s || "pack";
}

function findInstalledPack(baseRel, uuid, ver) {
    var base = rootPath(baseRel);
    if (!isDir(base)) return "";
    var names = listDir(base), i;
    for (i = 0; i < names.length; i++) {
        var n = String(names[i] || "");
        if (!n || isExcludedDir(n)) continue;
        var rel = baseRel + "/" + n;
        if (!isDir(rootPath(rel))) continue;
        var man = loadManifest(rootPath(rel));
        if (man && !man.error && man.uuid === uuid && versionText(man.version) === ver) return rel;
    }
    return "";
}

function uniquePackFolder(baseRel, name, uuid, ver) {
    var folder = safePackFolderName(name);
    var candidate = folder, n = 2;
    for (;;) {
        var rel = baseRel + "/" + candidate;
        if (!isDir(rootPath(rel))) return candidate;
        var man = loadManifest(rootPath(rel));
        if (man && !man.error && man.uuid === uuid && versionText(man.version) === ver) return candidate;
        candidate = folder + "_" + n;
        n++;
        if (n > 99) return folder + "_" + Date.now();
    }
}

function importPostAction(archive, res) {
    if (CFG.IMPORT_DONE === "delete") {
        if (deleteFile(archive.path)) res.deleted = true;
        else res.errors.push(archive.name + "：删除原文件失败");
        return;
    }
    if (CFG.IMPORT_DONE === "rename") {
        var suffix = CFG.IMPORT_RENAME_SUFFIX || ".imported";
        var target = archive.path + suffix;
        var n = 1;
        while (fileExists(target)) {
            target = archive.path + suffix + "." + n;
            n++;
            if (n > 99) break;
        }
        if (renameFile(archive.path, target)) res.renamedTo = target;
        else res.errors.push(archive.name + "：重命名失败");
    }
}

function importOneArchive(archive, seen) {
    var res = { file: archive.name, ok: false, packs: [], skipped: [], errors: [], deleted: false, renamedTo: "" };
    var bytes = readBinaryFile(archive.path);
    if (!bytes) { res.errors.push(archive.name + "：读取失败"); return res; }
    var z = zZipRead(bytes);
    if (!z.ok) { res.errors.push(archive.name + "：" + z.message); return res; }
    var entries = z.entries, i, j;

    var mans = [];
    for (i = 0; i < entries.length; i++) {
        var en = normZipName(entries[i].name);
        var base = zipBaseName(en).toLowerCase();
        if (base !== "manifest.json" && base !== "pack_manifest.json") continue;
        var text = zUtf8Decode(entries[i].data);
        if (text.length && text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        var m;
        try { m = JSON.parse(text); } catch (e) { res.errors.push(en + "：manifest 解析失败"); continue; }
        if (!isObj(m) || !isObj(m.header) || !m.header.uuid) { res.errors.push(en + "：缺少 header.uuid"); continue; }
        var uuid = String(m.header.uuid).toLowerCase().replace(/^\s+|\s+$/g, "");
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) {
            res.errors.push(en + "：header.uuid 格式不对");
            continue;
        }
        var ver = versionText(toVersionArray(m.header.version));
        var prefix = en.slice(0, en.length - zipBaseName(en).length);
        mans.push({
            uuid: uuid,
            ver: ver,
            type: packTypeFromManifest(m),
            name: trimStr(m.header.name) || archive.name.replace(/\.[^.]+$/, ""),
            prefix: prefix
        });
    }
    if (!mans.length) { res.errors.push(archive.name + "：压缩包里没有可用的 manifest.json"); return res; }

    for (i = 0; i < mans.length; i++) {
        var man = mans[i];
        var key = man.uuid + "|" + man.ver;
        if (seen[key]) { res.skipped.push(man.name + " v" + man.ver + "（本次已导入）"); continue; }
        var baseRel = man.type === TYPE_RP ? "development_resource_packs" : "development_behavior_packs";
        var installed = findInstalledPack(baseRel, man.uuid, man.ver);
        if (installed) {
            seen[key] = true;
            res.skipped.push(man.name + " v" + man.ver + "（已存在：" + installed + "）");
            continue;
        }
        var folder = uniquePackFolder(baseRel, man.name, man.uuid, man.ver);
        var destRel = baseRel + "/" + folder;
        var written = 0, fail = "";
        for (j = 0; j < entries.length; j++) {
            var en2 = normZipName(entries[j].name);
            if (en2.charAt(en2.length - 1) === "/") continue;
            if (man.prefix && en2.indexOf(man.prefix) !== 0) continue;
            var rel = safeZipRel(en2.slice(man.prefix.length));
            if (!rel || isJunkZipEntry(rel)) continue;
            var destFile = rootPath(destRel + "/" + rel);
            var parent = destFile.replace(/\/[^/]+$/, "");
            if (parent) ensureDirPath(parent);
            if (!writeBinaryFile(destFile, entries[j].data)) { fail = rel; break; }
            written++;
        }
        if (fail) { res.errors.push(man.name + "：写入失败（" + fail + "）"); continue; }
        var chk = loadManifest(rootPath(destRel));
        if (!chk || chk.error || chk.uuid !== man.uuid) {
            res.errors.push(man.name + "：写入后校验失败");
            continue;
        }
        seen[key] = true;
        res.packs.push({
            uuid: man.uuid,
            name: chk.name || man.name,
            version: versionText(chk.version),
            type: man.type,
            path: destRel,
            files: written
        });
    }

    if (res.packs.length || (res.skipped.length && !res.errors.length)) {
        res.ok = true;
        importPostAction(archive, res);
    } else if (res.skipped.length) {
        res.ok = true;
    }
    return res;
}

function importSummaryText(res) {
    if (!res) return "§e没有执行导入。";
    var lines = [];
    lines.push("§a导入目录：§f" + importDirRel() + " §f（" + res.archives + " 个压缩包）");
    if (res.packs.length) {
        lines.push("§a新增 §e" + res.packs.length + " §a个包：");
        var i;
        for (i = 0; i < res.packs.length && i < 12; i++) {
            var p = res.packs[i];
            lines.push("  §f" + p.name + " §fv" + p.version + " §b（" + displayPath(p.path) + "）");
        }
    } else {
        lines.push("§e没有导入新包。");
    }
    if (res.skipped.length) lines.push("§f跳过：" + res.skipped.slice(0, 6).join("；") + (res.skipped.length > 6 ? " 等" : ""));
    if (res.errors.length) lines.push("§c错误：" + res.errors.slice(0, 6).join("；") + (res.errors.length > 6 ? " 等" : ""));
    return lines.join("\n");
}

function runImport(sender, silent, force) {
    var out = { archives: 0, packs: [], skipped: [], errors: [] };
    if (!CFG.IMPORT_ENABLED && !force) {
        if (!silent) reply(sender, "§e配置里 IMPORT_ENABLED=false，已跳过自动导入。");
        return out;
    }
    var dir = importDirPath();
    if (!isDir(dir)) {
        ensureDirPath(dir);
        if (!isDir(dir)) {
            if (!silent) reply(sender, "§e导入目录不存在且创建失败：§f" + importDirRel());
            return out;
        }
        logInfo("已创建导入目录：" + importDirRel());
        return out;
    }
    var list = listImportArchives();
    out.archives = list.length;
    if (!list.length) {
        if (!silent) reply(sender, "§e" + importDirRel() + " 里没有 .mcaddon/.mcpack。");
        return out;
    }
    var seen = {}, i;
    logInfo("开始导入：" + importDirRel() + " 中有 " + list.length + " 个压缩包。");
    for (i = 0; i < list.length; i++) {
        var r = importOneArchive(list[i], seen);
        var j;
        for (j = 0; j < r.packs.length; j++) out.packs.push(r.packs[j]);
        for (j = 0; j < r.skipped.length; j++) out.skipped.push(r.skipped[j]);
        for (j = 0; j < r.errors.length; j++) out.errors.push(r.errors[j]);
        if (r.packs.length) {
            logInfo("导入 " + r.file + "：新增 " + r.packs.length + " 个包" +
                (r.renamedTo ? "，原文件已重命名" : (r.deleted ? "，原文件已删除" : "")));
        } else if (r.errors.length) {
            logWarn("导入 " + r.file + " 失败：" + r.errors.join("；"));
        }
    }
    IMPORT.at = nowText();
    IMPORT.last = out;
    logInfo("导入完成：新增 " + out.packs.length + " 个包，跳过 " + out.skipped.length + " 个，错误 " + out.errors.length + " 条。");
    return out;
}

function scanImportForm(player) {
    if (!player) return;
    if (accessDenied(player)) { player.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。"); return; }
    if (!canOpenForm(player)) { runImport(player, false, true); doRescan(); return; }
    var res = runImport(null, true, true);
    var changed = doRescan();
    var bp = enabledCount(TYPE_BP), rp = enabledCount(TYPE_RP);
    var fm = mc.newSimpleForm();
    fm.setTitle("§l扫描与导入 §r§e完成");
    var lines = importSummaryText(res).split("\n");
    lines.push("");
    lines.push("§a扫描完成：§f行为包 §e" + bp.enabled + "§f/§e" + bp.groups + " §f启用，资源包 §e" + rp.enabled + "§f/§e" + rp.groups + " §f启用。");
    if (changed.length) lines.push("§e世界配置已更新 §f" + changed.length + " §e项。");
    else lines.push("§f世界配置无需改动。");
    if (res.packs.length) lines.push("§e新导入的包已写入配置，重启服务器后加载。");
    fm.setContent(lines.join("\n"));
    fm.addButton("§e查看状态报告");
    fm.addButton("§e返回主菜单");
    fm.addButton("§c关闭");
    player.sendForm(fm, function (pl, id) {
        if (id === null || id === undefined) return;
        if (id === 0) showReport(pl);
        else if (id === 1) showMain(pl);
    });
}

function toggleCommand(sender, args) {
    if (!args[1]) { reply(sender, "§c用法：/" + CFG.COMMAND + " toggle <名称|UUID> [on|off|版本]"); return; }
    var matches = findUuids(args[1]);
    if (!matches.length) { reply(sender, "§c找不到包：§f" + args[1]); return; }
    if (matches.length > 1) {
        var lines = ["§e匹配到多个包，请输入更完整的名称或 UUID："];
        var i;
        for (i = 0; i < matches.length && i < 10; i++) {
            var r = STATE.uuids[matches[i]];
            lines.push("  §f" + r.name + " §7" + matches[i] + " §8v" + (r.selected || "未启用"));
        }
        replyLines(sender, lines);
        return;
    }
    var uuid = matches[0];
    var rec = STATE.uuids[uuid];
    var state = args[2] ? String(args[2]).toLowerCase() : "";
    var ver = null;
    if (state === "") {
        ver = rec.selected === null ? newestVersionKey(rec, false) : null;
    } else if (state === "on" || state === "true" || state === "1") {
        ver = newestVersionKey(rec, false);
    } else if (state === "off" || state === "false" || state === "0" || state === "none" || state === "null") {
        ver = null;
    } else {
        var keys = Object.keys(rec.versions), i;
        for (i = 0; i < keys.length; i++) {
            if (keys[i] === state || keys[i].indexOf(state) === 0) { ver = keys[i]; break; }
        }
        if (!ver) { reply(sender, "§c这个包没有版本：§f" + args[2]); return; }
    }
    if (ver === null && rec.selected === null && state === "") {
        reply(sender, "§7这个包本来就是关闭状态。");
        return;
    }
    var res = setSelected(uuid, ver);
    if (!res) { reply(sender, "§c切换失败。"); return; }
    reply(sender, "§a已" + (ver === null ? ("关闭 §f" + rec.name) : ("选择 §f" + rec.name + " v" + ver)) +
        "§a，状态：" + statusColor(res.status) + statusLabel(res.status) +
        (res.detail ? "§7（" + res.detail + "）" : ""));
}

function listToSender(sender, only) {
    var types = [TYPE_BP, TYPE_RP], t;
    var pick = String(only || "").toLowerCase();
    if (pick === "bp" || pick === "behavior" || pick === "行为包") types = [TYPE_BP];
    else if (pick === "rp" || pick === "resource" || pick === "资源包") types = [TYPE_RP];
    var lines = [];
    for (t = 0; t < types.length; t++) {
        var type = types[t];
        var arr = sortedRecords(type);
        lines.push("§6=== " + TYPE_LABEL[type] + "（" + arr.length + " 个 UUID）===");
        if (!arr.length) { lines.push("§7（空）"); continue; }
        var i;
        for (i = 0; i < arr.length; i++) {
            var rec = arr[i];
            var vr = selectedVersionRecord(rec);
            lines.push(statusIcon(rec.status) + " §f" + nameWithVersion(rec) +
                " §8[" + statusLabel(rec.status) + "] §8" + (vr ? vr.path : "") +
                (rec.statusDetail ? " §7- " + rec.statusDetail : ""));
            if (Object.keys(rec.versions).length > 1) {
                var vk = Object.keys(rec.versions).sort(function (a, b) {
                    return -compareVersion(rec.versions[a].version, rec.versions[b].version);
                });
                var parts = [];
                for (var j = 0; j < vk.length; j++) {
                    parts.push((vk[j] === rec.selected ? "●" : "○") + "v" + vk[j] + " " + rec.versions[vk[j]].path + (rec.versions[vk[j]].missing ? "（缺失）" : ""));
                }
                lines.push("    §8" + parts.join("  |  "));
            }
        }
    }
    replyLines(sender, lines);
}

function summaryText() {
    var bp = enabledCount(TYPE_BP), rp = enabledCount(TYPE_RP);
    return "§a扫描完成：行为包 §f" + bp.enabled + "/" + bp.groups +
        "§a 启用，资源包 §f" + rp.enabled + "/" + rp.groups + "§a 启用。" +
        (APPLY.lastChanged.length ? " 写入：§f" + APPLY.lastChanged.join("，") : " 世界配置无改动。");
}

function runSelfTest(sender, silent) {
    var fn = trimStr(CFG.SELF_TEST_FUNCTION).replace(/^\/?function\s+/i, "");
    if (!fn) {
        if (!silent) reply(sender, "§c没有配置 SELF_TEST_FUNCTION（plugins/AutoPack/config.json）。");
        return;
    }
    try {
        if (typeof mc === "undefined" || !mc || typeof mc.runcmdEx !== "function") {
            if (!silent) reply(sender, "§c当前引擎不支持 mc.runcmdEx。");
            return;
        }
        var r = mc.runcmdEx("function " + fn);
        var ok = r && (r.success === true || r.success === 1);
        var out = r && r.out !== undefined ? String(r.out) : "";
        if (ok && /未找到|Unknown function|no such function/i.test(out)) ok = false;
        logInfo("[自检] /function " + fn + " -> success=" + (r ? r.success : "null") + " out=" + out);
        if (!silent) {
            reply(sender, (ok ? "§a" : "§c") + "/function " + fn + " 执行" + (ok ? "成功（已加载）" : "失败") +
                (out ? "：§f" + out.slice(0, 300) : ""));
        }
    } catch (e) {
        logError("[自检] 执行失败：" + e);
        if (!silent) reply(sender, "§c自检执行异常：" + e);
    }
}

function formTest(sender) {
    try {
        if (typeof mc === "undefined" || !mc || typeof mc.newCustomForm !== "function") {
            reply(sender, "§c当前引擎不支持 mc.newCustomForm。");
            return;
        }
        var fm = mc.newCustomForm();
        var missing = [];
        if (typeof fm.setTitle !== "function") missing.push("setTitle");
        if (typeof fm.addSwitch !== "function") missing.push("addSwitch");
        if (typeof fm.setSubmitButton !== "function") missing.push("setSubmitButton");
        if (missing.length) {
            reply(sender, "§cCustomForm 缺少方法：§f" + missing.join("、"));
            return;
        }
        fm.setTitle("AutoPack 表单自检");
        fm.addSwitch("开关 A（默认开）", true);
        fm.addSwitch("开关 B（默认关）", false);
        fm.setSubmitButton("保存");
        reply(sender, "§aCustomForm 自检通过：setTitle / addSwitch×2 / setSubmitButton 均可调用。");
        logInfo("[自检] CustomForm addSwitch 可用");
    } catch (e) {
        reply(sender, "§cCustomForm 自检失败：§f" + e);
        logError("[自检] CustomForm 失败：" + e);
    }
}

function reloadAll(sender) {
    loadConfig();
    resolveWorld();
    scanAll();
    reconcile();
    var changed = applyWorldJson();
    saveState();
    tryAnalyze(true);
    reply(sender, "§a已重载配置并重新扫描。" + summaryText() +
        (changed.length ? "" : ""));
}

function buildNativeCommand() {
    if (typeof mc === "undefined" || !mc || typeof mc.newCommand !== "function") return false;
    if (typeof ParamType === "undefined" || !ParamType || ParamType.String === undefined) return false;
    var name = CFG.COMMAND;
    var desc = PLUGIN_TITLE + "：" + name + " 打开菜单，" + name + " help 查看用法";
    var cmd = mc.newCommand(name, desc, commandPermission());
    if (!cmd) return false;
    if (typeof cmd.optional !== "function" || typeof cmd.overload !== "function" ||
        typeof cmd.setCallback !== "function" || typeof cmd.setup !== "function") return false;

    var tEnum = commandParamType("Enum", 0);
    var tString = commandParamType("String", 2);
    var hasEnum = (typeof cmd.setEnum === "function");
    if (hasEnum) {
        try { cmd.setEnum("AutoPackSub", SUBS); } catch (e) { hasEnum = false; }
    }
    if (hasEnum) cmd.optional("sub", tEnum, "AutoPackSub", "子命令");
    else cmd.optional("sub", tString, "", "子命令");
    cmd.optional("target", tString, "", "包名或 UUID");
    cmd.optional("state", tString, "", "on / off / 版本号");

    cmd.overload([]);
    cmd.overload(["sub"]);
    cmd.overload(["sub", "target"]);
    cmd.overload(["sub", "target", "state"]);

    cmd.setCallback(function (_cmd, origin, output, results) {
        var sender = null;
        try { if (origin && origin.player) sender = origin.player; } catch (e) { }
        CMD_STATE.output = output || null;
        var args = [];
        try {
            if (results) {
                if (results.sub !== undefined && results.sub !== null) args.push(String(results.sub));
                if (results.target !== undefined && results.target !== null && String(results.target) !== "") args.push(String(results.target));
                if (results.state !== undefined && results.state !== null && String(results.state) !== "") args.push(String(results.state));
            }
        } catch (e2) { }
        try {
            dispatch(sender, args);
        } catch (e3) {
            logError("处理命令出错：" + (e3 && e3.stack ? e3.stack : e3));
            reply(sender, "§c执行出错：" + e3);
        } finally {
            CMD_STATE.output = null;
        }
    });
    cmd.setup();
    return true;
}

function commandParamType(name, fallback) {
    try {
        if (typeof ParamType !== "undefined" && ParamType && ParamType[name] !== undefined) return ParamType[name];
    } catch (e) { }
    return fallback;
}

function commandPermission() {
    try {
        if (typeof PermType !== "undefined" && PermType && PermType.Any !== undefined) return PermType.Any;
    } catch (e) { }
    return 0;
}

function registerVirtualCommands() {
    var name = CFG.COMMAND;
    var desc = PLUGIN_TITLE;
    try {
        if (typeof mc.regPlayerCmd === "function") {
            mc.regPlayerCmd(name, desc, function (player, args) {
                try { dispatch(player, normalizeArgs(args)); } catch (e) { logError("玩家命令出错：" + e); }
            }, 0);
        }
    } catch (e1) { logError("注册玩家命令失败：" + e1); }
    try {
        if (typeof mc.regConsoleCmd === "function") {
            mc.regConsoleCmd(name, desc, function (args) {
                try { dispatch(null, normalizeArgs(args)); } catch (e2) { logError("控制台命令出错：" + e2); }
            });
        }
    } catch (e3) { logError("注册控制台命令失败：" + e3); }
    logWarn("当前引擎不支持 mc.newCommand，已退回虚拟命令 /" + name + "（没有 Tab 补全）。");
}

function registerCommand() {
    var ok = false;
    try { ok = buildNativeCommand(); } catch (e) { logWarn("原生命令注册异常：" + e); }
    if (ok) {
        CMD_STATE.native = true;
        logInfo("命令已注册：/" + CFG.COMMAND);
    } else {
        registerVirtualCommands();
    }
}

/* ---------------------------------------------------------------------------
 * 14. 命令分发
 * ------------------------------------------------------------------------- */

function dispatch(sender, args) {
    args = normalizeArgs(args);
    if (sender && accessDenied(sender)) {
        sender.tell("§c你没有使用 " + PLUGIN_TITLE + " 的权限。");
        return;
    }
    var sub = args.length ? String(args[0]).toLowerCase() : "";
    if (sub === "" || sub === "menu" || sub === "ui") {
        if (sender) showMain(sender);
        else replyLines(null, helpLines());
        return;
    }
    if (sub === "help") { replyLines(sender, helpLines()); return; }
    if (sub === "status") {
        if (!ANALYSIS.done) tryAnalyze(true);
        replyLines(sender, reportLines());
        return;
    }
    if (sub === "list") { listToSender(sender, args[1]); return; }
    if (sub === "rescan") {
        var changed = doRescan();
        reply(sender, summaryText());
        return;
    }
    if (sub === "apply") {
        var c = applyWorldJson();
        saveState();
        buildReport();
        reply(sender, c.length ? ("§a已写入：§f" + c.join("，")) : "§7世界包配置无需改动。");
        return;
    }
    if (sub === "toggle") { toggleCommand(sender, args); return; }
    if (sub === "import") {
        var res = runImport(sender, false, true);
        if (res.packs.length) doRescan();
        reply(sender, importSummaryText(res));
        return;
    }
    if (sub === "test") { runSelfTest(sender, false); return; }
    if (sub === "formtest") { formTest(sender); return; }
    if (sub === "reload") { reloadAll(sender); return; }
    reply(sender, "§c未知子命令：§f" + sub);
    replyLines(sender, helpLines());
}

/* ---------------------------------------------------------------------------
 * 15. 启动
 * ------------------------------------------------------------------------- */

function onTick() {
    TICK.count++;
    if (TICK.analyzeAt >= 0 && TICK.count >= TICK.analyzeAt) {
        TICK.analyzeAt = -1;
        try { tryAnalyze(false); } catch (e) { logError("分析日志出错：" + e); }
    }
}

function clearRuntimeFlags() {
    /* 服务器刚启动：磁盘上的世界包配置就是本次已加载的配置，
       之前运行期留下的「需要重启」标记全部作废。 */
    var ids = Object.keys(STATE.uuids), i;
    for (i = 0; i < ids.length; i++) {
        if (STATE.uuids[ids[i]].pendingRestart) STATE.uuids[ids[i]].pendingRestart = false;
    }
}

function main() {
    loadConfig();
    resolveWorld();
    loadState();
    clearRuntimeFlags();
    logInfo(PLUGIN_TITLE + " v" + PLUGIN_VERSION + " 加载中……");
    logInfo("世界：" + WORLD.name + "（" + WORLD.dir + (WORLD.valid ? "" : "，目录不存在！") + "）");

    try { runImport(null, true, false); } catch (e) { logError("启动导入出错：" + e); }

    scanAll();
    reconcile();
    var changed = [];
    if (CFG.AUTO_APPLY) changed = applyWorldJson();
    else logInfo("AUTO_APPLY=false，本次不写入世界包配置（可 /" + CFG.COMMAND + " apply）。");
    APPLY.wroteThisStartup = changed.length > 0;
    APPLY.changed = changed;
    saveState();

    registerCommand();

    try {
        if (typeof mc !== "undefined" && mc && typeof mc.listen === "function") {
            mc.listen("onTick", onTick);
            mc.listen("onServerStarted", function () {
                logInfo("服务器已启动，1 秒后核对 Pack Stack 日志。");
                TICK.analyzeAt = TICK.count + 20;
                if (!CMD_STATE.native) {
                    try {
                        if (buildNativeCommand()) { CMD_STATE.native = true; logInfo("命令已补注册：/" + CFG.COMMAND); }
                    } catch (e) { logWarn("补注册命令失败：" + e); }
                }
            });
        } else {
            logWarn("mc.listen 不可用，无法自动核对启动日志。");
        }
    } catch (e4) { logError("注册事件失败：" + e4); }

    var bp = enabledCount(TYPE_BP), rp = enabledCount(TYPE_RP);
    logInfo("就绪：行为包 " + bp.enabled + "/" + bp.groups + " 启用，资源包 " + rp.enabled + "/" + rp.groups +
        " 启用。菜单：/" + CFG.COMMAND + "，状态：/" + CFG.COMMAND + " status。");
}

try {
    main();
} catch (e) {
    logError("初始化失败：" + (e && e.stack ? e.stack : e));
}
