const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const extension = path.join(root, "extension");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const locales = ["en", "zh_CN", "zh_TW"];
const catalog = locale => readJson(path.join(extension, "_locales", locale, "messages.json"));
const english = catalog("en");

test("every locale covers the same messages and keeps their substitutions", () => {
  const formats = message => (message.match(/\{\d+\}|\$[A-Z_]+\$/g) || []).sort();
  for (const locale of locales) {
    const messages = catalog(locale);
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(english).sort());
    for (const [key, entry] of Object.entries(english)) {
      assert.ok(messages[key].message.trim(), locale + "/" + key);
      assert.deepEqual(formats(messages[key].message), formats(entry.message), locale + "/" + key);
      assert.deepEqual(messages[key].placeholders, entry.placeholders, locale + "/" + key);
    }
  }
});

test("the extension manifest resolves its messages and declares correctly sized PNGs", () => {
  const manifest = readJson(path.join(extension, "manifest.json"));
  assert.equal(manifest.default_locale, "en");
  for (const token of [manifest.name, manifest.description, manifest.action.default_title]) {
    const key = token.match(/^__MSG_(\w+)__$/)[1];
    for (const locale of locales) assert.ok(catalog(locale)[key].message);
  }
  for (const map of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, file] of Object.entries(map)) {
      const png = fs.readFileSync(path.join(extension, file));
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), Number(size));
      assert.equal(png.readUInt32BE(20), Number(size));
    }
  }
});

test("the shipped connector localizes descriptions and preserves the six tool schemas", {
  skip: process.platform !== "win32" && "The Windows connector runs on Windows."
}, () => {
  const specs = readJson(path.join(root, "host", "tools.json"));
  const languages = { en: "en", "zh-CN": "zh_CN", "zh-Hant": "zh_TW", "zh-HK": "zh_TW", fr: "en" };
  for (const [tag, locale] of Object.entries(languages)) {
    const descriptions = catalog(locale);
    const expected = specs.map(tool => ({
      ...tool, description: descriptions["tool_" + tool.name].message
    }));
    if (locale === "en") assert.deepEqual(expected, specs);
    const output = execFileSync(path.join(root, "EdgeAgent.exe"), ["tools"], {
      windowsHide: true, encoding: "utf8", env: { ...process.env, EDGE_AGENT_LANGUAGE: tag }
    });
    assert.deepEqual(JSON.parse(output), expected, tag);
  }
});
