/**
 * Database (libSQL / SQLite).
 *  - Local:  DATABASE_URL=file:data/portfolio.db  → a SQLite file in /data (created automatically)
 *  - Vercel: DATABASE_URL=libsql://<db>.turso.io + DATABASE_AUTH_TOKEN → Turso (hosted SQLite)
 * Same code and SQL for both. Tables are created on first use and filled once with the
 * content from src/data/portfolio.ts, so the site never starts empty.
 */
import { createClient, type Client, type InStatement } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { portfolio, isFrameShape, projectShape, type Project } from "@/data/portfolio";

export type Category = { id: string; name: string; label: string; sort: number };
export type ProjectRecord = Project & { sort: number };
export type BtsItem = { id: string; src: string; caption: string; category: string; shape: "wide" | "tall" | "portrait" | "square"; sort: number };
export type Showreel = { videoUrl: string; poster: string; tagline: string };

// Accept DATABASE_* and the TURSO_* names that Vercel's Turso integration may create.
const URL_VARS = ["DATABASE_URL", "TURSO_DATABASE_URL"];
const TOKEN_VARS = ["DATABASE_AUTH_TOKEN", "DATABASE_TOKEN", "TURSO_AUTH_TOKEN", "TURSO_DATABASE_AUTH_TOKEN", "TURSO_TOKEN"];
const urlVar = URL_VARS.find((k) => process.env[k]);
const tokenVar = TOKEN_VARS.find((k) => process.env[k]);
const URL = (urlVar && process.env[urlVar]) || "file:data/portfolio.db";
const AUTH_TOKEN = (tokenVar && process.env[tokenVar]) || undefined;

/** Which env var NAMES are in use (never the values): for /api/health. */
export const dbEnv = () => ({ urlVar: urlVar ?? null, tokenVar: tokenVar ?? null });

/* one client per server process (also survives dev hot-reloads) */
const g = globalThis as unknown as { __db?: Client; __dbReady?: Promise<void>; __dbSchema?: number };
/* bump when init() adds tables/columns, so a running dev server re-runs it after a hot reload */
const SCHEMA = 3;

function client(): Client {
  if (!g.__db) {
    if (URL.startsWith("file:")) mkdirSync(dirname(URL.slice(5)) || ".", { recursive: true });
    g.__db = createClient({ url: URL, authToken: AUTH_TOKEN });
  }
  return g.__db;
}

async function db(): Promise<Client> {
  const c = client();
  if (g.__dbSchema !== SCHEMA) {
    g.__dbSchema = SCHEMA;
    g.__dbReady = undefined;
  }
  if (!g.__dbReady) g.__dbReady = init(c).catch((e) => ((g.__dbReady = undefined), Promise.reject(e)));
  await g.__dbReady;
  return c;
}

export const dbInfo = () => ({
  kind: URL.startsWith("file:") ? ("local" as const) : ("remote" as const),
  url: URL.startsWith("file:") ? URL.slice(5) : URL.replace(/\/\/([^@/]+@)?/, "//"),
});

