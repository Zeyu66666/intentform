/**
 * 配图上传/读取与 G1 资产安全边界：文件头嗅探、已发布快照引用范围、
 * 替换下线回收、跨表单资产隔离、非 owner 404 与 CSRF。
 *
 * 这里不验证像素尺寸或渲染——那条由浏览器闭环负责；本文件只锁 HTTP 语义。
 */

import { afterEach, describe, expect, it } from "vitest";

import type {
  ApiErrorBody,
  AssetUploadResponse,
  CreateFormResponse,
  PatchFormResponse,
  PublishResponse,
} from "@intentform/schema";

import {
  call,
  createPublishedQuiz,
  login,
  seedTeacher,
  startTestServer,
  type TestServer,
} from "./testing/harness.ts";
import { createFormBody, quizSchema } from "./testing/fixtures.ts";

let server: TestServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

/** 1×1 透明 PNG。 */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function boot(): Promise<{ app: TestServer; cookie: string }> {
  const app = await startTestServer();
  seedTeacher(app.db);
  const cookie = await login(app);
  server = app;
  return { app, cookie };
}

async function upload(
  app: TestServer,
  cookie: string,
  formId: string,
  data = PNG_BASE64,
  csrf = true,
): Promise<Awaited<ReturnType<typeof call<AssetUploadResponse>>>> {
  return call<AssetUploadResponse>(app, "POST", `/api/forms/${formId}/assets`, {
    body: { filename: "diagram.png", data },
    cookie,
    csrf,
  });
}

async function bindAndPublish(
  app: TestServer,
  cookie: string,
  formId: string,
  baseVersionId: string,
  itemId: string,
  assetId: string | null,
): Promise<string> {
  const patched = await call<PatchFormResponse>(app, "PATCH", `/api/forms/${formId}`, {
    body: {
      baseVersionId,
      ops: [
        {
          op: "setImage",
          itemId,
          image: assetId === null ? null : { assetId, alt: "题目配图" },
        },
      ],
    },
    cookie,
  });
  expect(patched.status).toBe(200);
  const published = await call<PublishResponse>(app, "POST", `/api/forms/${formId}/publish`, {
    body: { versionId: patched.json.version.id },
    cookie,
  });
  expect(published.status).toBe(200);
  return patched.json.version.id;
}

