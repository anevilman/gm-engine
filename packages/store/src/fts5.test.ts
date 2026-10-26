import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";

test("bun:sqlite FTS5 virtual table insert and MATCH", () => {
  const db = new Database(":memory:");
  db.run("create virtual table docs using fts5(content)");
  db.run("insert into docs(content) values (?)", ["the goblin warrior falls"]);
  const row = db.query("select content from docs where docs match ?").get("goblin") as
    | { content: string }
    | null
    | undefined;
  expect(row?.content).toBe("the goblin warrior falls");
  db.close();
});
