// Post-processes the wasm-pack output so the WebAssembly binary is embedded in
// wasm.js instead of being read from disk at runtime. Usage:
//
//   node tools/patch-wasm.mjs <pkg-dir>
import fs from "node:fs/promises";
import path from "node:path";

const pkgDir = process.argv[2];
if (!pkgDir) {
	console.error("usage: node tools/patch-wasm.mjs <pkg-dir>");
	process.exit(1);
}

const rawWasmPath = path.join(pkgDir, "wasm_bg.wasm");
const wasmJsPath = path.join(pkgDir, "wasm.js");
const packageJsonPath = path.join(pkgDir, "package.json");

const rawWasmFile = await fs.readFile(rawWasmPath);
const origJsFile = await fs.readFile(wasmJsPath, "utf8");

const base64 = rawWasmFile.toString("base64");
let patchedJsFile = origJsFile;

function replaceOrFail(search, replacement, label) {
	const next = patchedJsFile.replace(search, replacement);
	if (next === patchedJsFile) {
		console.error(
			`patch-wasm: wasm.js did not match expected ${label} pattern`,
		);
		process.exit(1);
	}
	patchedJsFile = next;
}

replaceOrFail(
	`const path = require('path').join(__dirname, 'wasm_bg.wasm');`,
	"",
	"wasm path",
);
replaceOrFail(", fatal: true", "", "TextDecoder fatal option");
replaceOrFail(
	"cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);",
	"cachedUint8ArrayMemory0 = Buffer.from(wasm.memory.buffer);",
	"cachedUint8ArrayMemory0",
);
replaceOrFail(
	/let cachedTextEncoder = new TextEncoder\('utf-8'\);[\s\S]*?function passStringToWasm0\(arg, malloc, realloc\) \{[\s\S]*?WASM_VECTOR_LEN = offset;\n {4}return ptr;\n\}/,
	`function passStringToWasm0(arg, malloc) {
    const len = Buffer.byteLength(arg);
    const ptr = malloc(len, 1) >>> 0;
    if (len > 0) {
        getUint8ArrayMemory0().write(arg, ptr, len);
    }
    WASM_VECTOR_LEN = len;
    return ptr;
}`,
	"passStringToWasm0",
);
replaceOrFail(
	`const bytes = require('fs').readFileSync(path);`,
	`
const { Buffer } = require('node:buffer');
const bytes = Buffer.from('${base64}', 'base64');`,
	"wasm bytes",
);

await fs.writeFile(wasmJsPath, patchedJsFile);
await fs.unlink(rawWasmPath);

const pkgJson = JSON.parse(await fs.readFile(packageJsonPath, "utf8"));
pkgJson.files = pkgJson.files.filter((file) => file !== "wasm_bg.wasm");
await fs.writeFile(packageJsonPath, `${JSON.stringify(pkgJson, null, 2)}\n`);
