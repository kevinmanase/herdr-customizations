// The JSON edits install.sh makes. Runs under macOS's `osascript -l JavaScript`, or under `node` elsewhere.
//
//   layout <layout.json> <column.json> <out.json>   the layout with the column as the root's last child
//   key <keys.json> <section> <key> <action>         binds key in section unless something else holds it;
//                                                    prints added, present or "taken <action>"
"use strict";

const isJXA = typeof ObjC !== "undefined";
const fs = isJXA ? null : require("fs");
if (isJXA) ObjC.import("Foundation");

function read(path) {
  if (!isJXA) return fs.existsSync(path) ? fs.readFileSync(path, "utf8") : null;
  const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
  return text.isNil() ? null : ObjC.unwrap(text);
}

function write(path, text) {
  if (!isJXA) return fs.writeFileSync(path, text);
  if (!$(text).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null)) throw new Error(`Couldn't write ${path}`);
}

function parse(path, text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch (error) {
    throw new Error(`${path} isn't plain JSON (${error.message}); nothing was changed`);
  }
  throw new Error(`${path} isn't a JSON object; nothing was changed`);
}

function main(argv) {
  const [command, ...args] = argv;
  if (command === "layout" && args.length === 3) {
    const [from, columnFile, to] = args;
    const layout = parse(from, read(from));
    const column = parse(columnFile, read(columnFile));
    if (layout.type !== "row" || !Array.isArray(layout.children)) throw new Error(`${from}: the root isn't a row`);
    layout.children = layout.children.filter((child) => child.id !== column.id).concat([column]);
    write(to, JSON.stringify(layout, null, 2) + "\n");
    return "ok";
  }
  if (command === "key" && args.length === 4) {
    const [file, section, key, action] = args;
    const text = read(file);
    const keys = text === null ? {} : parse(file, text);
    const held = keys[section]?.[key];
    if (held === action) return "present";
    if (held !== undefined) return `taken ${JSON.stringify(held)}`;
    keys[section] = { ...(keys[section] ?? {}), [key]: action };
    write(file, JSON.stringify(keys, null, 2) + "\n");
    return "added";
  }
  throw new Error("usage: install-json.js layout <layout> <column> <out> | key <keys.json> <section> <key> <action>");
}

// JXA calls run() and prints what it returns; Node runs the lines below.
function run(argv) {
  return main(argv);
}
if (!isJXA) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
