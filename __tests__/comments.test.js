// @ts-check

import { eq } from "drizzle-orm";
import fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { articles, comments } from "../db/schema/index.js";
import init from "../server/plugin.js";

describe("comments", () => {
  let app;

  const createArticle = async (data = {}) => {
    const [article] = await app.db
      .insert(articles)
      .values({
        title: "Article",
        content: "Article content",
        ...data,
      })
      .returning();

    return article;
  };

  const createComment = async (articleId, data = {}) => {
    const [comment] = await app.db
      .insert(comments)
      .values({
        articleId,
        authorName: "Alice",
        body: "Nice post",
        ...data,
      })
      .returning();

    return comment;
  };

  const countComments = async (articleId) => {
    const rows = await app.db.select().from(comments).where(eq(comments.articleId, articleId));

    return rows.length;
  };

  beforeAll(async () => {
    app = fastify({
      exposeHeadRoutes: false,
      logger: { target: "pino-pretty" },
    });
    await init(app);
  });

  // В отличие от app.test.js здесь данные чистятся перед каждым тестом:
  // иначе проверки «комментарий не создался» и «комментарии удалились» зависели
  // бы от порядка запуска тестов.
  beforeEach(async () => {
    await app.db.delete(comments);
    await app.db.delete(articles);
  });

  afterAll(async () => {
    await app.close();
  });

  test("shows comments of the article and the form", async () => {
    const article = await createArticle({ title: "First article" });
    const otherArticle = await createArticle({ title: "Second article" });
    await createComment(article.id, { authorName: "Alice", body: "Nice post" });
    await createComment(otherArticle.id, { authorName: "Bob", body: "Other article comment" });

    const response = await app.inject({
      method: "GET",
      url: `/articles/${article.id}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Alice");
    expect(response.body).toContain("Nice post");
    expect(response.body).not.toContain("Other article comment");
    expect(response.body).toContain('name="data[authorName]"');
    expect(response.body).toContain('name="data[body]"');
  });

  test("shows empty state when there are no comments", async () => {
    const article = await createArticle();

    const response = await app.inject({
      method: "GET",
      url: `/articles/${article.id}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("No comments yet");
  });

  test("creates a comment", async () => {
    const article = await createArticle();

    const response = await app.inject({
      method: "POST",
      url: `/articles/${article.id}/comments`,
      payload: { data: { authorName: "Alice", body: "Nice post" } },
    });

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`/articles/${article.id}`);

    const [comment] = await app.db
      .select()
      .from(comments)
      .where(eq(comments.articleId, article.id));

    expect(comment).toMatchObject({ authorName: "Alice", body: "Nice post" });
  });

  test("rejects a blank comment and preserves the input", async () => {
    const article = await createArticle();

    const response = await app.inject({
      method: "POST",
      url: `/articles/${article.id}/comments`,
      payload: { data: { authorName: "Alice", body: "   " } },
    });

    expect(response.statusCode).toBe(422);
    expect(response.body).toContain("Alice");
    expect(response.body).toContain("text-red-600");
    expect(await countComments(article.id)).toBe(0);
  });

  test("rejects a blank author name", async () => {
    const article = await createArticle();

    const response = await app.inject({
      method: "POST",
      url: `/articles/${article.id}/comments`,
      payload: { data: { authorName: "   ", body: "Nice post" } },
    });

    expect(response.statusCode).toBe(422);
    expect(response.body).toContain("Nice post");
    expect(response.body).toContain("text-red-600");
    expect(await countComments(article.id)).toBe(0);
  });

  test("returns 404 for a comment on a missing article", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/articles/999999/comments",
      payload: { data: { authorName: "Alice", body: "Nice post" } },
    });

    expect(response.statusCode).toBe(404);
    expect(await countComments(999999)).toBe(0);
  });

  test("returns 404 for a missing article", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/articles/999999",
    });

    expect(response.statusCode).toBe(404);
  });

  test("deletes comments together with the article", async () => {
    const article = await createArticle();
    await createComment(article.id);

    const response = await app.inject({
      method: "DELETE",
      url: `/articles/${article.id}`,
    });

    expect(response.statusCode).toBe(302);
    expect(await countComments(article.id)).toBe(0);
  });

  test("escapes HTML in comments", async () => {
    const article = await createArticle();
    await createComment(article.id, {
      authorName: "<b>Bob</b>",
      body: "<script>alert(1)</script>",
    });

    const response = await app.inject({
      method: "GET",
      url: `/articles/${article.id}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain("<script>alert(1)</script>");
    expect(response.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  test("shows comments oldest first", async () => {
    const article = await createArticle();
    await createComment(article.id, {
      authorName: "First",
      body: "First comment",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await createComment(article.id, {
      authorName: "Second",
      body: "Second comment",
      createdAt: "2026-01-02T00:00:00.000Z",
    });

    const response = await app.inject({
      method: "GET",
      url: `/articles/${article.id}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.body.indexOf("First comment")).toBeLessThan(
      response.body.indexOf("Second comment"),
    );
  });
});
