import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import yaml from "js-yaml";

// Usage: node scripts/sync-practice.mjs [language-code] [--dry-run]
// Keep each language's original translations in /tmp so later runs are repeatable.
const content = new URL("../content/", import.meta.url).pathname;
const english = join(content, "en");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const codes = args.filter((arg) => !arg.startsWith("--"));
if (codes.length > 1 || args.some((arg) => arg.startsWith("--") && arg !== "--dry-run")) {
  throw new Error("Usage: node scripts/sync-practice.mjs [language-code] [--dry-run]");
}
const languages = codes.length ? codes : readdirSync(content).filter((code) =>
  code !== "en" && statSync(join(content, code)).isDirectory() &&
  readdirSync(join(content, code), { recursive: true }).some((file) => file.startsWith("basics-") && file.endsWith(".mdx"))
).sort();

function lessons(dir) {
  return readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith(".mdx"))
    .sort()
    .map((file) => join(dir, file));
}

function frontmatter(source, file) {
  const match = source.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) {
    if (/^practice:/m.test(source)) throw new Error(`Missing frontmatter: ${file}`);
    return {};
  }
  return yaml.load(match[1]);
}

function tasks(practice) {
  if (!practice) return [];
  if (!Array.isArray(practice)) throw new Error("Expected practice to be a list");
  return practice.flatMap((section) => section.tasks ?? [section]);
}

function practiceBlock(source) {
  return source.match(/^practice:\n[\s\S]*?(?=^---$)/m)?.[0];
}

function rawTasks(block) {
  const result = new Map();
  for (const match of block?.matchAll(/^(  - l1: .*\n    l2: .+)$/gm) ?? []) {
    const [l1, l2] = match[1].split("\n");
    const key = yaml.load(`value: ${l2.slice("    l2: ".length)}`).value;
    result.set(key, l1);
  }
  return result;
}

function sectionTitles(oldPractice, oldBlock, newPractice) {
  const titles = [...(oldBlock?.matchAll(/^- title: .*$/gm) ?? [])].map((match) => match[0]);
  const sections = oldPractice?.filter((section) => section.tasks) ?? [];
  return newPractice.map((section, index) => {
    if (!section.tasks) return undefined;
    const keys = new Set(tasks([section]).map((task) => task.l2));
    let best = -1;
    let overlap = 0;
    for (let i = 0; i < sections.length; i++) {
      const count = tasks([sections[i]]).filter((task) => keys.has(task.l2)).length;
      if (count > overlap) {
        best = i;
        overlap = count;
      }
    }
    if (best < 0 && sections.length === newPractice.length) best = index;
    const oldLine = titles[best];
    if (!oldLine) return undefined;
    const oldTitle = yaml.load(`value: ${oldLine.slice("- title: ".length)}`).value;
    const oldNumber = oldTitle.match(/^(\d+\.)\s*/)?.[1];
    const newNumber = section.title.match(/^(\d+\.)\s*/)?.[1];
    if (!oldNumber || !newNumber || oldNumber === newNumber) return oldLine;
    return `- title: ${JSON.stringify(oldTitle.replace(/^\d+\./, newNumber))}`;
  });
}

let totalChanged = 0;
for (const code of languages) {
  if (!/^[a-z][a-z0-9-]*$/.test(code) || !existsSync(join(content, code))) {
    throw new Error(`Unknown language code: ${code}`);
  }
  const language = join(content, code);
  const files = lessons(language);
  const dictionaryFile = `/tmp/wasona-practice-translations-${code}.json`;
  const translations = new Map();
  const conflicts = new Set();
  if (existsSync(dictionaryFile)) {
    for (const entry of Object.entries(JSON.parse(readFileSync(dictionaryFile, "utf8")))) {
      translations.set(...entry);
    }
  } else {
    for (const file of files) {
      for (const task of tasks(frontmatter(readFileSync(file, "utf8"), file).practice)) {
        if (typeof task.l1 !== "string" || typeof task.l2 !== "string") {
          throw new Error(`Invalid practice task: ${file}`);
        }
        const previous = translations.get(task.l2);
        if (previous && previous !== task.l1) conflicts.add(task.l2);
        else translations.set(task.l2, task.l1);
      }
    }
    const dictionary = Object.fromEntries([...translations].sort(([a], [b]) => a.localeCompare(b)));
    if (!dryRun) writeFileSync(dictionaryFile, JSON.stringify(dictionary, null, 2) + "\n");
  }

  let changed = 0;
  let restored = 0;
  let total = 0;
  const updates = [];
  for (const file of files) {
    const counterpart = join(english, relative(language, file));
    if (!existsSync(counterpart)) continue;
    const source = readFileSync(file, "utf8");
    const enSource = readFileSync(counterpart, "utf8");
    const oldData = frontmatter(source, file);
    const newData = frontmatter(enSource, counterpart);
    if (!newData.practice) continue;
    const oldBlock = practiceBlock(source);
    const enBlock = practiceBlock(enSource);
    if (!enBlock) throw new Error(`Cannot find English practice block: ${counterpart}`);
    if (oldData.practice && !oldBlock) throw new Error(`Cannot find translated practice block: ${file}`);
    const local = rawTasks(oldBlock);
    const titles = sectionTitles(oldData.practice, oldBlock, newData.practice);
    let titleIndex = 0;
    let taskCount = 0;
    const block = enBlock
      .replace(/^- title: .*$/gm, (line) => titles[titleIndex++] ?? line)
      .replace(/^  - l1: .*\n    l2: .+$/gm, (match) => {
        const [englishLine, l2Line] = match.split("\n");
        const key = yaml.load(`value: ${l2Line.slice("    l2: ".length)}`).value;
        const localLine = local.get(key);
        const localText = localLine === undefined ? undefined : yaml.load(`value: ${localLine.slice("  - l1: ".length)}`).value;
        const englishText = yaml.load(`value: ${englishLine.slice("  - l1: ".length)}`).value;
        const translation = localText !== undefined && localText !== englishText
          ? localText : translations.get(key);
        taskCount++;
        total++;
        if (translation === undefined) return match;
        restored++;
        const l1Line = localText === translation ? localLine : `  - l1: ${JSON.stringify(translation)}`;
        return `${l1Line}\n${l2Line}`;
      });
    if (taskCount !== tasks(newData.practice).length) throw new Error(`Could not match all English tasks: ${counterpart}`);
    const updated = oldBlock
      ? source.replace(oldBlock, block)
      : source.replace(/^---\n/, `---\n${block}`);
    if (updated !== source) {
      updates.push([file, updated]);
      changed++;
    }
  }
  if (!dryRun) for (const [file, updated] of updates) writeFileSync(file, updated);
  totalChanged += changed;
  console.log(`${code}: ${changed} changed, ${restored}/${total} translated, ${translations.size} dictionary entries${conflicts.size ? `, ${conflicts.size} conflicting keys` : ""}`);
  for (const [file] of updates) console.log(`  ${relative(content, file)}`);
}
console.log(`Total: ${totalChanged} changed file(s)${dryRun ? " (dry run)" : ""}.`);