describe("POST /api/forms/:id/assets & G1 安全边界", () => {
  it("已发布表单里未被引用的草稿图对匿名返回 404，仅 owner 可见", async () => {
    const { app, cookie } = await boot();
    const quiz = await createPublishedQuiz(app, cookie);
    const uploaded = await upload(app, cookie, quiz.formId);
    expect(uploaded.status).toBe(201);
    expect(uploaded.json.mime).toBe("image/png");
    expect(uploaded.json.byteLength).toBeGreaterThan(0);

    const anonymous = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`);
    expect(anonymous.status).toBe(404);

    const owner = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`, { cookie });
    expect(owner.status).toBe(200);
    expect(owner.contentType).toBe("image/png");
    expect(owner.headers.get("cache-control")).toBe("private, no-store");
  });

  it("已发布快照引用的配图对匿名返回 200；替换重发布后旧图对匿名回落 404", async () => {
    const { app, cookie } = await boot();
    const quiz = await createPublishedQuiz(app, cookie);
    const first = await upload(app, cookie, quiz.formId);
    expect(first.status).toBe(201);

    const v2 = await bindAndPublish(
      app,
      cookie,
      quiz.formId,
      quiz.versionId,
      "q-single",
      first.json.assetId,
    );

    const publicFirst = await call(app, "GET", `/api/assets/${first.json.assetId}`);
    expect(publicFirst.status).toBe(200);
    expect(publicFirst.contentType).toBe("image/png");
    expect(publicFirst.text.length).toBeGreaterThan(0);
    expect(publicFirst.headers.get("cache-control")).toContain("public");

    // 替换配图并重发布后，新图公开可读，旧图对匿名立刻 404（owner 仍可读）
    const second = await upload(app, cookie, quiz.formId);
    expect(second.status).toBe(201);
    await bindAndPublish(app, cookie, quiz.formId, v2, "q-single", second.json.assetId);

    const publicSecond = await call(app, "GET", `/api/assets/${second.json.assetId}`);
    expect(publicSecond.status).toBe(200);

    const staleAnonymous = await call(app, "GET", `/api/assets/${first.json.assetId}`);
    expect(staleAnonymous.status).toBe(404);

    const staleOwner = await call(app, "GET", `/api/assets/${first.json.assetId}`, { cookie });
    expect(staleOwner.status).toBe(200);
  });

  it("草稿表单的图只给 owner；匿名与非 owner 都是 404", async () => {
    const { app, cookie } = await boot();
    seedTeacher(app.db, "other@example.com");
    const otherCookie = await login(app, "other@example.com");

    const created = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: createFormBody("quiz"),
      cookie,
    });
    expect(created.status).toBe(201);
    const uploaded = await upload(app, cookie, created.json.form.id);
    expect(uploaded.status).toBe(201);

    const anonymous = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`);
    expect(anonymous.status).toBe(404);
    const otherTeacher = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`, {
      cookie: otherCookie,
    });
    expect(otherTeacher.status).toBe(404);
    const owner = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`, { cookie });
    expect(owner.status).toBe(200);
  });

  it("跨表单 PATCH setImage / addItem 与新建表单引用他人资产均返回 400 且不写新版本", async () => {
    const { app, cookie } = await boot();
    const formA = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: createFormBody("quiz"),
      cookie,
    });
    const formB = await call<CreateFormResponse>(app, "POST", "/api/forms", {
      body: createFormBody("quiz"),
      cookie,
    });
    expect(formA.status).toBe(201);
    expect(formB.status).toBe(201);

    const assetA = await upload(app, cookie, formA.json.form.id);
    expect(assetA.status).toBe(201);

    // 1. 跨表单 setImage 拒绝
    const crossPatch = await call<ApiErrorBody>(app, "PATCH", `/api/forms/${formB.json.form.id}`, {
      body: {
        baseVersionId: formB.json.version.id,
        ops: [
          {
            op: "setImage",
            itemId: "q-single",
            image: { assetId: assetA.json.assetId, alt: "窃用配图" },
          },
        ],
      },
      cookie,
    });
    expect(crossPatch.status).toBe(400);
    expect(crossPatch.json.error).toBe("bad_request");
    expect(crossPatch.json.message).toContain("配图资源不存在或不属于当前表单");

    // 确认 Form B 草稿版本未推进
    const detailB = await call<{ form: { draftVersionId: string } }>(
      app,
      "GET",
      `/api/forms/${formB.json.form.id}`,
      { cookie },
    );
    expect(detailB.status).toBe(200);
    expect(detailB.json.form.draftVersionId).toBe(formB.json.version.id);

    // 2. 跨表单 addItem 带 image 拒绝
    const crossAdd = await call<ApiErrorBody>(app, "PATCH", `/api/forms/${formB.json.form.id}`, {
      body: {
        baseVersionId: formB.json.version.id,
        ops: [
          {
            op: "addItem",
            index: 0,
            item: {
              id: "q-extra",
              type: "short",
              title: "附加题",
              required: false,
              maxLength: 100,
              image: { assetId: assetA.json.assetId },
            },
          },
        ],
      },
      cookie,
    });
    expect(crossAdd.status).toBe(400);
    expect(crossAdd.json.error).toBe("bad_request");

    // 3. 新建表单携带不属于新表单的 assetId 拒绝
    const baseSchema = quizSchema();
    const schemaWithForeignImage = {
      ...baseSchema,
      items: baseSchema.items.map((item) =>
        item.id === "q-single" ? { ...item, image: { assetId: assetA.json.assetId } } : item,
      ),
    };
    const badCreate = await call<ApiErrorBody>(app, "POST", "/api/forms", {
      body: {
        title: "含外链资产表单",
        kind: "quiz",
        schema: schemaWithForeignImage,
      },
      cookie,
    });
    expect(badCreate.status).toBe(400);
    expect(badCreate.json.error).toBe("bad_request");
  });

  it("非图片、非法 base64、缺 CSRF 分别拒绝", async () => {
    const { app, cookie } = await boot();
    const quiz = await createPublishedQuiz(app, cookie);

    const notImage = await upload(
      app,
      cookie,
      quiz.formId,
      Buffer.from("hello").toString("base64"),
    );
    expect(notImage.status).toBe(422);

    const badBase64 = await upload(app, cookie, quiz.formId, "***not-base64***");
    expect(badBase64.status).toBe(400);

    const noCsrf = await upload(app, cookie, quiz.formId, PNG_BASE64, false);
    expect(noCsrf.status).toBe(403);
  });

  it("删掉表单后已发布引用图也 404（逻辑删除同步下线）", async () => {
    const { app, cookie } = await boot();
    const quiz = await createPublishedQuiz(app, cookie);
    const uploaded = await upload(app, cookie, quiz.formId);
    await bindAndPublish(app, cookie, quiz.formId, quiz.versionId, "q-single", uploaded.json.assetId);

    const beforeDelete = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`);
    expect(beforeDelete.status).toBe(200);

    const removed = await call(app, "DELETE", `/api/forms/${quiz.formId}`, { cookie });
    expect(removed.status).toBe(200);
    const image = await call(app, "GET", `/api/assets/${uploaded.json.assetId}`);
    expect(image.status).toBe(404);
  });
});
