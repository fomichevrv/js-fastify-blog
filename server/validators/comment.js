// @ts-check

import { createInsertSchema } from "drizzle-zod";
import { comments } from "../../db/schema/index.js";
import { formatErrors } from "./formatErrors.js";

// Статья хранит пустую строку как есть, а комментарий без текста бессмысленен,
// поэтому здесь в отличие от статьи добавлен trim. Верхней границы нет: у
// статей её тоже нет, а размер тела запроса ограничивает Fastify.
const commentSchema = createInsertSchema(comments, {
  authorName: (schema) => schema.trim().min(1),
  body: (schema) => schema.trim().min(1),
}).pick({ authorName: true, body: true });

export const validateComment = (data) => {
  const result = commentSchema.safeParse(data ?? {});

  return result.success
    ? { data: result.data, errors: null }
    : { data: null, errors: formatErrors(result.error) };
};
