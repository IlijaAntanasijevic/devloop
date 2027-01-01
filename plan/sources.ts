// What the owner starts a project from: their files, and the folders of an old project with an estimate of what reading them takes.
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join, matchesGlob, parse, relative, resolve } from 'node:path';
import { git, works } from '../debate/project.ts';

export const INPUT = 'docs/input';

// Text a terminal gives when a file is dropped on it: quoted, or with backslashes before the spaces.
export function pathOf(text: string, from: string): string {
  const typed = text.trim().replace(/^(["'])(.*)\1$/, '$2');
  const plain = process.platform === 'win32' ? typed : typed.replace(/\\(.)/g, '$1');
  return resolve(from, plain.replace(/^~(?=$|\/)/, homedir()));
}

// Folders of installed or built files, for a project without git to say what it ignores.
const BUILT = new Set(['node_modules', '.git', '.next', '.venv', 'venv', '__pycache__', 'bin', 'build', 'coverage', 'dist', 'obj', 'out', 'Pods', 'target', 'vendor']);
const NOT_TEXT = /\.(png|jpe?g|gif|webp|ico|icns|svg|pdf|woff2?|ttf|otf|eot|mp[34]|mov|wav|zip|gz|tgz|jar|dll|exe|so|dylib|a|o|class|sqlite|db|bin|dat|lock)$/i;
const SECRET = /(^|\/)(\.env(\..+)?|[^/]+\.(pem|key|p12|pfx))$/i;

const walk = (root: string, at = ''): string[] =>
  readdirSync(join(root, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (BUILT.has(e.name) ? [] : walk(root, join(at, e.name))) : e.isFile() ? [join(at, e.name)] : []));

const posix = (path: string) => path.replaceAll('\\', '/');

// The text files of a folder, without what git ignores, generated files, packages and secrets.
export async function filesOf(root: string, generated: string[]): Promise<string[]> {
  const listed = (await works(root, 'rev-parse', '--show-toplevel')) ? (await git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard')).split('\0').filter(Boolean) : [];
  // Nothing listed also means a folder that the repo around it ignores.
  const all = listed.length ? listed : walk(root).map(posix);
  return [...new Set(all)].filter((f) => !NOT_TEXT.test(f) && !SECRET.test(f) && !/(^|\/)node_modules\//.test(f) && !generated.some((g) => matchesGlob(f, g)));
}

// What the owner turns on as one line. `glob` names it: `src/**` is everything in it, `src/*` only the files directly in it.
// `paths` is what the agent may read, with each of those files by name: as a permission rule `src/*` would open the subfolders too.
export type Part = { glob: string; paths: string[]; files: number; tokens: number };

const CHARS_PER_TOKEN = 4;
// A folder above this is offered as its subfolders, so that the owner can leave some of it out.
const SPLIT = 60_000;

export async function survey(root: string, generated: string[]): Promise<Part[]> {
  const sized = (await filesOf(root, generated)).flatMap((path) => {
    const s = statSync(join(root, path), { throwIfNoEntry: false });
    return s?.isFile() ? [{ path, tokens: s.size / CHARS_PER_TOKEN }] : [];
  });
  const part = (glob: string, files: typeof sized): Part[] => (files.length ? [{ glob, paths: glob.endsWith('**') ? [glob] : files.map((f) => f.path), files: files.length, tokens: Math.round(files.reduce((n, f) => n + f.tokens, 0)) }] : []);
  const under = (at: string, files: typeof sized): Part[] => {
    const rest = (f: { path: string }) => f.path.slice(at.length);
    const direct = files.filter((f) => !rest(f).includes('/'));
    const names = [...new Set(files.filter((f) => rest(f).includes('/')).map((f) => rest(f).split('/')[0]))].sort();
    if (at && (!names.length || files.reduce((n, f) => n + f.tokens, 0) <= SPLIT)) return part(`${at}**`, files);
    return [...part(`${at}*`, direct), ...names.flatMap((n) => under(`${at}${n}/`, files.filter((f) => f.path.startsWith(`${at}${n}/`))))];
  };
  return under('', sized);
}

export const thousands = (tokens: number) => (tokens < 1000 ? 'under 1k' : `about ${Math.round(tokens / 1000)}k`);

// Copies a file of the owner into the project and returns its new path; another file with the same name stays.
export function copyInput(root: string, path: string): string {
  const { name, ext } = parse(path);
  mkdirSync(join(root, INPUT), { recursive: true });
  for (let n = 1; ; n++) {
    const to = join(root, INPUT, n === 1 ? basename(path) : `${name}-${n}${ext}`);
    if (existsSync(to) && readFileSync(to).equals(readFileSync(path))) return posix(relative(root, to));
    if (existsSync(to)) continue;
    copyFileSync(path, to, constants.COPYFILE_EXCL);
    return posix(relative(root, to));
  }
}

// Code, not only documents and settings: then the project is not empty and its code is read first.
export const hasCode = async (root: string, generated: string[]) =>
  (await filesOf(root, generated)).some((f) => !/^(docs|\.[^/]+)\//.test(f) && !/^\./.test(f) && !['.md', '.txt'].includes(extname(f)) && !/^(LICENSE|package-lock\.json)$/i.test(f));