/* ---------------------------------------------------------------------------
   Schema + one-time seed
--------------------------------------------------------------------------- */
async function init(c: Client) {
  await c.batch(
    [
      `CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, label TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, year INTEGER, client TEXT,
        thumbnail TEXT, preview TEXT, video_url TEXT, vertical INTEGER NOT NULL DEFAULT 0,
        description TEXT, role TEXT, tools TEXT, hue INTEGER NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL DEFAULT 0, updated_at TEXT)`,
      `CREATE TABLE IF NOT EXISTS bts (
        id TEXT PRIMARY KEY, src TEXT NOT NULL, caption TEXT, category TEXT, shape TEXT,
        sort INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
      // visitor engagement. target = "site" or a project id
      `CREATE TABLE IF NOT EXISTS stats (
        target TEXT PRIMARY KEY, views INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0)`,
      `CREATE TABLE IF NOT EXISTS view_log (
        target TEXT NOT NULL, visitor TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (target, visitor, day))`,
      `CREATE TABLE IF NOT EXISTS likes (
        target TEXT NOT NULL, visitor TEXT NOT NULL, created_at TEXT, PRIMARY KEY (target, visitor))`,
      `CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY, target TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL,
        visitor TEXT NOT NULL, created_at TEXT NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS comments_target ON comments (target, created_at)`,
      `CREATE INDEX IF NOT EXISTS comments_visitor ON comments (visitor, created_at)`,
    ],
    "write"
  );
  // added later: projects.shape (wide / tall / portrait / square)
  const cols = await c.execute("PRAGMA table_info(projects)");
  if (!cols.rows.some((r) => r.name === "shape")) {
    try {
      await c.execute("ALTER TABLE projects ADD COLUMN shape TEXT");
    } catch {
      /* another process added it first */
    }
  }
  const seeded = await c.execute("SELECT 1 FROM settings WHERE key = 'seeded'");
  if (seeded.rows.length) return;

  // INSERT OR IGNORE + stable ids: safe even if two processes seed at the same time
  const stmts: InStatement[] = [];
  portfolio.workSections.forEach((s, i) =>
    stmts.push({
      sql: "INSERT OR IGNORE INTO categories (id, name, label, sort) VALUES (?, ?, ?, ?)",
      args: [slug(s.category), s.category, s.band, i],
    })
  );
  portfolio.projects.forEach((p, i) =>
    stmts.push({
      sql: `INSERT OR IGNORE INTO projects (id, title, category, year, client, thumbnail, preview, video_url,
              vertical, description, role, tools, hue, sort, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      args: [p.id, p.title, p.category, p.year, p.client, p.thumbnail, p.preview, p.videoUrl, p.vertical ? 1 : 0,
        p.description, p.role, JSON.stringify(p.tools), p.hue, i],
    })
  );
  portfolio.bts.forEach((b, i) =>
    stmts.push({
      sql: "INSERT OR IGNORE INTO bts (id, src, caption, category, shape, sort) VALUES (?, ?, ?, ?, ?, ?)",
      args: [`bts-${i + 1}`, b.src, b.caption, b.category, b.shape, i],
    })
  );
  stmts.push({
    sql: "INSERT OR IGNORE INTO settings (key, value) VALUES ('showreel', ?)",
    args: [JSON.stringify(portfolio.showreel)],
  });
  stmts.push("INSERT OR IGNORE INTO settings (key, value) VALUES ('seeded', '1')");
  await c.batch(stmts, "write");
}

/* ---------------------------------------------------------------------------
   Helpers
--------------------------------------------------------------------------- */
export function slug(s: string) {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 48) || "item"
  );
}
const newId = (base: string) => `${slug(base)}-${randomUUID().slice(0, 6)}`;
const str = (v: unknown) => (v == null ? "" : String(v));

type Row = Record<string, unknown>;
const toProject = (r: Row): ProjectRecord => ({
  id: str(r.id),
  title: str(r.title),
  category: str(r.category),
  year: Number(r.year) || new Date().getFullYear(),
  client: str(r.client),
  thumbnail: str(r.thumbnail),
  preview: str(r.preview),
  videoUrl: str(r.video_url),
  vertical: Number(r.vertical) === 1,
  shape: isFrameShape(r.shape) ? r.shape : Number(r.vertical) === 1 ? "tall" : "wide",
  description: str(r.description),
  role: str(r.role),
  tools: (() => {
    try {
      const t = JSON.parse(str(r.tools) || "[]");
      return Array.isArray(t) ? t.map(String) : [];
    } catch {
      return [];
    }
  })(),
  hue: Number(r.hue) || 0,
  sort: Number(r.sort) || 0,
});
const toCategory = (r: Row): Category => ({ id: str(r.id), name: str(r.name), label: str(r.label), sort: Number(r.sort) || 0 });
const toBts = (r: Row): BtsItem => ({
  id: str(r.id),
  src: str(r.src),
  caption: str(r.caption),
  category: str(r.category) || "Shoot",
  shape: (["wide", "tall", "portrait", "square"].includes(str(r.shape)) ? str(r.shape) : "wide") as BtsItem["shape"],
  sort: Number(r.sort) || 0,
});

async function nextSort(table: "projects" | "bts" | "categories", where = "", args: (string | number)[] = []) {
  const c = await db();
  const r = await c.execute({ sql: `SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM ${table} ${where}`, args });
  return Number(r.rows[0]?.n) || 0;
}

/** Move a row one step up/down among its siblings (rewrites the sort order). */
async function move(table: "projects" | "bts" | "categories", id: string, dir: -1 | 1, scope?: { col: string; val: string }) {
  const c = await db();
  const r = await c.execute({
    sql: `SELECT id FROM ${table} ${scope ? `WHERE ${scope.col} = ?` : ""} ORDER BY sort, rowid`,
    args: scope ? [scope.val] : [],
  });
  const ids = r.rows.map((x) => str(x.id));
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  await c.batch(ids.map((x, n) => ({ sql: `UPDATE ${table} SET sort = ? WHERE id = ?`, args: [n, x] })), "write");
}

