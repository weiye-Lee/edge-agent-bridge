const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const { promisify } = require("node:util");

const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean)
  .map(root => path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"))
  .find(candidate => fs.existsSync(candidate));

test("page snapshots respect the visual viewport and a parent that clips only horizontally", {
  skip: edge ? false : "This test uses Microsoft Edge on Windows."
}, async () => {
  const temp = fs.realpathSync(os.tmpdir());
  const fixture = fs.mkdtempSync(path.join(temp, "edge-agent-viewport-"));
  try {
    fs.copyFileSync(path.resolve(__dirname, "../extension/page.js"), path.join(fixture, "page.js"));
    const file = path.join(fixture, "controls.html");
    fs.writeFileSync(file, [
      '<!doctype html><meta charset="utf-8"><style>',
      '.clip { position: absolute; top: 10px; left: 10px; width: 100px; height: 10px;',
      '  overflow-x: clip; overflow-y: visible; }',
      'button { position: absolute; width: 70px; height: 24px; }',
      '</style><div class="clip">',
      '<button style="left:5px;top:20px">Inside clip</button>',
      '<button style="left:200px;top:20px">Clipped</button></div>',
      '<button style="left:160px;top:70px">Right side</button>',
      '<button style="left:10px;top:9000px">Below screen</button>',
      '<pre id="result"></pre><script src="page.js"></script><script>',
      'function buttons() {',
      '  return edgeAgentPage("fixture", "edge_read_page", {}).elements',
      '    .filter(e => e.role === "button").map(e => e.name);',
      '}',
      'const normal = buttons();',
      'Object.defineProperty(window, "visualViewport", {configurable: true,',
      '  value: {offsetLeft: 150, offsetTop: 60, width: 100, height: 50}});',
      'const panned = buttons();',
      'Object.defineProperty(window, "visualViewport", {value: null});',
      'document.getElementById("result").textContent = encodeURIComponent(',
      '  JSON.stringify({normal, panned, layout: buttons()}));</script>'
    ].join("\n"));
    const { stdout } = await promisify(execFile)(edge, [
      "--headless", "--disable-extensions", "--disable-background-networking",
      "--no-first-run", "--no-default-browser-check", "--window-size=800,600",
      "--user-data-dir=" + path.join(fixture, "profile"), "--dump-dom", pathToFileURL(file).href
    ], { windowsHide: true, timeout: 30000 });
    const result = stdout.match(/<pre id="result">([^<]+)<\/pre>/);
    assert.ok(result, "Expected a snapshot from the page reader");
    const expected = ["Inside clip", "Right side"];
    assert.deepEqual(JSON.parse(decodeURIComponent(result[1])), {
      normal: expected, panned: ["Right side"], layout: expected
    });
  } finally {
    const created = fs.realpathSync(fixture);
    assert.equal(path.dirname(created), temp);
    assert.ok(path.basename(created).startsWith("edge-agent-viewport-"));
    fs.rmSync(created, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
