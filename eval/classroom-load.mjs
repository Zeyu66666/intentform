#!/usr/bin/env node

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Readable } from "node:stream";

import { createApiApp } from "../server/src/app.ts";
import { SESSION_COOKIE, signSession } from "../server/src/auth.ts";
import { openDatabase } from "../server/src/db/index.ts";
import { readServerEnv } from "../server/src/env.ts";
import { seedDemoData } from "../server/src/seed.ts";

const ORIGIN = "http://127.0.0.1:8787";
const BATCH = 50;
const N = 1000;
const ANSWERS = {
  "q1-vertex": "op1",
  "q2-axis": "op2",
  "q3-roots": ["op1", "op3"],
  "q4-min": "-4",
  "q5-sum": "6",
};

// Use the same router, token flow and SQLite writes as production without opening an HTTP listener.
function createInProcessClient(app) {
  return function call(method, url, { body, cookie, studentIndex = 0 } = {}) {
    const start = performance.now();
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = Object.assign(Readable.from(data === undefined ? [] : [data]), {
      method,
      url,
      headers: {
        origin: ORIGIN,
        host: "127.0.0.1:8787",
        "x-intentform-csrf": "1",
        ...(cookie === undefined ? {} : { cookie }),
        ...(data === undefined ? {} : {
          "content-type": "application/json",
          "content-length": String(data.length),
        }),
      },
      socket: { remoteAddress: `198.18.${Math.floor(studentIndex / 250)}.${studentIndex % 250 + 1}` },
    });

    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 0,
        setHeader() {},
        end(payload) {
          try {
            resolve({ status: this.statusCode, body: JSON.parse(payload), ms: performance.now() - start });
          } catch (error) {
            reject(error);
          }
        },
      };
      if (!app.handle(req, res)) reject(new Error(`Route unavailable: ${method} ${url}`));
    });
  };
}

function latency(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (rank) => Number(sorted[Math.ceil(rank * sorted.length) - 1].toFixed(2));
  return { p50Ms: percentile(0.50), p95Ms: percentile(0.95), maxMs: percentile(1) };
}

const dir = mkdtempSync(join(tmpdir(), "intentform-classroom-"));
const databasePath = join(dir, "sample.db");
const env = readServerEnv({
  APP_ORIGIN: ORIGIN,
  ARGON2_MEMORY_KIB: "8192",
  DATABASE_PATH: databasePath,
  SESSION_SECRET: randomUUID(),
});
const db = openDatabase(databasePath);
try {
  const seed = seedDemoData(db, { argon2MemoryKib: env.argon2MemoryKib });
  const quiz = seed.forms.find((form) => form.kind === "quiz");
  assert(quiz);
  const call = createInProcessClient(createApiApp({ env, db }));
  const session = signSession(seed.teacherId, Math.floor(Date.now() / 1000) + 600, env.sessionSecret);
  const cookie = `${SESSION_COOKIE}=${encodeURIComponent(session)}`;
  const submissionsPath = `/api/forms/${quiz.id}/submissions`;
  const initial = await call("GET", submissionsPath, { cookie });
  assert.equal(initial.status, 200);
  const baseline = initial.body.summary.count;
  const ids = new Set();
  const batches = [];

  for (let offset = 0; offset < N; offset += BATCH) {
    const start = performance.now();
    const results = await Promise.all(Array.from({ length: BATCH }, async (_, index) => {
      const studentIndex = offset + index;
      const questionSheet = await call("GET", `/f/${quiz.slug}`, { studentIndex });
      assert.equal(questionSheet.status, 200);
      return call("POST", "/api/submissions", {
        studentIndex,
        body: {
          slug: quiz.slug,
          formVersionId: questionSheet.body.versionId,
          submitToken: questionSheet.body.submitToken,
          answers: ANSWERS,
        },
      });
    }));
    const elapsedMs = Number((performance.now() - start).toFixed(2));
    for (const result of results) {
      assert.equal(result.status, 201);
      ids.add(result.body.submissionId);
    }
    batches.push({ elapsedMs, ...latency(results.map((result) => result.ms)) });
  }

  assert.equal(ids.size, N, "Duplicate submission IDs");
  const samples = [];
  for (let index = 0; index < 20; index += 1) {
    const dashboard = await call("GET", submissionsPath, { cookie });
    assert.equal(dashboard.status, 200);
    assert.equal(dashboard.body.summary.count, baseline + N);
    samples.push(dashboard.ms);
  }
  process.stdout.write(`${JSON.stringify({
    mode: "in-process",
    firstBatch: { successful: BATCH, ...batches[0] },
    inserted: ids.size,
    dashboard: { submissions: baseline + N, reads: samples.length, ...latency(samples) },
  }, null, 2)}\n`);
} finally {
  db.close();
  unlinkSync(databasePath);
  rmdirSync(dir);
}