/* ---------------------------------------------------------------------------
   Public site
--------------------------------------------------------------------------- */
export async function getSiteData() {
  const [categories, projects, bts, showreel] = await Promise.all([listCategories(), listProjects(), listBts(), getShowreel()]);
  return { categories, projects, bts, showreel };
}

/** The built-in content from src/data/portfolio.ts, in the same shape as getSiteData(). */
export function fallbackSiteData(): Awaited<ReturnType<typeof getSiteData>> {
  return {
    categories: portfolio.workSections.map((s, i) => ({ id: slug(s.category), name: s.category, label: s.band, sort: i })),
    projects: portfolio.projects.map((p, i) => ({ ...p, sort: i })),
    bts: portfolio.bts.map((b, i) => ({ ...b, id: `bts-${i + 1}`, sort: i })),
    showreel: portfolio.showreel,
  };
}

/**
 * Public site data that never breaks the page: if the database can't be reached
 * (wrong token, outage…), log the error and show the built-in content instead.
 * The admin and /api/health still report the real problem.
 */
export async function getSiteDataSafe() {
  try {
    return await getSiteData();
  } catch (e) {
    console.error("[portfolio] database unavailable, showing built-in content:", (e as Error).message);
    g.__dbReady = undefined; // retry the connection on the next request
    return fallbackSiteData();
  }
}

/* ---------------------------------------------------------------------------
   Categories (timeline tracks)
--------------------------------------------------------------------------- */
export async function listCategories() {
  const c = await db();
  return (await c.execute("SELECT * FROM categories ORDER BY sort, rowid")).rows.map(toCategory);
}

export async function saveCategory(input: { id?: string; name: string; label: string }) {
  const c = await db();
  const name = input.name.trim();
  const label = input.label.trim() || name;
  if (!name) throw new Error("Category name is required.");
  if (input.id) {
    const old = await c.execute({ sql: "SELECT name FROM categories WHERE id = ?", args: [input.id] });
    const oldName = str(old.rows[0]?.name);
    // renaming a category also moves its projects, so nothing disappears from the site
    await c.batch(
      [
        { sql: "UPDATE categories SET name = ?, label = ? WHERE id = ?", args: [name, label, input.id] },
        { sql: "UPDATE projects SET category = ? WHERE category = ?", args: [name, oldName] },
      ],
      "write"
    );
    return input.id;
  }
  const id = newId(name);
  await c.execute({
    sql: "INSERT INTO categories (id, name, label, sort) VALUES (?, ?, ?, ?)",
    args: [id, name, label, await nextSort("categories")],
  });
  return id;
}

export async function deleteCategory(id: string) {
  const c = await db();
  const cat = (await c.execute({ sql: "SELECT name FROM categories WHERE id = ?", args: [id] })).rows[0];
  if (!cat) return;
  const used = await c.execute({ sql: "SELECT COUNT(*) AS n FROM projects WHERE category = ?", args: [str(cat.name)] });
  if (Number(used.rows[0]?.n) > 0) {
    throw new Error(`"${str(cat.name)}" still has ${used.rows[0]?.n} project(s). Move or delete them first.`);
  }
  await c.execute({ sql: "DELETE FROM categories WHERE id = ?", args: [id] });
}

export const moveCategory = (id: string, dir: -1 | 1) => move("categories", id, dir);

/* ---------------------------------------------------------------------------
   Projects (Work timeline)
--------------------------------------------------------------------------- */
export async function listProjects() {
  const c = await db();
  return (await c.execute("SELECT * FROM projects ORDER BY sort, rowid")).rows.map(toProject);
}

export async function getProject(id: string) {
  const c = await db();
  const r = await c.execute({ sql: "SELECT * FROM projects WHERE id = ?", args: [id] });
  return r.rows[0] ? toProject(r.rows[0]) : null;
}

export type ProjectInput = Omit<Project, "id">;

export async function saveProject(input: ProjectInput, id?: string) {
  const c = await db();
  const shape = projectShape(input);
  const args = [input.title, input.category, input.year, input.client, input.thumbnail, input.preview, input.videoUrl,
    shape === "tall" ? 1 : 0, shape, input.description, input.role, JSON.stringify(input.tools), input.hue];
  if (id) {
    await c.execute({
      sql: `UPDATE projects SET title = ?, category = ?, year = ?, client = ?, thumbnail = ?, preview = ?, video_url = ?,
              vertical = ?, shape = ?, description = ?, role = ?, tools = ?, hue = ?, updated_at = datetime('now') WHERE id = ?`,
      args: [...args, id],
    });
    return id;
  }
  const newID = newId(input.title);
  await c.execute({
    sql: `INSERT INTO projects (title, category, year, client, thumbnail, preview, video_url, vertical, shape, description,
            role, tools, hue, id, sort, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    args: [...args, newID, await nextSort("projects")],
  });
  return newID;
}

export async function deleteProject(id: string) {
  const c = await db();
  await c.batch(
    [
      { sql: "DELETE FROM projects WHERE id = ?", args: [id] },
      { sql: "DELETE FROM stats WHERE target = ?", args: [id] },
      { sql: "DELETE FROM likes WHERE target = ?", args: [id] },
      { sql: "DELETE FROM view_log WHERE target = ?", args: [id] },
      { sql: "DELETE FROM comments WHERE target = ?", args: [id] },
    ],
    "write"
  );
}

export async function moveProject(id: string, dir: -1 | 1) {
  const p = await getProject(id);
  if (p) await move("projects", id, dir, { col: "category", val: p.category });
}

/* ---------------------------------------------------------------------------
   Behind the scenes
--------------------------------------------------------------------------- */
export async function listBts() {
  const c = await db();
  return (await c.execute("SELECT * FROM bts ORDER BY sort, rowid")).rows.map(toBts);
}

export async function getBts(id: string) {
  const c = await db();
  const r = await c.execute({ sql: "SELECT * FROM bts WHERE id = ?", args: [id] });
  return r.rows[0] ? toBts(r.rows[0]) : null;
}

export async function saveBts(input: Omit<BtsItem, "id" | "sort">, id?: string) {
  const c = await db();
  if (id) {
    await c.execute({
      sql: "UPDATE bts SET src = ?, caption = ?, category = ?, shape = ? WHERE id = ?",
      args: [input.src, input.caption, input.category, input.shape, id],
    });
    return id;
  }
  const newID = newId(input.caption || "bts");
  await c.execute({
    sql: "INSERT INTO bts (id, src, caption, category, shape, sort) VALUES (?, ?, ?, ?, ?, ?)",
    args: [newID, input.src, input.caption, input.category, input.shape, await nextSort("bts")],
  });
  return newID;
}

export async function deleteBts(id: string) {
  const c = await db();
  await c.execute({ sql: "DELETE FROM bts WHERE id = ?", args: [id] });
}

export const moveBts = (id: string, dir: -1 | 1) => move("bts", id, dir);

/* ---------------------------------------------------------------------------
   Showreel (stored as one JSON setting)
--------------------------------------------------------------------------- */
export async function getShowreel(): Promise<Showreel> {
  const c = await db();
  const r = await c.execute("SELECT value FROM settings WHERE key = 'showreel'");
  try {
    return { ...portfolio.showreel, ...JSON.parse(str(r.rows[0]?.value) || "{}") };
  } catch {
    return portfolio.showreel;
  }
}

export async function saveShowreel(s: Showreel) {
  const c = await db();
  await c.execute({
    sql: "INSERT INTO settings (key, value) VALUES ('showreel', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    args: [JSON.stringify(s)],
  });
}

/* ---------------------------------------------------------------------------
   Visitor engagement: views, likes, comments
   target = "site" (whole website) or a project id. visitor = random id from a cookie.
--------------------------------------------------------------------------- */
export type Comment = { id: string; target: string; name: string; body: string; createdAt: string };
export type Engagement = { views: number; likes: number; liked: boolean; comments: Comment[] };

const toComment = (r: Row): Comment => ({
  id: str(r.id),
  target: str(r.target),
  name: str(r.name),
  body: str(r.body),
  createdAt: str(r.created_at),
});

/** "site", or the id of an existing project. */
export async function isValidTarget(target: string) {
  if (target === "site") return true;
  if (!target || target.length > 100) return false;
  const c = await db();
  return (await c.execute({ sql: "SELECT 1 FROM projects WHERE id = ?", args: [target] })).rows.length > 0;
}

export async function getEngagement(target: string, visitor: string | null): Promise<Engagement> {
  const c = await db();
  const [s, l, cm] = await c.batch(
    [
      { sql: "SELECT views, likes FROM stats WHERE target = ?", args: [target] },
      { sql: "SELECT 1 FROM likes WHERE target = ? AND visitor = ?", args: [target, visitor ?? ""] },
      { sql: "SELECT * FROM comments WHERE target = ? ORDER BY created_at DESC LIMIT 100", args: [target] },
    ],
    "read"
  );
  return {
    views: Number(s.rows[0]?.views) || 0,
    likes: Number(s.rows[0]?.likes) || 0,
    liked: l.rows.length > 0,
    comments: cm.rows.map(toComment),
  };
}

/** Counts one view per visitor per target per day (refreshing the page doesn't inflate it). */
export async function recordView(target: string, visitor: string) {
  const c = await db();
  const day = new Date().toISOString().slice(0, 10);
  const r = await c.execute({ sql: "INSERT OR IGNORE INTO view_log (target, visitor, day) VALUES (?, ?, ?)", args: [target, visitor, day] });
  if (r.rowsAffected > 0) {
    await c.execute({
      sql: "INSERT INTO stats (target, views) VALUES (?, 1) ON CONFLICT(target) DO UPDATE SET views = views + 1",
      args: [target],
    });
  }
}

/** Like / unlike. One like per visitor per target. Returns whether it is now liked. */
export async function setLike(target: string, visitor: string, like: boolean) {
  const c = await db();
  if (like) {
    const r = await c.execute({
      sql: "INSERT OR IGNORE INTO likes (target, visitor, created_at) VALUES (?, ?, datetime('now'))",
      args: [target, visitor],
    });
    if (r.rowsAffected > 0)
      await c.execute({
        sql: "INSERT INTO stats (target, likes) VALUES (?, 1) ON CONFLICT(target) DO UPDATE SET likes = likes + 1",
        args: [target],
      });
  } else {
    const r = await c.execute({ sql: "DELETE FROM likes WHERE target = ? AND visitor = ?", args: [target, visitor] });
    if (r.rowsAffected > 0)
      await c.execute({ sql: "UPDATE stats SET likes = MAX(likes - 1, 0) WHERE target = ?", args: [target] });
  }
  return like;
}

/** Adds a comment. Throws a friendly Error when the visitor is commenting too fast. */
export async function addComment(target: string, visitor: string, name: string, body: string) {
  const c = await db();
  const [recent, today] = await c.batch(
    [
      { sql: "SELECT 1 FROM comments WHERE visitor = ? AND created_at > datetime('now', '-30 seconds')", args: [visitor] },
      { sql: "SELECT COUNT(*) AS n FROM comments WHERE visitor = ? AND created_at > datetime('now', '-1 day')", args: [visitor] },
    ],
    "read"
  );
  if (recent.rows.length) throw new Error("Please wait a few seconds before commenting again.");
  if (Number(today.rows[0]?.n) >= 20) throw new Error("Comment limit reached for today.");
  const id = randomUUID();
  await c.execute({
    sql: "INSERT INTO comments (id, target, name, body, visitor, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
    args: [id, target, name, body, visitor],
  });
  return id;
}

/** Admin: latest comments across the site, with the project title. */
export async function listAllComments(limit = 300) {
  const c = await db();
  const r = await c.execute({
    sql: `SELECT cm.*, p.title AS project_title FROM comments cm LEFT JOIN projects p ON p.id = cm.target
          ORDER BY cm.created_at DESC LIMIT ?`,
    args: [limit],
  });
  return r.rows.map((x) => ({ ...toComment(x), projectTitle: str(x.project_title) }));
}

export async function deleteComment(id: string) {
  const c = await db();
  await c.execute({ sql: "DELETE FROM comments WHERE id = ?", args: [id] });
}

/** Admin dashboard: totals. */
export async function engagementTotals() {
  const c = await db();
  const [site, all, cm] = await c.batch(
    [
      "SELECT views FROM stats WHERE target = 'site'",
      "SELECT COALESCE(SUM(views), 0) AS v, COALESCE(SUM(likes), 0) AS l FROM stats WHERE target <> 'site'",
      "SELECT COUNT(*) AS n FROM comments",
    ],
    "read"
  );
  return {
    siteViews: Number(site.rows[0]?.views) || 0,
    projectViews: Number(all.rows[0]?.v) || 0,
    likes: Number(all.rows[0]?.l) || 0,
    comments: Number(cm.rows[0]?.n) || 0,
  };
}
